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
  alternatives: readonly number[] = []): Promise<T> {
  if (target.replyTo === undefined) return send(target);
  let last: unknown;
  const ids = [...new Set([target.replyTo, ...alternatives])].slice(0, 4);
  for (const replyTo of ids) {
    if (!Number.isSafeInteger(replyTo) || replyTo < 1) continue;
    try { return await send({ ...target, replyTo, mustReply: true }); }
    catch (error) { if (!isReplyMissing(error)) throw error; last = error; }
  }
  throw last ?? new Error('No live Telegram reply target remained.');
}

export async function editInPlace<T>(edit: () => Promise<T>): Promise<T | undefined> {
  try { return await edit(); }
  catch (error) {
    if (!/\bMESSAGE_NOT_MODIFIED\b/.test(rpcText(error))) throw error;
  }
}
