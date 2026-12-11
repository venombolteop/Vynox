import { tl } from '@mtcute/node';

const MIN_EDIT_MS = 1250;

export function panelRefreshMs(active: number) {
  return Math.min(90_000, Math.max(15_000, active * 2500));
}

/** In mtcute 0.32.9 the RPC text normalizes the suffix into a seconds field. */
export function floodWaitMs(error: unknown): number {
  if (!tl.RpcError.is(error) || error.code !== 420) return 0;
  const seconds = error.is('FLOOD_WAIT_%d') || error.is('FLOOD_PREMIUM_WAIT_%d') || error.is('FLOOD_TEST_PHONE_WAIT_%d') ? error.seconds :
    Number(/^FLOOD_(?:PREMIUM_|TEST_PHONE_)?WAIT_(\d+)$/.exec(error.text)?.[1]);
  return Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 0xffffffff ?
    Math.max(seconds, 1) * 1000 : 0;
}

type Entry = { attempted: number; sent?: { id: number; key: string } };

/** History is per chat; FLOOD_WAIT on messages.editMessage applies across chats. */
export class PanelEdits {
  private readonly entries = new Map<number, Entry>();
  private floodUntil = 0;
  constructor(private readonly clock = () => performance.now()) {}

  delay(chat: number, active?: number) {
    const previous = this.entries.get(chat);
    return Math.max(0, Math.ceil(Math.max(this.floodUntil, previous ?
      previous.attempted + (active === undefined ? MIN_EDIT_MS : panelRefreshMs(active)) : 0) - this.clock()));
  }

  unchanged(chat: number, id: number, key: string) {
    const sent = this.entries.get(chat)?.sent;
    return sent?.id === id && sent.key === key;
  }

  attempt(chat: number) {
    const entry = this.entries.get(chat) ?? { attempted: 0 };
    entry.attempted = this.clock();
    this.entries.delete(chat);
    this.entries.set(chat, entry);
    if (this.entries.size > 512) this.entries.delete(this.entries.keys().next().value!);
  }

  sent(chat: number, id: number, key: string) {
    const entry = this.entries.get(chat);
    if (entry) entry.sent = { id, key };
  }

  rejected(error: unknown) {
    const delay = floodWaitMs(error);
    if (delay) this.floodUntil = Math.max(this.floodUntil, this.clock() + delay);
    return tl.RpcError.is(error, 'MESSAGE_NOT_MODIFIED');
  }
}
