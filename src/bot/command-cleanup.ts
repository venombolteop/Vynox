import type { Message } from '@mtcute/node';
import { isMusicGroup } from '../config/scope.js';

type CommandMessage = Pick<Message, 'id' | 'chat' | 'isOutgoing' | 'raw'>;

/** Only the specific, incoming text command can be removed, never its reply or a media caption. */
export function canCleanCommand(message: CommandMessage, enabled: boolean) {
  const { chat, id, raw } = message;
  return enabled && !message.isOutgoing && isMusicGroup(chat) &&
    Number.isSafeInteger(id) && id > 0 && raw._ === 'message' && !raw.fwdFrom && !raw.pinned &&
    !raw.viaBotId && !raw.viaBusinessBotId && /^\s*\/[a-z]/i.test(raw.message) &&
    (!raw.media || raw.media._ === 'messageMediaEmpty' || raw.media._ === 'messageMediaWebPage');
}

/**
 * Keep the actual command as the default reply anchor. Cleanup is possible
 * only when a separate, ordinary-chat reply anchor is available.
 */
export function commandReplyAnchor(message: CommandMessage & Pick<Message, 'replyToMessage'>, enabled: boolean, recent?: () => number | undefined) {
  const original = message.replyToMessage;
  if (canCleanCommand(message, enabled) && message.chat.type === 'chat' && !message.chat.isForum) {
    if (original?.origin === 'same_chat' && !original.isScheduled && !original.isForumTopic &&
        Number.isSafeInteger(original.id) && original.id! > 0 && original.id! < message.id) {
      return { command: message.id, original: original.id! };
    }
    // An explicit but unsuitable reply must not be silently replaced.
    const fallback = !original ? recent?.() : undefined;
    if (fallback !== undefined && Number.isSafeInteger(fallback) && fallback > 0 && fallback < message.id) {
      return { command: message.id, original: fallback };
    }
  }
  return { command: message.id };
}

/** A rejected deletion is non-fatal; never retry or remove the confirmed bot response. */
export async function cleanHandledCommand(
  commandId: number, replyId: number | undefined, remove: (id: number) => Promise<unknown>,
) {
  if (!Number.isSafeInteger(commandId) || commandId < 1 || !replyId || !Number.isSafeInteger(replyId) ||
      replyId < 1 || replyId === commandId) return;
  try { await remove(commandId); } catch { /* Telegram may deny Delete Messages. */ }
}
