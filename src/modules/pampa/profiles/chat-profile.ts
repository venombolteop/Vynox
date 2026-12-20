// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { getMarkedPeerId, type Chat, type FullChat } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { telegramUsername, telegramUsernames } from '../ui/cards.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-profile');

type Options = { sameChat?: boolean; includeModerationCounts?: boolean };
type Rows = Array<NonNullable<View['rows']>[number]>;
const kind = (chat: Chat) => ({
  group: 'Basic group', supergroup: 'Supergroup', channel: 'Broadcast channel',
  gigagroup: 'Gigagroup', monoforum: 'Channel discussion', community: 'Community',
}[chat.chatType] ?? 'Chat');
const handlePattern = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const clean = (value: string | undefined, max: number) => {
  const text = value?.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim() ?? '';
  const chars = Array.from(text);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : text;
};
const count = (value: number | null | undefined): string | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value.toLocaleString('en-US') : undefined;
const onOff = (value: boolean) => value ? 'On' : 'Off';

function publicHandles(chat: Chat): string[] {
  if (chat.raw._ !== 'channel') return [];
  const handles = [chat.raw.username, ...(chat.raw.usernames ?? [])
    .filter(entry => entry.active && !entry.expired).map(entry => entry.username)];
  const filtered = handles.filter((entry): entry is string => !!entry && handlePattern.test(entry));
  return filtered.filter((handle, i) => filtered.findIndex(h => h.toLowerCase() === handle.toLowerCase()) === i).slice(0, 5);
}

function duration(seconds: number) {
  if (seconds % 86_400 === 0) return `${seconds / 86_400} d`;
  if (seconds % 3_600 === 0) return `${seconds / 3_600} h`;
  if (seconds % 60 === 0) return `${seconds / 60} min`;
  return `${seconds} s`;
}

function reactions(value: FullChat['availableReactions']) {
  if (!value) return undefined;
  if (value._ === 'chatReactionsNone') return 'Off';
  if (value._ === 'chatReactionsAll') return value.allowCustom ? 'All, including custom' : 'Standard reactions';
  if (value._ === 'chatReactionsSome') return `${value.reactions.length} allowed`;
}

export function chatProfileView(chat: Chat, full?: FullChat | null, options: Options = {}): View {
  const same = options.sameChat === true;
  // A private chat profile is available in the chat itself, not via its cached ID
  // in another chat. The caller also verifies the source before requesting details.
  const handles = publicHandles(chat);
  if (!same && !handles.length) return { title: 'Chat profile', iconEmoji: '🔍',
    quote: 'Private or unavailable chat', featured: 'Open that chat and send /chatinfo there.' };
  if (chat.raw._ === 'chatForbidden' || chat.raw._ === 'channelForbidden' || chat.raw._ === 'communityForbidden') {
    return { title: 'Chat profile', iconEmoji: '🔍', featured: 'Telegram did not return an accessible chat.' };
  }
  const detail = full && full.raw._ === chat.raw._ && full.raw.id === chat.raw.id ? full : undefined;
  const complete = detail?.full;
  const channel = complete?._ === 'channelFull' ? complete : undefined;
  const audience: Rows = [];
  const settings: Rows = [];
  const moderation: Rows = [];
  const add = (rows: Rows, label: string, value: string | undefined) => { if (value !== undefined) rows.push([label, value]); };
  const basicParticipants = complete?._ === 'chatFull' && complete.participants._ === 'chatParticipants'
    ? complete.participants.participants : undefined;
  add(audience, chat.chatType === 'channel' ? 'Subscribers' : 'Members',
    count(channel?.participantsCount ?? chat.membersCount ?? basicParticipants?.length));
  // These counts may be permission-gated by Telegram. Presence of a field in
  // the bot's response is not permission to relay it in another chat.
  if (same) {
    if (chat.isGroup) {
      add(audience, 'Online', count(channel?.onlineCount));
      add(audience, 'Admins', count(channel?.adminsCount ?? basicParticipants?.filter(member =>
        member._ === 'chatParticipantAdmin' || member._ === 'chatParticipantCreator').length));
    }
  }

  if (chat.raw._ === 'channel' && !chat.isMin) {
    if (chat.isVerified) settings.push(['Verified', 'Yes']);
    if (chat.isScam) settings.push(['Scam warning', 'Flagged by Telegram']);
    if (chat.isFake) settings.push(['Fake warning', 'Flagged by Telegram']);
    if (chat.isRestricted) settings.push(['Telegram restrictions', 'Present']);
    if (same) {
      if (chat.isGroup) settings.push(['Forum topics', onOff(chat.isForum)],
        ['Join approval', onOff(chat.hasJoinRequests)], ['Join to send', onOff(chat.hasJoinToSend)]);
      else if (chat.chatType === 'channel') settings.push(['Post signatures', onOff(chat.hasSignatures)]);
    }
  }
  if (same) {
    if (!chat.isMin) settings.push(['Content protection', onOff(chat.hasContentProtection)]);
    if (chat.isGroup && channel) {
      const seconds = channel.slowmodeSeconds;
      if (typeof seconds === 'number' && seconds > 0) settings.push(['Slow mode', duration(seconds)]);
      else if (chat.raw._ === 'channel' && !chat.isMin && !chat.raw.slowmodeEnabled) settings.push(['Slow mode', 'Off']);
    }
    const ttl = (complete?._ === 'chatFull' || complete?._ === 'channelFull') ? complete.ttlPeriod : undefined;
    if (typeof ttl === 'number' && ttl > 0) settings.push(['Auto-delete', duration(ttl)]);
    add(settings, 'Reactions', reactions(detail?.availableReactions ?? null));
    if (options.includeModerationCounts) {
      if (channel?.antispam) moderation.push(['Telegram anti-spam', 'On']);
      add(moderation, 'Restricted', count(channel?.bannedCount));
      add(moderation, 'Removed', count(channel?.kickedCount));
      if (complete?._ === 'chatFull' || complete?._ === 'channelFull') {
        add(moderation, 'Pending join requests', count(complete.requestsPending));
      }
    }
  }

  const buttons: NonNullable<View['buttons']>[number][number][] = [];
  if (handles[0]) buttons.push({ label: 'Open chat', url: 'https://t.me/' + handles[0], iconEmoji: '🔗', style: 'primary' });
  // Building a link requires an actual public handle. Never construct one
  // from an invite hash, an internal message path or a cached raw linked ID.
  const pinned = detail?.pinnedMsgId;
  if (handles[0] && pinned && Number.isSafeInteger(pinned) && pinned > 0 && !detail?.hasHiddenHistory) {
    buttons.push({ label: 'Pinned message', url: `https://t.me/${handles[0]}/${pinned}`, iconEmoji: '📌' });
  }
  let linked: Chat | null | undefined;
  if (detail) {
    try { linked = detail.linkedChat; }
    catch (error) { log.debug('Linked chat resolution failed', error); }
  }
  const linkedHandle = linked && publicHandles(linked)[0];
  if (linkedHandle) buttons.push({ label: 'Linked chat', url: `https://t.me/${linkedHandle}`, iconEmoji: '💬' });
  const rows: Rows = [['Type', kind(chat)], ['Chat ID', String(getMarkedPeerId(chat.raw.id, chat.raw._ === 'chat' ? 'chat' : 'channel'))], ['Visibility', handles.length ? 'Public' : 'Private']];
  if (handles.length) rows.push(['Username', telegramUsername(handles[0]!)]);
  if (handles.length > 1) rows.push(['Other usernames', telegramUsernames(handles.slice(1))]);
  if (linkedHandle) rows.push([chat.chatType === 'channel' ? 'Linked discussion' : 'Linked channel', telegramUsername(linkedHandle)]);
  const about = clean(detail?.bio, 320);
  if (about) rows.push(['Description', about]);
  return {
    title: clean(chat.title, 100) || 'Telegram chat', titleIsData: true, titleLevel: 3,
    iconEmoji: chat.chatType === 'channel' ? '📢' : '👥', quote: 'Telegram chat profile',
    columns: ['DETAIL', 'VALUE'], rows,
    detailSections: [
      ...(audience.length ? [{ title: 'Audience', titleStyle: 'quote' as const, iconEmoji: '👥', rows: audience }] : []),
      ...(settings.length ? [{ title: 'Chat settings', titleStyle: 'quote' as const, iconEmoji: '⚙', rows: settings }] : []),
      ...(moderation.length ? [{ title: 'Moderation', titleStyle: 'quote' as const, iconEmoji: '🛡', rows: moderation }] : []),
    ],
    ...(buttons.length ? { buttons: [buttons] } : {}),
  };
}
