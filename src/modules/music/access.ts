import { bounded } from '../../bot/time.js';
import type { Chat, TelegramClient, User } from '@mtcute/node';

export const commands = ['start', 'help', 'ping', 'status', 'play', 'vplay', 'playlist', 'search', 'queue', 'now', 'pause', 'resume', 'skip', 'stop', 'lyrics', 'seek', 'reconnect', 'loop', 'shuffle', 'remove', 'clearqueue', 'voteskip', 'settings', 'playmode'] as const;
export function parseCommand(value: string | Uint8Array, username?: string) {
  if (typeof value !== 'string') return null;
  const m = /^\/([a-z]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(value.trim());
  if (!m || (m[2] && m[2].toLowerCase() !== username?.toLowerCase())) return null;
  const name = m[1]?.toLowerCase();
  if (!commands.some(command => command === name)) return null;
  return { name: name as typeof commands[number], args: m[3]?.trim() ?? '' };
}
export async function isAdmin(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat) {
  if (actor.isBot || actor.isDeleted) return false;
  const member = await bounded(tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }), 8000).catch(() => null);
  return member?.status === 'creator' || member?.status === 'admin';
}

export function seekSeconds(input: string): number | undefined {
  if (/^\d{1,4}$/.test(input)) return Number(input);
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(input);
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
}

export async function mayControl(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat, requestedBy: number) {
  if (actor.isBot || actor.isDeleted) return false;
  return actor.id === requestedBy || isAdmin(tg, actor, chat);
}
