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
  private readonly waiting = new Map<string, Set<(id?: number) => void>>();
  private pendingWaits = 0;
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
    if (stable) for (const offer of this.waiting.get(key) ?? []) offer(id);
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

  waitFor(chatId: number, scope: number, excluded: readonly number[], ms: number, signal?: AbortSignal) {
    const key = chatId + ':' + scope;
    if (signal?.aborted) return Promise.resolve(undefined);
    const cached = this.entries.get(key)?.find(entry => entry.stable && !excluded.includes(entry.id) && entry.expires > this.now());
    if (cached) return Promise.resolve(cached.id);
    const waiting = this.waiting.get(key) ?? new Set<(id?: number) => void>();
    if (this.pendingWaits >= 32 || waiting.size >= 2) return Promise.resolve(undefined);
    return new Promise<number | undefined>(resolve => {
      const stop = () => offer();
      const timer = setTimeout(stop, ms);
      const offer = (id?: number) => {
        if (id !== undefined && excluded.includes(id)) return;
        if (!waiting.delete(offer)) return;
        this.pendingWaits--;
        if (!waiting.size) this.waiting.delete(key);
        signal?.removeEventListener('abort', stop);
        clearTimeout(timer);
        resolve(id);
      };
      waiting.add(offer);
      this.waiting.set(key, waiting);
      this.pendingWaits++;
      signal?.addEventListener('abort', stop, { once: true });
    });
  }

  leave(chatId: number) {
    for (const key of this.entries.keys()) if (key.startsWith(chatId + ':')) this.entries.delete(key);
    for (const [key, waits] of this.waiting) if (key.startsWith(chatId + ':')) for (const offer of waits) offer();
  }
}
