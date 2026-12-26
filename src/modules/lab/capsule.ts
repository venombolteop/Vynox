import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, renameSync, rmSync, readdirSync, copyFileSync, statSync, constants } from 'node:fs';
import { join } from 'node:path';
import { Long, type Message } from '@mtcute/node';
import { readBotCommand } from '../../bot/command-input.js';
import { replyScope } from '../../bot/reply-anchors.js';
import { commandContext } from '../../config/scope.js';
import { logFailure } from '../../log.js';
import { rpcError } from '../../ui/telegram-rich.js';
import { ffmpegBase, LabError, localMediaInput, runTool, type LabJobs } from './jobs.js';
import { materialize, ownUpload, type Uploaded } from './source.js';
import type { LabDeps } from './install.js';

export type Capsule = { id: string; actor: number; chat: number; topic: number; due: number; next: number;
  title: string; note: string; random: string; attempts: number; status: string };
const maxAge = 365 * 24 * 60 * 60_000;
const maxFileBytes = 8 * 1024 * 1024;
const idPattern = /^[a-f0-9]{16}$/;
export function capsuleDate(value: string, now = Date.now()) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/.exec(value);
  if (!match) throw new LabError('Use an ISO date with a timezone, e.g. 2027-01-01T09:00+05:30.');
  const [, y, mo, d, h, min, sec = '00'] = match;
  const utc = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(min), Number(sec)));
  if (utc.getUTCFullYear() !== Number(y) || utc.getUTCMonth() + 1 !== Number(mo) || utc.getUTCDate() !== Number(d) ||
    utc.getUTCHours() !== Number(h) || utc.getUTCMinutes() !== Number(min) || utc.getUTCSeconds() !== Number(sec))
    throw new LabError('Invalid calendar date.');
  const due = Date.parse(value);
  if (!Number.isFinite(due) || due < now + 30_000 || due > now + maxAge) throw new LabError('Schedule between 30 seconds and one year from now.');
  return due;
}
export class Capsules {
  private readonly db: DatabaseSync;
  private running: Promise<void> | undefined;
  private stopped = false;
  private timer?: NodeJS.Timeout;
  private abort = new AbortController();
  constructor(private directory: string, file: string,
    private deliver: (capsule: Capsule, path: string, signal: AbortSignal) => Promise<void>,
    private now = Date.now) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS capsules(id TEXT PRIMARY KEY,actor INTEGER NOT NULL,chat INTEGER NOT NULL,topic INTEGER NOT NULL,
        due INTEGER NOT NULL,next INTEGER NOT NULL,title TEXT NOT NULL,note TEXT NOT NULL,random TEXT NOT NULL,
        attempts INTEGER NOT NULL,status TEXT NOT NULL) STRICT;
      CREATE INDEX IF NOT EXISTS capsules_due ON capsules(status,next);
      UPDATE capsules SET status='pending' WHERE status='sending';`);
    // Clean incomplete preparation after a power cut, never remove a known pending capsule.
    for (const name of readdirSync(directory)) {
      const match = /^([a-f0-9]{16})\.(?:mp3|tmp)$/.exec(name);
      if (match && (name.endsWith('.tmp') || !this.db.prepare('SELECT 1 FROM capsules WHERE id=?').get(match[1]!))) {
        rmSync(join(directory, name), { force: true });
      }
    }
  }
  private file(id: string) { if (!idPattern.test(id)) throw new Error('Invalid capsule id.'); return join(this.directory, id + '.mp3'); }
  add(source: Uploaded, topic: number, due: number, note: string, prepared: string) {
    if (this.stopped || due <= this.now() || due > this.now() + maxAge || note.length > 400 || !note.trim())
      throw new LabError('Invalid or expired capsule date/message.');
    const count = (sql: string, ...args: number[]) => Number(this.db.prepare(sql).get(...args)?.n);
    if (count('SELECT count(*) AS n FROM capsules WHERE actor=?', source.actor) >= 5 ||
        count('SELECT count(*) AS n FROM capsules') >= 64) throw new LabError('Capsule quota reached.');
    if (statSync(prepared).size > maxFileBytes) throw new LabError('Capsule audio exceeds the storage limit.');
    const id = randomBytes(8).toString('hex');
    const tmp = join(this.directory, id + '.tmp');
    const random = randomBytes(8).readBigInt64BE().toString();
    try {
      copyFileSync(prepared, tmp, constants.COPYFILE_EXCL);
      renameSync(tmp, this.file(id));
      this.db.prepare('INSERT INTO capsules VALUES(?,?,?,?,?,?,?,?,?,0,?)')
        .run(id, source.actor, source.chat, topic, due, due, source.title, note, random, 'pending');
    } catch (error) { rmSync(this.file(id), { force: true }); rmSync(tmp, { force: true }); throw error; }
    return id;
  }
  list(chat: number, actor: number) {
    return this.db.prepare('SELECT id,due,status FROM capsules WHERE chat=? AND actor=? ORDER BY due').all(chat, actor)
      .map(row => ({ id: String(row.id), due: Number(row.due), status: String(row.status) }));
  }
  cancel(chat: number, actor: number, id: string) {
    if (!idPattern.test(id)) return false;
    const result = this.db.prepare("DELETE FROM capsules WHERE id=? AND actor=? AND chat=? AND status IN ('pending','failed')").run(id, actor, chat);
    if (!result.changes) return false;
    rmSync(this.file(id), { force: true }); return true;
  }
  occupied() { return !!this.running; }
  tick(): Promise<void> {
    if (this.stopped) return Promise.resolve();
    if (this.running) return this.running;
    const row = this.db.prepare("SELECT * FROM capsules WHERE status='pending' AND next<=? ORDER BY next LIMIT 1").get(this.now()) as Capsule | undefined;
    if (!row) return Promise.resolve();
    this.db.prepare("UPDATE capsules SET status='sending',attempts=attempts+1 WHERE id=?").run(row.id);
    this.running = (async () => {
      try {
        const signal = AbortSignal.any([this.abort.signal, AbortSignal.timeout(90_000)]);
        await this.deliver(row, this.file(row.id), signal);
        this.db.prepare('DELETE FROM capsules WHERE id=?').run(row.id);
        rmSync(this.file(row.id), { force: true });
      } catch (error) {
        if (rpcError(error) === 'RANDOM_ID_DUPLICATE') {
          this.db.prepare('DELETE FROM capsules WHERE id=?').run(row.id);
          rmSync(this.file(row.id), { force: true });
        } else {
          const attempts = row.attempts + 1;
          this.db.prepare('UPDATE capsules SET status=?,next=? WHERE id=?')
            .run(attempts >= 5 ? 'failed' : 'pending', this.now() + Math.min(300_000, 15_000 * 2 ** attempts), row.id);
        }
      }
    })().finally(() => { this.running = undefined; });
    return this.running;
  }
  start() { if (!this.timer) { this.timer = setInterval(() => { void this.tick().catch(error => logFailure('lab', 'Capsule scheduler failed', error)); }, 1000); this.timer.unref(); void this.tick(); } }
  async close() { this.stopped = true; clearInterval(this.timer); this.abort.abort(); await this.running; this.db.close(); }
}
export function installCapsules(deps: LabDeps, jobs: LabJobs) {
  const { tg, dispatcher, stateDir, ffmpeg, botHandles, shutdown, updating } = deps;
  const capsules = new Capsules(join(stateDir, 'capsule-media'), join(stateDir, 'capsules.sqlite'),
    async (row, file, signal) => {
      await tg.sendMedia(row.chat, { type: 'audio', file, fileName: 'capsule.mp3', title: row.title,
        caption: '⏳ Time Capsule\n' + row.note }, { ...(row.topic ? { threadId: row.topic } : {}),
        randomId: Long.fromString(row.random), abortSignal: signal });
    });
  capsules.start();
  const say = (m: Message, text: string) => tg.sendText(m.chat.inputPeer, text, { replyTo: m.id, abortSignal: AbortSignal.timeout(8000) });
  const handle = async (m: Message) => {
    if (m.isOutgoing || m.isService || shutdown.signal.aborted) return;
    const actor = m.sender;
    const scope = commandContext(m.chat, actor);
    if (scope !== 'group' && scope !== 'dm') return;
    const input = readBotCommand(m.text, botHandles);
    if (input?.word !== 'capsule' || !jobs.permitCommand(actor.id)) return;
    if (input.args === 'list') {
      const rows = capsules.list(m.chat.id, actor.id);
      await say(m, '⏳ Your capsules\n' + (rows.map(r => r.id + ' · ' + new Date(r.due).toISOString() + ' · ' + r.status).join('\n') || 'None.'));
      return;
    }
    const cancel = /^cancel\s+([a-f0-9]{16})$/.exec(input.args);
    if (cancel) { await say(m, capsules.cancel(m.chat.id, actor.id, cancel[1]!) ? 'Capsule cancelled.' : 'No cancellable capsule with that ID.'); return; }
    if (await updating()) throw new LabError('Bot updating. Try later.');
    const match = /^own\s+(\S+)\s+([\s\S]{1,400})$/.exec(input.args);
    if (!match) throw new LabError('Reply to your authorized audio: /capsule own 2027-01-01T09:00+05:30 Your message');
    const due = capsuleDate(match[1]!);
    const topic = scope === 'group' ? replyScope(m) : 0;
    if (topic === undefined) throw new LabError('Could not verify the current topic.');
    const source = await ownUpload(tg, m, actor.id);
    const receipt = await say(m, '⏳ Capsule queued…');
    const progress = async (text: string) => { await tg.editMessage({ chatId: m.chat.inputPeer, message: receipt.id, text: '⏳ ' + text }).catch(() => {}); };
    await jobs.submit(actor.id, 180_000, progress, async task => {
      const file = join(task.directory, 'source.audio'), output = join(task.directory, 'capsule.mp3');
      await task.progress('Preparing capsule audio…');
      await materialize(tg, source, file, task.signal);
      await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, file, '-map', '0:a:0', '-t', '300', '-map_metadata', '-1',
        '-c:a', 'libmp3lame', '-b:a', '128k', output], task.signal);
      const id = capsules.add(source, topic, due, match[2]!, output);
      await task.progress('Saved ' + id + ' for ' + new Date(due).toISOString() + '\nCancel: /capsule cancel ' + id);
    });
  };
  dispatcher.onNewMessage(m => { void handle(m).catch(async error => {
    if (!(error instanceof LabError)) logFailure('lab', 'Time Capsule request failed', error, m.chat.id);
    await say(m, error instanceof LabError ? error.message : 'Could not save that capsule.').catch(() => {});
  }); }, 3);
  return capsules;
}
