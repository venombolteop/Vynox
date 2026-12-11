// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { Reply } from './delivery.js';

type Target = Partial<Reply>;

export function rpcText(error: unknown): string {
  if (!(error instanceof Error)) return '';
  return [error.message, 'text' in error ? String(error.text) : ''].join(' ');
}
export function isReplyMissing(error: unknown): boolean {
  return error instanceof Error && (error.constructor.name === 'MtMessageNotFoundError' ||
    /\b(REPLY_MESSAGE_ID_INVALID|REPLY_TO_INVALID|MSG_ID_INVALID|MESSAGE_ID_INVALID)\b/.test(rpcText(error)));
}

export function isEmojiRejected(error: unknown): boolean {
  return /\b(CUSTOM_EMOJI_INVALID|CUSTOM_EMOJI_NOT_ALLOWED|DOCUMENT_INVALID|PREMIUM_ACCOUNT_REQUIRED|ENTITY_BOUNDS_INVALID)\b/.test(rpcText(error));
}

export function mayReplaceEdit(error: unknown) {
  return isReplyMissing(error) || /\b(MESSAGE_EDIT_TIME_EXPIRED|MESSAGE_AUTHOR_REQUIRED)\b/.test(rpcText(error));
}

/** For a reply, try existing same-topic targets only. No direct-send fallback. */
export async function deliverReply<T>(target: Target, send: (target: Target) => Promise<T>,
  alternatives: readonly number[] = [],
  recover?: (attempted: readonly number[]) => Promise<readonly number[]>): Promise<T> {
  if (target.replyTo === undefined) return send(target);
  let last: unknown;
  const attempted = new Set<number>();
  const attempt = async (choices: readonly number[], max: number): Promise<{ value: T } | undefined> => {
    for (const replyTo of [...new Set(choices)].filter(id => Number.isSafeInteger(id) && id > 0 && !attempted.has(id)).slice(0, max)) {
      attempted.add(replyTo);
      const { threadId, ...base } = target;
      try { return { value: await send({ ...base, replyTo, ...(threadId && threadId !== replyTo ? { threadId } : {}), mustReply: true }) }; }
      catch (error) { if (!isReplyMissing(error)) throw error; last = error; }
    }
  };
  const first = await attempt([target.replyTo, ...alternatives], 4);
  if (first) return first.value;
  if (recover) {
    const second = await attempt(await recover([...attempted]), 2);
    if (second) return second.value;
  }
  throw last ?? new Error('No live Telegram reply target remained.');
}

export async function editInPlace<T>(edit: () => Promise<T>): Promise<T | undefined> {
  try { return await edit(); }
  catch (error) {
    if (!/\bMESSAGE_NOT_MODIFIED\b/.test(rpcText(error))) throw error;
  }
}
