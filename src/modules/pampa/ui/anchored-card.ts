// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { Reply } from './delivery.js';
import { commandTarget } from './delivery.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-anchor');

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

export async function deliverAnchored<T>({
  target, preferEmoji = false, groupWithoutAnchor = false, send, anchor, cleanup,
}: {
  target: Target;
  preferEmoji?: boolean;
  groupWithoutAnchor?: boolean;
  send: (target: Target) => Promise<T>;
  anchor: (threadId?: number) => Promise<number>;
  cleanup: (id: number) => Promise<void>;
}): Promise<T> {
  // DMs have no reply target and never leave an emoji bubble.
  if (target.replyTo === undefined && !groupWithoutAnchor) return send(target);
  if (target.replyTo !== undefined && !preferEmoji) {
    try { return await send(target); }
    catch (error) { if (!isReplyMissing(error)) throw error; }
  }
  const id = await anchor(target.threadId);
  try {
    return await send(commandTarget('group', id, target.threadId));
  } finally {
    // Only this bot-owned stand-in is removed, never the rich card.
    void cleanup(id).catch(error => log.warn('Temporary emoji anchor cleanup failed', error));
  }
}

export async function editInPlace<T>(edit: () => Promise<T>): Promise<T | undefined> {
  try { return await edit(); }
  catch (error) {
    if (!/\bMESSAGE_NOT_MODIFIED\b/.test(rpcText(error))) throw error;
  }
}
