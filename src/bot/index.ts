import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Dispatcher, filters } from '@mtcute/dispatcher';
import { TelegramClient, type Chat, type Message, type User } from '@mtcute/node';
import { config } from '../config/env.js';
import { Media } from '../media/provider.js';
import { Rooms, type PlayView, type Track, type Operation } from '../playback/rooms.js';
import { TelegramVoice } from '../voice/telegram.js';
import { mayControl, commands, parseCommand } from '../modules/music/access.js';
import { currentLyrics } from '../modules/lyrics/view.js';
import { helpCard, info, playerCard, searchCard } from '../ui/cards.js';

process.umask(0o077);
const cfg = config();
if (!cfg.botToken || !/^\d+:[A-Za-z0-9_-]{25,}$/.test(cfg.botToken)) throw new Error('Set a dedicated VM_BOT_TOKEN.');
const media = new Media(cfg);
await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 });
const client = (name: string) => new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash,
  storage: join(cfg.stateDir, name + '.session') });
const tg = client('bot');
const assistant = client('assistant');
await assistant.connect();
const authorized = await assistant.getMe().catch(() => null);
if (!authorized || authorized.isBot) {
  await assistant.destroy();
  throw new Error('Authorize the separate test user locally: npm run assistant:login');
}
const me = await tg.start({ botToken: cfg.botToken }).catch(async () => {
  await assistant.destroy();
  await tg.destroy();
  throw new Error('Bot login failed. Verify the dedicated test bot token.');
});
if (!me.isBot || cfg.botToken.split(':')[0] !== String(me.id)) {
  await Promise.allSettled([assistant.destroy(), tg.destroy()]);
  throw new Error('Stored bot session is not for the configured token. Use a fresh test state directory.');
}
const rich = (content: string) => ({ type: 'html' as const, content, skipEntityDetection: true });
const withoutEmoji = (content: string) => content.replace(/<tg-emoji emoji-id="\d+">([^<]*)<\/tg-emoji>/g, '$1');
const rpcName = (error: unknown) => error && typeof error === 'object' && 'text' in error ? String(error.text) : '';
async function render<T>(content: string, emit: (c: ReturnType<typeof rich>) => Promise<T>): Promise<T> {
  try { return await emit(rich(content)); }
  catch (error) {
    const name = rpcName(error);
    if (content !== withoutEmoji(content) && /^(?:CUSTOM_EMOJI_INVALID|EMOJI_DOCUMENT_INVALID|RICH_MESSAGE_CUSTOM_EMOJI_INVALID|PREMIUM_ACCOUNT_REQUIRED)$/.test(name))
      return emit(rich(withoutEmoji(content)));
    throw error;
  }
}
const group = (chat: Chat | User): chat is Chat =>
  chat.type === 'chat' && ['supergroup', 'group'].includes(chat.chatType) && cfg.chats.has(chat.id);
const human = (user: Chat | User): user is User => user.type === 'user' && !user.isBot && !user.isDeleted;
const send = (m: Message, markup: string) => render(markup, content => tg.sendRichMessage(m.chat.inputPeer, {
  content, replyTo: m.id, mustReply: true, silent: true, threadId: m.replyToMessage?.threadId ?? undefined,
}));
type Panel = { peer: Chat['inputPeer']; id: number; queue?: boolean };
const panels = new Map<number, Panel>();
const revisions = new Map<number, Promise<unknown>>();
function updatePanel(chatId: number, v: PlayView) {
  const panel = panels.get(chatId);
  if (!panel) return;
  const task = (revisions.get(chatId) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (panels.get(chatId) !== panel) return;
    const newest = rooms.view(chatId);
    // An older track-end notification must never overwrite a newer song.
    if (v.run !== newest.run || v.paused !== newest.paused) return;
    await render(playerCard(newest, cfg.emoji, panel.queue), richMessage =>
      tg.editMessage({ chatId: panel.peer, message: panel.id, richMessage })).catch(() => {});
  });
  revisions.set(chatId, task);
  void task.finally(() => { if (revisions.get(chatId) === task) revisions.delete(chatId); });
}
const rooms = new Rooms(new TelegramVoice(assistant, media), updatePanel);
const progress = setInterval(() => {
  for (const [chat, panel] of panels) {
    const current = rooms.view(chat);
    if (current.current && !current.paused && !panel.queue && !revisions.has(chat)) updatePanel(chat, current);
  }
}, 15_000);
progress.unref();
const dispatcher = Dispatcher.for(tg);
const busy = new Set<number>();
type Selection = { group: number; actor: number; messageId?: number; tracks: Track[]; expires: number };
const selections = new Map<string, Selection>();
const expire = () => {
  for (const [key, value] of selections) if (value.expires <= Date.now()) selections.delete(key);
  if (selections.size >= 64) selections.delete(selections.keys().next().value!);
};
const trackFor = (u: User, track: Track) => ({ ...track, requestedBy: u.id, label: u.displayName.slice(0, 80) });
const add = (chat: number, u: User, tracks: Track[]) => rooms.enqueueMany(chat, tracks.map(t => trackFor(u, t)));
const isControl = (op: string): op is Operation => ['pause', 'resume', 'skip', 'stop'].includes(op);
async function handle(m: Message, chat: Chat, actor: User, name: typeof commands[number], args: string) {
  const status = async (heading: string, body: string) => { await send(m, info(heading, body, cfg.emoji)); };
  if (name === 'start' || name === 'help') { await send(m, helpCard(cfg.emoji)); return; }
  if (name === 'lyrics') { await send(m, await currentLyrics(media, rooms.view(chat.id), cfg.emoji)); return; }
  if (name === 'now' || name === 'queue') {
    const sent = await send(m, playerCard(rooms.view(chat.id), cfg.emoji, name === 'queue'));
    if (name === 'now' && rooms.view(chat.id).current) panels.set(chat.id, { peer: chat.inputPeer, id: sent.id });
    return;
  }
  if (isControl(name)) {
    const existing = rooms.view(chat.id);
    if (!await mayControl(tg, actor, chat, existing.current?.requestedBy ?? -1)) {
      await status('Playback controls', 'Only an admin or the current track requester can do that.'); return;
    }
    if (!await rooms.control(chat.id, name, existing.run)) { await status('Playback controls', 'That action is not available now.'); return; }
    if (!panels.has(chat.id)) await send(m, playerCard(rooms.view(chat.id), cfg.emoji));
    return;
  }
  if (!args) { await status('Play music', 'Use /play <song>, /search <song>, or /playlist <link>.'); return; }
  if (busy.has(chat.id)) { await status('One request at a time', 'A music request is already being prepared.'); return; }
  busy.add(chat.id);
  try {
    const tracks = name === 'playlist' ? await media.playlist(args) : await media.search(args);
    if (!tracks.length) { await status('No tracks found', 'Try a different song or playlist.'); return; }
    if (name === 'search') {
      expire();
      const token = randomBytes(8).toString('hex');
      const entry: Selection = { actor: actor.id, group: chat.id, tracks, expires: Date.now() + 120_000 };
      selections.set(token, entry);
      try { entry.messageId = (await send(m, searchCard(tracks, token, cfg.emoji))).id; }
      catch (error) { selections.delete(token); throw error; }
    } else {
      const before = rooms.view(chat.id);
      const loading = await send(m, info(before.current ? 'Adding to queue' : 'Preparing audio',
        name === 'playlist' ? tracks.length + ' playable tracks' : tracks[0]!.title, cfg.emoji));
      let v: PlayView;
      try { v = await add(chat.id, actor, name === 'playlist' ? tracks : tracks.slice(0, 1)); }
      catch (error) {
        await render(info('Playback unavailable', error instanceof Error ? error.message : 'Try again.', cfg.emoji),
          richMessage => tg.editMessage({ chatId: chat.inputPeer, message: loading.id, richMessage })).catch(() => {});
        return;
      }
      const markup = playerCard(v, cfg.emoji, !!before.current);
      await render(markup, richMessage => tg.editMessage({ chatId: chat.inputPeer, message: loading.id, richMessage }));
      if (!before.current) panels.set(chat.id, { peer: chat.inputPeer, id: loading.id });
      else updatePanel(chat.id, v);
    }
  } finally { busy.delete(chat.id); }
}
dispatcher.onNewMessage(filters.command([...commands]), m => {
  const chat = m.chat, actor = m.sender;
  if (m.isOutgoing || !group(chat) || !human(actor)) return;
  const parsed = parseCommand(m.text, me.username ?? undefined);
  if (!parsed) return;
  void handle(m, chat, actor, parsed.name, parsed.args).catch(() =>
    send(m, info('Request not completed', 'Check /now before retrying.', cfg.emoji)).catch(() => {}));
});
dispatcher.onCallbackQuery(async query => {
  const chat = query.chat, actor = query.user, data = query.dataStr ?? '';
  if (!group(chat) || !human(actor)) return;
  const edit = (content: string) => render(content, richMessage => query.editMessage({ richMessage }));
  const answer = (text?: string) => query.answer(text ? { text } : undefined).catch(() => {});
  const pick = /^vmselect:([a-f0-9]{16}):([0-4])$/.exec(data);
  if (pick) {
    const entry = selections.get(pick[1]!);
    const track = entry?.tracks[Number(pick[2])];
    if (!entry || !track || entry.group !== chat.id || entry.messageId !== query.messageId ||
        entry.actor !== actor.id || entry.expires <= Date.now()) { await answer('This selection is not available to you.'); return; }
    if (busy.has(chat.id)) { await answer('Another request is loading.'); return; }
    busy.add(chat.id); selections.delete(pick[1]!);
    await answer('Adding track…');
    try {
      const before = rooms.view(chat.id);
      const v = await add(chat.id, actor, [track]);
      if (!before.current) panels.set(chat.id, { peer: chat.inputPeer, id: query.messageId });
      await edit(playerCard(v, cfg.emoji, !!before.current)).catch(() => {});
      if (before.current) updatePanel(chat.id, v);
    } catch {
      await edit(info('Playback unavailable', 'Check /now, the media API and Voice Chat before retrying.', cfg.emoji)).catch(() => {});
    } finally { busy.delete(chat.id); }
    return;
  }
  const match = /^vm:([a-f0-9]{16}):(queue|now|pause|resume|skip|stop)$/.exec(data);
  const existing = rooms.view(chat.id);
  if (!match || existing.run !== match[1] || !existing.current) { await answer('This player is no longer active.'); return; }
  const op = match[2]!;
  if (!isControl(op)) {
    const panel = panels.get(chat.id);
    if (panel?.id === query.messageId) panel.queue = op === 'queue';
    await answer();
    await edit(playerCard(existing, cfg.emoji, op === 'queue')).catch(() => {});
    return;
  }
  if (!await mayControl(tg, actor, chat, existing.current.requestedBy)) { await answer('Only admins or the requester can control this track.'); return; }
  if (busy.has(chat.id)) { await answer('One music action at a time.'); return; }
  busy.add(chat.id);
  await answer();
  try {
    if (await rooms.control(chat.id, op, match[1]) && panels.get(chat.id)?.id !== query.messageId)
      await edit(playerCard(rooms.view(chat.id), cfg.emoji)).catch(() => {});
  } catch { await edit(info('Control not completed', 'Use /now to check the current stream.', cfg.emoji)).catch(() => {}); }
  finally { busy.delete(chat.id); }
});
dispatcher.onError(() => { console.error('A Telegram update could not be processed.'); return true; });
console.log('VenomMusic Next ready for allowlisted test groups.');
async function close() {
  clearInterval(progress);
  await rooms.close();
  await Promise.allSettled([tg.destroy(), assistant.destroy()]);
}
process.once('SIGTERM', () => { void close(); });
process.once('SIGINT', () => { void close(); });
