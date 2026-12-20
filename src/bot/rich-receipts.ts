import type { Message } from '@mtcute/node';

/** Inspect Telegram's returned markup, not text that was generated locally. */
export function acknowledgedCustomEmoji(raw: unknown) {
  let total = 0;
  const pending: unknown[] = [raw];
  for (let i = 0; pending.length && i < 2_048; i++) {
    const current = pending.pop();
    if (!current || typeof current !== 'object' || ArrayBuffer.isView(current)) continue;
    if ('_' in current && current._ === 'textCustomEmoji') total++;
    for (const value of Object.values(current).slice(0, 256)) if (value && typeof value === 'object') pending.push(value);
  }
  return total;
}

type Receipt = Pick<Message, 'richMessage' | 'replyToMessage' | 'entities'>;
/** Log a fixed diagnosis only; no markup, source ID or message body. */
export function richReceiptIssue(message: Receipt, expected: number, groupReply: boolean) {
  if (groupReply && (message.replyToMessage?.origin !== 'same_chat' || !message.replyToMessage.id)) return 'reply-not-confirmed';
  if (expected <= 0) return 'catalogue-empty-for-card';
  const received = acknowledgedCustomEmoji(message.richMessage?.raw) +
    (message.entities?.filter(entity => entity.raw._ === 'messageEntityCustomEmoji').length ?? 0);
  return received < expected ? 'custom-emoji-count-reduced' : undefined;
}
