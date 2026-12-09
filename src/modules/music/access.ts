import type { Chat, TelegramClient, User } from '@mtcute/node';

export const commands = ['start', 'help', 'play', 'playlist', 'search', 'queue', 'now', 'pause', 'resume', 'skip', 'stop', 'lyrics'] as const;
export function parseCommand(value: string | Uint8Array, username?: string) {
  if (typeof value !== 'string') return null;
  const m = /^\/([a-z]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(value.trim());
  if (!m || (m[2] && m[2].toLowerCase() !== username?.toLowerCase())) return null;
  const name = m[1]?.toLowerCase();
  if (!commands.some(command => command === name)) return null;
  return { name: name as typeof commands[number], args: m[3]?.trim() ?? '' };
}
export async function mayControl(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat, requestedBy: number) {
  if (actor.isBot || actor.isDeleted) return false;
  if (actor.id === requestedBy) return true;
  const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }).catch(() => null);
  return member?.status === 'creator' || member?.status === 'admin';
}
