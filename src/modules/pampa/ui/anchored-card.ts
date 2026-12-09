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

/** Reply to the real source. A Telegram rejection may allow one send without the missing reply, not a new anchor. */
export async function deliverReply<T>(target: Target, send: (target: Target) => Promise<T>): Promise<T> {
  try { return await send(target); }
  catch (error) {
    if (target.replyTo === undefined || !isReplyMissing(error)) throw error;
    return send(target.threadId === undefined ? {} : { threadId: target.threadId });
  }
}

export async function editInPlace<T>(edit: () => Promise<T>): Promise<T | undefined> {
  try { return await edit(); }
  catch (error) {
    if (!/\bMESSAGE_NOT_MODIFIED\b/.test(rpcText(error))) throw error;
  }
}
