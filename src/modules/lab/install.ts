import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import type { Dispatcher } from '@mtcute/dispatcher';
import { BotKeyboard, type Message, type TelegramClient } from '@mtcute/node';
import { readBotCommand } from '../../bot/command-input.js';
import { bounded } from '../../bot/time.js';
import { commandContext } from '../../config/scope.js';
import { logFailure } from '../../log.js';
import { LabError, LabJobs, RemixCache } from './jobs.js';
import { effects, isEffect, renderRemix } from './remix.js';
import { installListeningRoom } from './listening-room.js';
import { installMashup } from './mashup.js';
import { installCapsules } from './capsule.js';
import { installBeatDrop } from './beatdrop.js';
import { makeVisualizer, clipWidth, clipHeight, clipSeconds } from './visualizer.js';
import { materialize, ownUpload, type Uploaded } from './source.js';

export type LabDeps = { tg: TelegramClient; dispatcher: Dispatcher; stateDir: string; ffmpeg: string;
  botHandles: string[]; botToken?: string; shutdown: AbortController; updating: () => Promise<boolean> };
type Selection = { chat: number; actor: number; message: number; source: Uploaded; expires: number };
const sessionMs = 10 * 60_000;
export function installLab(deps: LabDeps) {
  const { tg, dispatcher, ffmpeg, botHandles, shutdown, updating } = deps;
  const jobs = new LabJobs(join(deps.stateDir, 'lab', 'work'));
  const cache = new RemixCache(join(deps.stateDir, 'lab', 'remix-cache'));
  const sessions = new Map<string, Selection>();
  const publicError = (error: unknown) => error instanceof LabError ? error.message : 'Could not process this audio. Try another supported file.';
  async function report(error: unknown, chat: number) { if (!(error instanceof LabError)) logFailure('lab', 'Lab request failed', error, chat); }
  async function remix(m: Message, actor: number, args: string) {
    if (await updating() || shutdown.signal.aborted) return;
    if (args !== 'own') throw new LabError('Reply to your own authorized audio with /remix own. Sending own confirms the rights to process and share the output here.');
    const source = await ownUpload(tg, m, actor);
    for (const [key, value] of sessions) if (value.expires <= Date.now()) sessions.delete(key);
    if (sessions.size >= 256 || [...sessions.values()].filter(s => s.actor === actor).length >= 3)
      throw new LabError('Too many active remix menus. Wait for an existing menu to expire.');
    const token = randomBytes(8).toString('hex');
    const sent = await bounded(tg.sendText(m.chat.inputPeer, '🎛 Remix Lab · ' + source.title + '\nChoose an effect:', {
      replyTo: m.id, replyMarkup: BotKeyboard.inline([
        [BotKeyboard.callback(effects.slowed.name, 'vmlab:' + token + ':slowed'), BotKeyboard.callback(effects.nightcore.name, 'vmlab:' + token + ':nightcore')],
        [BotKeyboard.callback(effects.eightd.name, 'vmlab:' + token + ':eightd'), BotKeyboard.callback(effects.bass.name, 'vmlab:' + token + ':bass')],
      ]), abortSignal: AbortSignal.timeout(12_000),
    }), 14_000);
    sessions.set(token, { source, chat: m.chat.id, actor, message: sent.id, expires: Date.now() + sessionMs });
  }
  async function visualizer(m: Message, actor: number, args: string) {
    if (await updating() || shutdown.signal.aborted) return;
    const match = /^own(?:\s+([\s\S]{1,100}))?$/.exec(args);
    if (!match) throw new LabError('Reply to your authorized audio with /visualizer own [dedication].');
    const source = await ownUpload(tg, m, actor);
    const receipt = await tg.sendText(m.chat.inputPeer, '🎬 Visualizer queued…', { replyTo: m.id, abortSignal: AbortSignal.timeout(8_000) });
    const progress = async (text: string) => { await bounded(tg.editMessage({ chatId: m.chat.inputPeer,
      message: receipt.id, text: '🎬 Visualizer · ' + text }), 7_000).catch(() => {}); };
    await jobs.submit(actor, 180_000, progress, async task => {
      await task.progress('Reading upload…');
      const input = join(task.directory, 'input.audio'), output = join(task.directory, 'visualizer.mp4');
      await materialize(tg, source, input, task.signal);
      await task.progress('Creating 15-second vertical video…');
      await makeVisualizer(ffmpeg, input, task.directory, output, { title: source.title, artist: source.performer,
        dedication: match[1], username: botHandles[0] }, task.signal);
      await task.progress('Uploading…');
      await tg.sendMedia(m.chat.inputPeer, { type: 'video', file: output, fileName: 'visualizer.mp4',
        width: clipWidth, height: clipHeight, duration: clipSeconds, supportsStreaming: true },
        { replyTo: receipt.id, abortSignal: task.signal });
      await task.progress('Finished ✓');
    }).catch(async error => { await report(error, m.chat.id); await progress(publicError(error)); });
  }
  dispatcher.onNewMessage(m => {
    if (m.isOutgoing || m.isService) return;
    const input = readBotCommand(m.text, botHandles);
    const actor = m.sender;
    const scope = commandContext(m.chat, actor);
    if (!input || !['remix', 'visualizer'].includes(input.word) || scope !== 'group' && scope !== 'dm') return;
    if (!jobs.permitCommand(actor.id)) return;
    void (input.word === 'visualizer' ? visualizer : remix)(m, actor.id, input.args).catch(async error => {
      await report(error, m.chat.id);
      await tg.sendText(m.chat.inputPeer, publicError(error), { replyTo: m.id, abortSignal: AbortSignal.timeout(8_000) }).catch(() => {});
    });
  }, 1);
  dispatcher.onCallbackQuery(q => /^vmlab:/.test(q.dataStr ?? ''), q => {
    void (async () => {
      const match = /^vmlab:([a-f0-9]{16}):([a-z]+)$/.exec(q.dataStr ?? '');
      const effect = match?.[2] ?? '';
      const session = match && sessions.get(match[1]!);
      const scope = commandContext(q.chat, q.user);
      if (!session || scope !== 'group' && scope !== 'dm' || !isEffect(effect) ||
        session.chat !== q.chat.id || session.actor !== q.user.id || session.message !== q.messageId || session.expires <= Date.now()) {
        await q.answer({ text: 'This remix menu expired or belongs to another user.' }); return;
      }
      if (!jobs.permitCommand(q.user.id)) { await q.answer({text:'Slow down and try again.'}); return; }
      if (await updating() || shutdown.signal.aborted) { await q.answer({ text: 'Bot is updating.' }); return; }
      // Reserve the job synchronously before acknowledging this choice.
      let lastEdit = '';
      const progress = async (text: string) => {
        if (text === lastEdit) return;
        lastEdit = text;
        await bounded(q.editMessage({ text: '🎛 Remix Lab · ' + text }), 7_000).catch(() => {});
      };
      const result = jobs.submit(q.user.id, 180_000, progress, async task => {
        await task.progress('Preparing ' + effects[effect].name + '…');
        const input = join(task.directory, 'input.audio');
        const output = join(task.directory, 'remix.mp3');
        const key = cache.key(['v1', session.source.chat, session.source.actor, session.source.document, effect]);
        // Recheck ownership and availability even on a cache hit.
        await materialize(tg, session.source, input, task.signal);
        if (!await cache.recall(key, output)) {
          await task.progress('Rendering with FFmpeg…');
          await renderRemix(ffmpeg, input, output, effect, task.signal);
          await cache.store(key, output).catch(() => {});
        }
        await task.progress('Uploading…');
        await tg.sendMedia(q.chat.inputPeer, { type: 'audio', file: output, fileName: 'remix.mp3',
          title: session.source.title + ' · ' + effects[effect].name, performer: session.source.performer },
          { replyTo: q.messageId, abortSignal: task.signal });
        await task.progress('Finished ✓');
      });
      // Consume the menu once an active task is reserved; retries require a new menu.
      sessions.delete(match![1]!);
      void bounded(q.answer({ text: 'Remix queued.' }), 4_000).catch(() => {});
      await result.catch(async error => { await report(error, q.chat.id); await progress(publicError(error)); });
    })().catch(error => logFailure('lab', 'Lab callback failed', error, q.chat.id));
  }, 1);
  const beatdrop = installBeatDrop(deps, jobs);
  const capsules = installCapsules(deps, jobs);
  const clearMashups = installMashup(deps, jobs);
  const listening = installListeningRoom(deps, jobs);
  let closing: Promise<void> | undefined;
  const close = () => closing ??= jobs.close().then(async () => { beatdrop.close(); await capsules.close(); await listening.close(); });
  shutdown.signal.addEventListener('abort', () => { sessions.clear(); clearMashups(); void close(); }, { once: true });
  return { jobs, occupied: () => jobs.occupied() || capsules.occupied() || listening.occupied(), close };
}
