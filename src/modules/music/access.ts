import { logFailure } from '../../log.js';
import { readBotCommand } from '../../bot/command-input.js';
import { bounded } from '../../bot/time.js';
import type { Chat, TelegramClient, User } from '@mtcute/node';

export const commands = ['start', 'help', 'ping', 'status', 'play', 'vplay', 'playlist', 'search', 'queue', 'now', 'pause', 'resume', 'skip', 'end', 'lyrics', 'seek', 'reconnect', 'loop', 'shuffle', 'remove', 'clearqueue', 'voteskip', 'settings', 'playmode', 'mixtape', 'blindbeat'] as const;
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

export function parseCommand(value: string | Uint8Array, username?: string | readonly string[]) {
  const parsed = readBotCommand(value, username);
  if (!parsed) return null;
  const name = canonicalMusicCommand(parsed.word);
  return name ? { name, args: parsed.args } : null;
}
export async function isAdmin(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat) {
  if (actor.isBot || actor.isDeleted) return false;
  const member = await bounded(tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }), 8000).catch(error => { logFailure('telegram', 'Group admin lookup failed', error, chat.id); return null; });
  return member?.status === 'creator' || member?.status === 'admin';
}

export function seekSeconds(input: string): number | undefined {
  if (/^\d{1,5}$/.test(input)) return Number(input);
  const hours = /^(\d{1,2}):([0-5]\d):([0-5]\d)$/.exec(input);
  if (hours) return Number(hours[1]) * 3600 + Number(hours[2]) * 60 + Number(hours[3]);
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(input);
  return match ? Number(match[1]) * 60 + Number(match[2]) : undefined;
}

export async function mayControl(tg: Pick<TelegramClient, 'getChatMember'>, actor: User, chat: Chat, requestedBy: number) {
  if (actor.isBot || actor.isDeleted) return false;
  return actor.id === requestedBy || isAdmin(tg, actor, chat);
}

export function isVerifiedGroupMember(member: import('@mtcute/node').ChatMember | null | undefined) {
  return member?.status === 'member' || member?.status === 'admin' || member?.status === 'creator' ||
    (member?.status === 'restricted' && member.isMember === true);
}

const publicStartErrors = new Set([
  'This would exceed the 30-track queue.',
  'Player is busy. Try again shortly.',
  'A Blindbeat clip is preparing or playing. Try again in a moment.',
  'All playback slots are busy. Use /reconnect when a group finishes.',
  'The assistant is muted by the group.',
  'The bot is no longer in that group.',
  'The bot is leaving that group.',
]);

export function publicPlaybackStartError(error: unknown) {
  return error instanceof Error && publicStartErrors.has(error.message)
    ? error.message : 'Playback could not start. Try again or use /reconnect.';
}
