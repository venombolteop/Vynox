// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { formatIst } from '../../../ui/clock.js';
import { explicitReply } from '../ui/delivery.js';
import { getMarkedPeerId } from '@mtcute/core';
import type { Chat, ChatMember, FullUser, Message, TelegramClient, User } from '@mtcute/node';
import { profileMention, telegramUsername, telegramUsernames } from '../ui/cards.js';
import type { View } from '../ui/cards.js';
import { chatMode } from '../ui/delivery.js';
import { chatProfileView } from './chat-profile.js';
import { userProfileBadgeLines, userProfileExtras, userProfilePublicLinks } from './profile-extras.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-profile');

type Client = Pick<TelegramClient, 'resolvePeer' | 'getUser' | 'getFullUser' | 'getReplyTo' |
  'getChat' | 'getFullChat' | 'getChatMember'>;
type Command = 'info' | 'id' | 'chatinfo';
type Target = Readonly<{ kind: 'user'; user: User } | { kind: 'chat'; chat: Chat } |
  { kind: 'unavailable'; reason: string }>;
type ProfileCall = <T>(task: () => Promise<T>) => Promise<T | undefined>;
const NOT_AVAILABLE = 'Not available';
const HANDLE = /^@[A-Za-z][A-Za-z0-9_]{3,31}$/;
const ID = /^[1-9]\d{0,15}$/;
const PROFILE_BUDGET_MS = 10_000;

function deadline(timeoutMs: number): ProfileCall {
  const expires = performance.now() + timeoutMs;
  return async <T>(task: () => Promise<T>) => {
    const remaining = Math.ceil(expires - performance.now());
    if (remaining <= 0) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(task).catch(error => {
          log.debug('Profile enrichment task failed', error);
          return undefined;
        }),
        new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), remaining); }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };
}

const peerId = (peer: Message['sender']) => peer.type === 'chat'
  ? getMarkedPeerId(peer.raw.id, peer.raw._ === 'chat' || peer.raw._ === 'chatForbidden' ? 'chat' : 'channel')
  : peer.id;

function publicHandle(input: string): string | undefined {
  if (HANDLE.test(input)) return input;
  const link = /^(?:https:\/\/)?t\.me\/([A-Za-z][A-Za-z0-9_]{3,31})\/?$/i.exec(input);
  return link?.[1] ? '@' + link[1] : undefined;
}

function hasPublicName(chat: Chat): boolean {
  const raw = chat.raw;
  if (raw._ !== 'channel') return false;
  return Boolean(raw.username && HANDLE.test('@' + raw.username) ||
    raw.usernames?.some(item => item.active && !item.expired && HANDLE.test('@' + item.username)));
}

const unavailable = (reason: string): Target => ({ kind: 'unavailable', reason });

async function resolveProfile(tg: Client, message: Message, command: Command, argument: string, run: ProfileCall): Promise<Target> {
  if (argument) {
    const handle = publicHandle(argument);
    if (handle) {
      // Re-resolve usernames instead of trusting stale aliases or somebody else's invite.
      const peer = await run(() => tg.resolvePeer(handle, true));
      if (peer?._ === 'inputPeerChannel') {
        const chat = await run(() => tg.getChat(peer));
        if (chat?.raw.id === peer.channelId && (hasPublicName(chat) || peerId(message.chat) === peerId(chat))) {
          return { kind: 'chat', chat };
        }
        return unavailable('Telegram did not return a public group or channel for that username.');
      }
      if (peer?._ === 'inputPeerUser' && command !== 'chatinfo') {
        const user = await run(() => tg.getUser(peer));
        if (user?.id === peer.userId && !user.isDeleted) return { kind: 'user', user };
      }
      return unavailable(command === 'chatinfo'
        ? 'Telegram did not return a public group or channel for that username.'
        : 'Telegram did not return that user, group or channel. Check the username.');
    }
    const id = Number(argument);
    if (command !== 'chatinfo' && ID.test(argument) && Number.isSafeInteger(id)) {
      const user = await run(() => tg.getUser(id));
      return user?.id === id && !user.isDeleted ? { kind: 'user', user } :
        unavailable('Telegram did not return that user. Try their username or reply to a message.');
    }
    if (/^-[1-9]\d{0,15}$/.test(argument) && message.chat.type === 'chat' && peerId(message.chat) === id) {
      return { kind: 'chat', chat: message.chat };
    }
    return unavailable(command === 'chatinfo'
      ? 'Use /chatinfo in a group, or send /chatinfo @public_username.'
      : 'Use one @username, a public t.me link, a known user ID, or reply to a message in this chat.');
  }

  if (command === 'chatinfo') {
    return message.chat.type === 'chat' ? { kind: 'chat', chat: message.chat } :
      unavailable('Use /chatinfo in a group, or send /chatinfo @public_username.');
  }

  let peer = message.sender;
  const reply = explicitReply(message);
  if (reply) {
    if (reply.origin !== 'same_chat' || !reply.id || reply.isScheduled) {
      return unavailable('Reply to a message from this chat, or provide a public username.');
    }
    const original = await run(() => tg.getReplyTo(message));
    if (!original || original.id !== reply.id || original.isService || peerId(original.chat) !== peerId(message.chat)) {
      return unavailable('The replied message could not be verified in this chat.');
    }
    peer = original.sender;
  }
  if (peer.type === 'chat') {
    if (message.chat.type === 'chat' && peerId(peer) === peerId(message.chat)) return { kind: 'chat', chat: message.chat };
    return hasPublicName(peer) ? { kind: 'chat', chat: peer } :
      unavailable('This message was sent as a private chat or channel. Its profile cannot be shown here.');
  }
  return peer.isDeleted ? unavailable('Telegram marks this account as deleted.') : { kind: 'user', user: peer };
}

const excerpt = (text: string | null | undefined, max: number) => {
  const cleaned = text?.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim().replace(/\s+/g, ' ');
  if (!cleaned) return undefined;
  const chars = Array.from(cleaned);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : cleaned;
};

function presence(user: User) {
  if (user.isBot) return 'Not applicable to bots';
  // mtcute normalizes an absent raw status to long_time_ago; do not guess.
  if (!user.raw.status || user.raw.status._ === 'userStatusEmpty') return NOT_AVAILABLE;
  switch (user.status) {
    case 'online': return 'Online';
    case 'offline': {
      const date = user.lastOnline;
      return date && Number.isFinite(date.getTime()) ? formatIst(date, 'minute') : NOT_AVAILABLE;
    }
    case 'recently': return 'Seen recently';
    case 'within_week': return 'Seen within a week';
    case 'within_month': return 'Seen within a month';
    default: return NOT_AVAILABLE;
  }
}

const flag = (user: User, value: boolean) => value ? 'Yes' : user.isMin ? NOT_AVAILABLE : 'No';

export function userProfileView(user: User, chatId: number, full?: FullUser, member?: ChatMember | null): View {
  const verifiedFull = full?.id === user.id && !full.isDeleted ? full : undefined;
  const visible = verifiedFull ?? user;
  const activeHandles = (visible.raw.usernames ?? [])
    .filter(item => item.active && !item.expired && HANDLE.test('@' + item.username))
    .map(item => item.username);
  const handle = visible.raw.username && HANDLE.test('@' + visible.raw.username)
    ? visible.raw.username : activeHandles[0];
  const aliases = activeHandles.filter(item => item.toLowerCase() !== handle?.toLowerCase()).slice(0, 5);
  const bio = verifiedFull ? excerpt(verifiedFull.bio, 420) : undefined;
  const photo = visible.raw.photo;
  const dc = photo?._ === 'userProfilePhoto' && !photo.personal && Number.isSafeInteger(photo.dcId) && photo.dcId > 0
    ? String(photo.dcId) : NOT_AVAILABLE;
  const picture = verifiedFull?.publicPhoto ?? (
    verifiedFull && !verifiedFull.isContact && !verifiedFull.isMutualContact &&
    photo?._ === 'userProfilePhoto' && !photo.personal ? verifiedFull.fullPhoto : undefined);
  const native = picture?.inputPhoto;
  return {
    ...(native?._ === 'inputPhoto' ? { nativePhoto: native } : {}),
    title: 'Telegram profile', titleLevel: 3, quote: 'Profile details visible to this bot', iconEmoji: '⚡',
    rows: [
      ['User ID', String(visible.id)],
      ['Profile link', { type: 'mention', userId: visible.id, label: 'Open profile' }],
      ['Mention', profileMention({ id: visible.id, displayName: visible.displayName })],
      ['First name', excerpt(visible.firstName, 96) ?? NOT_AVAILABLE],
      ['Last name', excerpt(visible.lastName, 96) ?? 'Not set'],
      ['Username', handle ? telegramUsername(handle) : 'Not set'],
      ...(aliases.length ? [['Other usernames', telegramUsernames(aliases)] as const] : []),
      ['Bio', bio ?? (verifiedFull ? 'Not set or not visible' : NOT_AVAILABLE)],
      ['Chat ID', String(chatId)],
    ],
    detailSections: [
      { title: 'Telegram account', iconEmoji: '🛡', titleStyle: 'quote', rows: [
        ['Premium', flag(visible, visible.isPremium)], ['Verified', flag(visible, visible.isVerified)],
        ['Telegram Support', flag(visible, visible.isSupport)],
        ['Support type', visible.isSupport ? 'Telegram Support' : visible.isMin ? NOT_AVAILABLE : 'Not applicable'],
        ['Bot', flag(visible, visible.isBot)], ['Restricted', flag(visible, visible.isRestricted)],
        ['Fake', flag(visible, visible.isFake)], ['Scam', flag(visible, visible.isScam)],
        ['Last seen', presence(visible)], ['Profile photo DC', dc],
      ] },
      ...userProfileExtras(visible, verifiedFull, member),
      { title: 'Group moderation', iconEmoji: '📋', titleStyle: 'quote', rows: [
        ['Global ban', 'Not tracked'], ['Global ban reason', 'Not tracked'],
      ] },
    ],
    noteLines: userProfileBadgeLines(visible, verifiedFull),
    linkRows: userProfilePublicLinks(visible, verifiedFull),
  };
}

export async function profileCommand(tg: Client, message: Message, cmd: Command, arg: string,
  timeoutMs = PROFILE_BUDGET_MS): Promise<View> {
  const run = deadline(timeoutMs);
  const picked = await resolveProfile(tg, message, cmd, arg.trim(), run);
  if (picked.kind === 'unavailable') {
    return { title: cmd === 'id' ? 'IDs' : 'Telegram profile', iconEmoji: '🔍', featured: picked.reason };
  }
  if (picked.kind === 'chat') {
    const { chat } = picked;
    if (cmd === 'id') return { title: 'IDs', iconEmoji: '🆔', rows: [
      ['Name', chat.displayName], ['Peer ID', String(peerId(chat))], ['Chat ID', String(peerId(message.chat))],
    ] };
    const sameChat = message.chat.type === 'chat' && peerId(message.chat) === peerId(chat);
    const candidate = await run(() => tg.getFullChat(chat));
    if (candidate && peerId(candidate) === peerId(chat) && !sameChat && !hasPublicName(candidate)) {
      return { title: 'Chat profile', iconEmoji: '🔍', featured: 'This chat is no longer available as a public profile.' };
    }
    const full = candidate && peerId(candidate) === peerId(chat) ? candidate : undefined;
    const view = chatProfileView(chat, full, { sameChat });
    const native = full?.fullPhoto?.inputPhoto;
    return native?._ === 'inputPhoto' ? { ...view, nativePhoto: native } : view;
  }
  const user = picked.user;
  if (cmd === 'id') return { title: 'IDs', iconEmoji: '🆔', rows: [
    ['Name', profileMention(user)], ['Peer ID', String(user.id)], ['Chat ID', String(peerId(message.chat))],
  ] };
  const chat = message.chat;
  const [full, member] = await Promise.all([
    run(() => tg.getFullUser(user)),
    chat.type === 'chat' && chatMode(chat) === 'group'
      ? run(() => tg.getChatMember({ chatId: chat.inputPeer, userId: user })) : undefined,
  ]);
  return userProfileView(user, peerId(chat), full, member);
}
