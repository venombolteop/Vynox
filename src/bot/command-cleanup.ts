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

/** A rejected deletion is non-fatal; never retry or remove the confirmed bot response. */
export async function cleanHandledCommand(
  commandId: number, replyId: number | undefined, remove: (id: number) => Promise<unknown>,
) {
  if (!Number.isSafeInteger(commandId) || commandId < 1 || !replyId || !Number.isSafeInteger(replyId) ||
      replyId < 1 || replyId === commandId) return;
  try { await remove(commandId); } catch { /* Telegram may deny Delete Messages. */ }
}
