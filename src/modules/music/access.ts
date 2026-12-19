import { bounded } from '../../bot/time.js';
import type { Chat, ChatMember, TelegramClient, User } from '@mtcute/node';
import { createLogger } from '../../logger.js';

const log = createLogger('music-access');

export const commands = ['start', 'help', 'ping', 'status', 'play', 'vplay', 'playlist', 'search', 'queue', 'now', 'pause', 'resume', 'skip', 'end', 'lyrics', 'seek', 'reconnect', 'loop', 'shuffle', 'remove', 'clearqueue', 'voteskip', 'settings', 'playmode'] as const;
export type MusicCommand = typeof commands[number];
export const musicAliases = {
  menu: 'start', commands: 'help', health: 'status',
  playmusic: 'play', playvideo: 'vplay', ytsearch: 'search', ytplaylist: 'playlist',
  q: 'queue', listqueue: 'queue', np: 'now', nowplaying: 'now', playing: 'now', player: 'now',
  pausemusic: 'pause', unpause: 'resume', continue: 'resume', next: 'skip', skiptrack: 'skip',
  endmusic: 'end', stopmusic: 'end', leavevc: 'end',
  lyricsget: 'lyrics', lyricsfind: 'lyrics',
  jump: 'seek', rejoinvc: 'reconnect', repeat: 'loop', mixqueue: 'shuffle',
  dequeue: 'remove', emptyqueue: 'clearqueue', skipvote: 'voteskip',
  setting: 'settings', musicsettings: 'settings', requestmode: 'playmode',
} as const satisfies Record<string, MusicCommand>;
export const commandNames = [...commands, ...Object.keys(musicAliases)];

export function canonicalMusicCommand(word: string): MusicCommand | undefined {
  const name = word.toLowerCase();
  if (Object.hasOwn(musicAliases, name)) return musicAliases[name as keyof typeof musicAliases];
  return commands.find(command => command === name);
}

export function parseCommand(value: string | Uint8Array, username?: string) {
  if (typeof value !== 'string') return null;
  const m = /^\/([a-z]+)(?:@([a-z0-9_]+))?(?:\s+([\s\S]*))?$/i.exec(value.trim());
  if (!m || (m[2] && m[2].toLowerCase() !== username?.toLowerCase())) return null;
  const name = canonicalMusicCommand(m[1]!);
  if (!name) return null;
  return { name, args: m[3]?.trim() ?? '' };
}
export async function isAdmin(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat) {
  if (actor.isBot || actor.isDeleted) return false;
  const member = await bounded(tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }), 8000)
    .catch(error => { log.warn('Admin membership lookup failed', error); return null; });
  return member?.status === 'creator' || member?.status === 'admin';
}
export function isGroupMember(member: ChatMember | null | undefined) {
  return member?.status === 'member' || member?.status === 'admin' || member?.status === 'creator' ||
    member?.status === 'restricted' && member.isMember === true;
}

const actionablePlaybackError = /^(?:Open Voice Chat|Playback assistant is offline|The assistant is muted by the group\.|No audio connection returned\.|Voice Chat connection (?:did not become ready|failed)\.|Close the current stream before opening another\.|Audio could not be prepared\.|Media API |All playback slots are busy\.|This would exceed the 30-track queue\.|Player is (?:shutting down|busy)\.|Invalid playback position\.|Video playback requires|Use |Give |Reply to )/;
export function playbackError(error: unknown, fallback: string) {
  const message = error instanceof Error ? error.message : '';
  return actionablePlaybackError.test(message) ? message : fallback;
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
