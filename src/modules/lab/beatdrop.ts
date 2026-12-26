import { DatabaseSync } from 'node:sqlite';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import type { Message } from '@mtcute/node';
import { commandContext } from '../../config/scope.js';
import { readBotCommand } from '../../bot/command-input.js';
import { logFailure } from '../../log.js';
import { LabError, type LabJobs, ffmpegBase, localMediaInput, runTool } from './jobs.js';
import { materialize, ownUpload, type Uploaded } from './source.js';
import type { LabDeps } from './install.js';

const normalize = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
type Round = { host: number; source: Uploaded; answer: string; clip?: number; expires: number; timer?: NodeJS.Timeout };
type Points = { user: number; wins: number; streak: number; best: number };
export class BeatDrop {
  private readonly db: DatabaseSync;
  private rounds = new Map<number, Round>();
  constructor(file: string, private readonly now = Date.now) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS tracks(actor INTEGER NOT NULL, document TEXT NOT NULL, data TEXT NOT NULL, answer TEXT NOT NULL,
        PRIMARY KEY(actor,document)) STRICT;
      CREATE TABLE IF NOT EXISTS scores(chat INTEGER NOT NULL, user INTEGER NOT NULL, wins INTEGER NOT NULL,
        streak INTEGER NOT NULL, best INTEGER NOT NULL, PRIMARY KEY(chat,user)) STRICT;`);
  }
  add(source: Uploaded, answer: string) {
    if (!normalize(answer) || answer.length > 120 || source.seconds < 3) throw new LabError('Provide a title (up to 120 characters) and audio at least 3 seconds long.');
    const count = this.db.prepare('SELECT count(*) AS n FROM tracks WHERE actor=?').get(source.actor);
    const all = this.db.prepare('SELECT count(*) AS n FROM tracks').get();
    const existing = this.db.prepare('SELECT 1 FROM tracks WHERE actor=? AND document=?').get(source.actor, source.document);
    if (!existing && (Number(count?.n) >= 40 || Number(all?.n) >= 4000)) throw new LabError('Beat Drop library is full.');
    this.db.prepare('INSERT INTO tracks VALUES(?,?,?,?) ON CONFLICT(actor,document) DO UPDATE SET data=excluded.data,answer=excluded.answer')
      .run(source.actor, source.document, JSON.stringify(source), answer);
  }
  clear(user: number) { this.db.prepare('DELETE FROM tracks WHERE actor=?').run(user); }
  pick(user: number): { source: Uploaded; answer: string } | undefined {
    const rows = this.db.prepare('SELECT data,answer FROM tracks WHERE actor=?').all(user);
    if (!rows.length) return;
    const row = rows[randomInt(rows.length)]!;
    return { source: JSON.parse(String(row.data)), answer: String(row.answer) };
  }
  start(chat: number, host: number, source: Uploaded, answer: string) {
    if (this.rounds.has(chat) || this.rounds.size >= 16) throw new LabError('A Beat Drop round is already active, or all round slots are busy.');
    if (!normalize(answer) || source.seconds < 3) throw new LabError('Choose at least three seconds of audio with a known title.');
    const round = { host, source, answer, expires: Infinity };
    this.rounds.set(chat, round);
    return round;
  }
  ready(chat: number, round: Round, clip: number, expire: () => void) {
    if (this.rounds.get(chat) !== round) return false;
    round.clip = clip; round.expires = this.now() + 30_000;
    round.timer = setTimeout(() => { if (this.rounds.get(chat) === round) { this.stop(chat); expire(); } }, 30_000);
    round.timer.unref();
    return true;
  }
  stop(chat: number) { const round = this.rounds.get(chat); clearTimeout(round?.timer); this.rounds.delete(chat); }
  replyTarget(chat: number) { const round = this.rounds.get(chat); return round?.expires && round.expires > this.now() ? round.clip : undefined; }
  guess(chat: number, actor: number, text: string) {
    const round = this.rounds.get(chat);
    if (!round || !round.clip || this.now() >= round.expires || actor === round.host || normalize(text) !== normalize(round.answer)) return;
    // No await between comparison and removal: only the first correct message wins.
    this.stop(chat);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE scores SET streak=0 WHERE chat=? AND user<>?').run(chat, actor);
      this.db.prepare(`INSERT INTO scores VALUES(?,?,1,1,1) ON CONFLICT(chat,user) DO UPDATE SET
        wins=wins+1, best=max(best,streak+1), streak=streak+1`).run(chat, actor);
      const row = this.db.prepare('SELECT wins,streak,best FROM scores WHERE chat=? AND user=?').get(chat, actor)!;
      this.db.exec('COMMIT');
      return { answer: round.answer, wins: Number(row.wins), streak: Number(row.streak), best: Number(row.best) };
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  board(chat: number): Points[] {
    return this.db.prepare('SELECT user,wins,streak,best FROM scores WHERE chat=? ORDER BY wins DESC,best DESC,user LIMIT 10').all(chat)
      .map(row => ({ user: Number(row.user), wins: Number(row.wins), streak: Number(row.streak), best: Number(row.best) }));
  }
  close() { for (const chat of this.rounds.keys()) this.stop(chat); this.db.close(); }
}
export async function renderBeatDrop(ffmpeg: string, input: string, output: string, seconds: number, signal: AbortSignal) {
  const offset = Math.max(0, Math.min(seconds - 3, Math.floor(seconds * 0.4)));
  await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, input, '-ss', String(offset), '-map', '0:a:0',
    '-t', '3', '-af', 'apad=pad_dur=3', '-vn', '-map_metadata', '-1', '-c:a', 'libopus', '-b:a', '64k', output], signal);
}
export function installBeatDrop(deps: LabDeps, jobs: LabJobs) {
  const { tg, dispatcher, stateDir, ffmpeg, botHandles, shutdown, updating } = deps;
  const game = new BeatDrop(join(stateDir, 'beatdrop.sqlite'));
  const say = (m: Message, text: string) => tg.sendText(m.chat.inputPeer, text, { replyTo: m.id, abortSignal: AbortSignal.timeout(8000) });
  const start = async (m: Message, actor: number, args: string) => {
    if (await updating() || shutdown.signal.aborted) return;
    const selected = args === 'own'
      ? await ownUpload(tg, m, actor).then(source => ({ source, answer: source.title }))
      : !args ? game.pick(actor) : undefined;
    if (!selected) throw new LabError('Add an authorized track privately with /beatdropadd own <title> (reply to audio), then /beatdrop here.');
    const round = game.start(m.chat.id, actor, selected.source, selected.answer);
    const receipt = await say(m, '🎲 Beat Drop queued…').catch(error => { game.stop(m.chat.id); throw error; });
    const progress = async (text: string) => { await tg.editMessage({ chatId: m.chat.inputPeer, message: receipt.id,
      text: '🎲 Beat Drop · ' + text }).catch(() => {}); };
    try {
      await jobs.submit(actor, 120_000, progress, async task => {
        await task.progress('Preparing mystery clip…');
        const input = join(task.directory, 'input.audio'), output = join(task.directory, 'clip.ogg');
        await materialize(tg, selected.source, input, task.signal);
        await renderBeatDrop(ffmpeg, input, output, selected.source.seconds, task.signal);
        const clip = await tg.sendMedia(m.chat.inputPeer, { type: 'voice', file: output, fileName: 'mystery.ogg',
          duration: 3, caption: 'Guess the title! Reply to this clip, or type /guess <title> within 30 seconds.' },
          { replyTo: receipt.id, abortSignal: task.signal });
        game.ready(m.chat.id, round, clip.id, () => { void say(m, '⌛ Time is up! Answer: ' + round.answer).catch(() => {}); });
        await task.progress('Round open for 30 seconds!');
      });
    } catch (error) { game.stop(m.chat.id); throw error; }
  };
  const handle = async (m: Message) => {
    if (m.isOutgoing || m.isService || shutdown.signal.aborted) return;
    const actor = m.sender;
    const scope = commandContext(m.chat, actor);
    if (scope !== 'group' && scope !== 'dm') return;
    const input = readBotCommand(m.text, botHandles);
    const isCommand = !!input && ['beatdropadd','beatdropclear','beatdrop','beatboard','guess'].includes(input.word);
    const isClipReply = scope === 'group' && !input && game.replyTarget(m.chat.id) === m.replyToMessage?.id && !!m.replyToMessage?.id;
    if ((!isCommand && !isClipReply) || !jobs.permitCommand(actor.id)) return;
    if (scope === 'dm' && input?.word === 'beatdropadd') {
      const match = /^own\s+([\s\S]{1,120})$/.exec(input.args);
      if (!match) throw new LabError('Reply to authorized audio with /beatdropadd own <title>. This permits sharing a three-second quiz clip in groups.');
      const source = await ownUpload(tg, m, actor.id);
      game.add(source, match[1]!); await say(m, 'Track added to your private Beat Drop library.'); return;
    }
    if (scope === 'dm' && input?.word === 'beatdropclear') { game.clear(actor.id); await say(m, 'Beat Drop library cleared.'); return; }
    if (scope !== 'group') return;
    if (input?.word === 'beatdrop') { await start(m, actor.id, input.args); return; }
    if (input?.word === 'beatboard') {
      const entries = game.board(m.chat.id);
      await say(m, '🏆 Beat Drop leaderboard\n' + (entries.map((e, i) => (i + 1) + '. User ' + e.user +
        ' · ' + e.wins + ' wins · streak ' + e.streak + ' · best ' + e.best).join('\n') || 'No winners yet.')); return;
    }
    const guess = input?.word === 'guess' ? input.args :
      !input && game.replyTarget(m.chat.id) === m.replyToMessage?.id && !!m.replyToMessage?.id ? m.text : '';
    if (!guess || guess.length > 120) return;
    const result = game.guess(m.chat.id, actor.id, guess);
    if (result) await say(m, '🔥 Correct! ' + result.answer + '\nWins: ' + result.wins + ' · Streak: ' + result.streak);
  };
  dispatcher.onNewMessage(m => { void handle(m).catch(async error => {
    if (!(error instanceof LabError)) logFailure('lab', 'Beat Drop failed', error, m.chat.id);
    await say(m, error instanceof LabError ? error.message : 'Beat Drop unavailable.').catch(() => {});
  }); }, 2);
  return game;
}
