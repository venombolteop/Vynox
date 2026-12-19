import type { Chat, ChatMemberUpdate, InputPeerLike, Message, TelegramClient } from '@mtcute/node';
import { bounded } from './time.js';
import { buttonRow, escape, quote, table, title } from '../ui/layout.js';
import type { EmojiPalette } from '../ui/emoji.js';
import { render } from '../ui/telegram-rich.js';
import { createLogger } from '../logger.js';

const log = createLogger('presence');

type LifecycleChat = Pick<Chat, 'id' | 'chatType' | 'title' | 'username'>;
type Presence = 'added' | 'left' | 'removed';
export type ChatPresence = { kind: Presence; chat: LifecycleChat; at: number };
const supported = new Set(['group', 'supergroup', 'gigagroup', 'community', 'channel']);
const handle = (value?: string | null) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value) ? value : undefined;

export function presenceFromMember(update: Pick<ChatMemberUpdate, 'raw' | 'type' | 'chat' | 'date'>, self: number): ChatPresence | undefined {
  if (update.raw.userId !== self) return;
  const tag = update.type;
  const kind = tag === 'added' || tag === 'joined' ? 'added' : tag === 'left' ? 'left' :
    tag === 'kicked' || tag === 'demoted_kicked' ? 'removed' : undefined;
  if (kind && supported.has(update.chat.chatType)) return { kind, chat: update.chat, at: update.date.getTime() };
}

export function presenceFromMessage(message: Pick<Message, 'raw' | 'chat' | 'date'>, self: number): ChatPresence | undefined {
  const raw = message.raw;
  if (raw._ !== 'messageService') return;
  const action = raw.action;
  const sender = raw.fromId?._ === 'peerUser' ? raw.fromId.userId : undefined;
  let kind: Presence | undefined;
  if (action._ === 'messageActionChatAddUser' && action.users.includes(self)) kind = 'added';
  if ((action._ === 'messageActionChatJoinedByLink' || action._ === 'messageActionChatJoinedByRequest') && sender === self) kind = 'added';
  if (action._ === 'messageActionChatDeleteUser' && action.userId === self) kind = sender === self ? 'left' : 'removed';
  if (kind && message.chat.type === 'chat' && supported.has(message.chat.chatType))
    return { kind, chat: message.chat, at: message.date.getTime() };
}

export class PresenceDedupe {
  private seen = new Map<number, { joined: boolean; at: number }>();
  constructor(private readonly now = Date.now) {}
  accepts(event: ChatPresence) {
    const { chat, at, kind } = event;
    if (!Number.isFinite(at) || at < this.now() - 120_000 || at > this.now() + 15_000 ||
        !Number.isSafeInteger(chat.id) || chat.id >= 0 || !supported.has(chat.chatType)) return false;
    const last = this.seen.get(chat.id);
    const joined = kind === 'added';
    if (last && (at < last.at || joined === last.joined && at - last.at < 120_000)) return false;
    this.seen.delete(chat.id);
    this.seen.set(chat.id, { joined, at });
    if (this.seen.size > 512) this.seen.delete(this.seen.keys().next().value!);
    return true;
  }
}

export function presenceCard(event: ChatPresence, botUsername: string | undefined, palette: EmojiPalette) {
  const joined = event.kind === 'added';
  const label = event.kind === 'left' ? 'Bot left a chat' : joined ? 'Bot added to a chat' : 'Bot removed from a chat';
  const user = handle(event.chat.username);
  const bot = handle(botUsername);
  const type = ({ group: 'Group', supergroup: 'Supergroup', gigagroup: 'Gigagroup', community: 'Community', channel: 'Channel' } as Record<string, string>)[event.chat.chatType];
  // Never export private chat titles, IDs, member/actor identities or invite links.
  const name = user ? '<a href="https://t.me/' + user + '">' + escape(event.chat.title.trim().slice(0, 100) || '@' + user) + '</a>' : 'Private chat';
  return title(label, palette, joined ? 'OK' : 'WARN') + quote('VenomMusic Next · Chat activity', palette) +
    table([
      ['Chat', name, 'GROUP'],
      ['Type', type ?? 'Chat', 'INFO'],
      ['Bot', bot ? '@' + bot : 'VenomMusic Next', 'BOT'],
      ['Time (UTC)', new Date(event.at).toISOString().slice(0, 19).replace('T', ' '), 'CLOCK'],
    ], palette) + (user ? buttonRow([{ text: 'Open chat', icon: 'GROUP', symbol: '↗', url: 'https://t.me/' + user }], palette) : '');
}

type LoggerClient = Pick<TelegramClient, 'getChat' | 'sendRichMessage' | 'sendText'>;
export function chatLifecycleLogger(tg: LoggerClient, destination: number | undefined,
  botUsername: string | undefined, palette: EmojiPalette, signal: AbortSignal,
  warn: (message: string, error?: unknown) => void = (message, error) => log.warn(message, error)) {
  let target: { peer: InputPeerLike; until: number } | undefined;
  let waiting = 0;
  let queue = Promise.resolve();
  return (event: ChatPresence): Promise<void> => {
    if (!destination || event.chat.id === destination || waiting >= 16 || signal.aborted) return Promise.resolve();
    waiting++;
    queue = queue.then(async () => {
      if (signal.aborted) return;
      if (!target || target.until <= Date.now()) {
        const chat = await bounded(tg.getChat(destination), 5500);
        if (chat.id !== destination || !supported.has(chat.chatType)) return;
        target = { peer: chat.inputPeer, until: Date.now() + 5 * 60_000 };
      }
      const { peer } = target;
      const options = () => ({ silent: true, abortSignal: AbortSignal.any([signal, AbortSignal.timeout(7000)]) });
      await bounded(render(presenceCard(event, botUsername, palette),
        content => tg.sendRichMessage(peer, { content, ...options() }),
        text => tg.sendText(peer, text, options())), 16_000);
    }).catch(error => { target = undefined; warn('Chat lifecycle card was not confirmed by the configured logger.', error); })
      .finally(() => { waiting--; });
    return queue;
  };
}
