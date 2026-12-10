import type { Message } from '@mtcute/node';
import { isMusicGroup } from '../config/scope.js';

type AnchorMessage = Pick<Message, 'id' | 'chat' | 'isOutgoing' | 'isService' | 'isTopicMessage' | 'replyToMessage' | 'text'>;
type Entry = { id: number; expires: number; stable: boolean };
const ttl = 15 * 60_000;
const validId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/** Undefined = a forum topic was indicated but its identity could not be verified. */
export function replyScope(message: Pick<AnchorMessage, 'chat' | 'isTopicMessage' | 'replyToMessage'>) {
  const chat = message.chat;
  if (!isMusicGroup(chat)) return;
  if (chat.type !== 'chat' || !chat.isForum) return 0;
  if (!message.isTopicMessage) return 1;
  const topic = message.replyToMessage?.threadId;
  return validId(topic) ? topic : undefined;
}

/** Recent real messages only. Keep IDs, never the text or sender. */
export class ReplyAnchors {
  private readonly entries = new Map<string, Entry[]>();
  constructor(private readonly now = Date.now) {}

  remember(message: AnchorMessage) {
    if (message.isOutgoing || message.isService) return;
    this.add(message.chat.id, replyScope(message), message.id, !/^\s*\//.test(message.text));
  }

  add(chatId: number, scope: number | undefined, id: number, stable = true) {
    if (scope === undefined || !Number.isSafeInteger(chatId) || chatId >= 0 || !validId(id)) return;
    const expires = this.now() + ttl;
    const key = chatId + ':' + scope;
    const previous = (this.entries.get(key) ?? []).filter(entry => entry.id !== id && entry.expires > this.now());
    this.entries.delete(key);
    if (this.entries.size >= 256) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, [{ id, expires, stable }, ...previous].slice(0, 8));
  }

  /** Only ordinary, recent anchors eligible to outlive command cleanup. */
  cleanupBefore(chatId: number, scope: number | undefined, command: number) {
    if (scope === undefined) return;
    return this.entries.get(chatId + ':' + scope)?.find(entry =>
      entry.stable && entry.id < command && entry.expires > this.now())?.id;
  }

  before(chatId: number, scope: number | undefined, command: number) {
    if (scope === undefined) return [];
    const list = (this.entries.get(chatId + ':' + scope) ?? [])
      .filter(entry => entry.id < command && entry.expires > this.now());
    return [...list.filter(entry => entry.stable), ...list.filter(entry => !entry.stable)].slice(0, 3).map(entry => entry.id);
  }

  recent(chatId: number, scope: number | undefined, excluded: readonly number[] = []) {
    if (scope === undefined) return [];
    const list = (this.entries.get(chatId + ':' + scope) ?? [])
      .filter(entry => !excluded.includes(entry.id) && entry.expires > this.now());
    return [...list.filter(entry => entry.stable), ...list.filter(entry => !entry.stable)].slice(0, 5).map(entry => entry.id);
  }

  leave(chatId: number) {
    for (const key of this.entries.keys()) if (key.startsWith(chatId + ':')) this.entries.delete(key);
  }
}
