// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { formatIst } from '../../../ui/clock.js';
import type { ChatMember, FullUser, User } from '@mtcute/node';
import { escapeHtml, telegramUsername } from '../ui/cards.js';
import type { View } from '../ui/cards.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-profile');

type Rows = Array<NonNullable<View['rows']>[number]>;
const HANDLE = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;
const trim = (value?: string | null, cap = 120) => value?.replace(/\s+/gu, ' ').trim().slice(0, cap) || undefined;
const count = (value?: number | null) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  ? value.toLocaleString('en-US') : undefined;
const matching = (user: User, full?: FullUser) => full?.id === user.id && !full.isDeleted ? full : undefined;
const emojiId = (value?: { toString(): string } | null) => {
  const id = value?.toString();
  return id && /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n ? id : undefined;
};

function statusEmoji(user: User) {
  const status = user.emojiStatus;
  const expiry = status?.expireDate;
  return status && (!expiry || expiry.getTime() > Date.now()) && emojiId(status.emoji) ? status : undefined;
}

function linkedChannel(full?: FullUser) {
  try {
    const channel = full?.personalChannel?.raw;
    if (channel?._ !== 'channel' || !channel.broadcast) return;
    const handle = [channel.username, ...(channel.usernames ?? []).filter(x => x.active && !x.expired).map(x => x.username)]
      .find((name): name is string => !!name && HANDLE.test(name));
    if (handle) return { handle, title: trim(channel.title) };
  } catch (error) {
    // Telegram may provide the channel ID without an accessible peer object.
    log.debug('Personal channel resolution failed', error);
  }
}

function membership(user: User, member?: ChatMember | null): Rows {
  const raw = member?.raw;
  if (!member || !raw || ('userId' in raw ? raw.userId : raw.peer._ === 'peerUser' ? raw.peer.userId : null) !== user.id) return [];
  if ((raw._ === 'channelParticipantAdmin' || raw._ === 'channelParticipantCreator') &&
    (!raw.adminRights || raw.adminRights.anonymous)) return [];
  const roles = { member: 'Member', creator: 'Owner', admin: 'Administrator', restricted: 'Restricted member' } as const;
  const status = member.status;
  if (status === 'left' || status === 'banned' || (status === 'restricted' && !member.isMember)) return [];
  const rows: Rows = [['Role', roles[status]]];
  const tag = 'rank' in raw && status !== 'restricted' ? trim(raw.rank) : undefined;
  if (tag) rows.push(['Member tag', tag]);
  if (status !== 'restricted' && 'date' in raw && Number.isSafeInteger(raw.date) && raw.date > 0 &&
    raw.date * 1000 <= Date.now()) {
    const joined = new Date(raw.date * 1000);
    if (Number.isFinite(joined.getTime())) rows.push(['Joined', formatIst(joined, 'date')]);
  }
  return rows;
}

/** Extra rows derived only from the visible profile response and a verified same-chat participant. */
export function userProfileExtras(user: User, full?: FullUser, member?: ChatMember | null): NonNullable<View['detailSections']> {
  if (user.isDeleted) return [];
  full = matching(user, full);
  user = full ?? user;
  const extra: Rows = [];
  const status = statusEmoji(user);
  if (status) extra.push(['Emoji status', trim(status.collectible?.title) ?? 'Custom emoji']);
  const verification = full?.botVerification;
  if (emojiId(verification?.emojiId ?? user.customVerificationEmojiId)) {
    extra.push(['Third-party verification', trim(verification?.description.text, 160) ?? 'Badge present']);
  }
  const linked = linkedChannel(full);
  if (linked) extra.push(['Linked channel', telegramUsername(linked.handle, linked.title)]);
  const style = user.profileColors?.raw;
  if (style?.color !== undefined) extra.push(['Profile color', 'Custom']);
  if (emojiId(style?.backgroundEmojiId)) extra.push(['Profile background', 'Custom emoji']);
  const gifts = count(full?.full.stargiftsCount);
  if (gifts !== undefined) extra.push(['Displayed gifts', gifts]);
  const stories = full?.full.stories?.stories.filter(story => story._ === 'storyItem' && story.public && story.pinned).length;
  if (stories) extra.push(['Public pinned stories shown', count(stories)!]);
  // savedMusic has no audience marker; visibility to the bot does not establish public visibility.

  const bot: Rows = [];
  if (user.isBot) {
    const active = count(user.botActiveUsers);
    if (active !== undefined) bot.push(['Monthly active users', active]);
    if (!user.isMin || user.isBotWithoutChats) bot.push(['Can join groups', user.isBotWithoutChats ? 'No' : 'Yes']);
    if (!user.isMin || user.isBotWithHistory) bot.push(['Receives all group messages', user.isBotWithHistory ? 'Yes' : 'No']);
    const features = [
      user.hasMainApp && 'Mini App', user.isBusinessBot && 'Business integration',
      user.isBotWithAttachmentMenu && 'Attachment menu', user.isBotWithForumView && 'Forum view',
      user.isBotWithForumSidebar && 'Forum sidebar', user.isBotWithGuestChat && 'Guest chat',
    ].filter(Boolean);
    if (features.length) bot.push(['Capabilities', features.join(' · ')]);
  }
  const current = membership(user, member);
  return [
    ...(extra.length ? [{ title: 'Profile extras', iconEmoji: '✨', titleStyle: 'quote' as const, rows: extra }] : []),
    ...(bot.length ? [{ title: 'Bot details', iconEmoji: '🤖', titleStyle: 'quote' as const, rows: bot }] : []),
    ...(current.length ? [{ title: 'In this chat', iconEmoji: '👥', titleStyle: 'quote' as const, rows: current }] : []),
  ];
}

export function userProfilePublicLinks(user: User, full?: FullUser): NonNullable<View['linkRows']> {
  if (user.isDeleted) return [];
  const channel = linkedChannel(matching(user, full));
  return channel ? [['Open linked channel · @' + channel.handle, 'https://t.me/' + channel.handle]] : [];
}

/** The only raw markup is assembled here from verified Telegram custom-emoji IDs. */
export function userProfileBadgeLines(user: User, full?: FullUser): NonNullable<View['noteLines']> {
  if (user.isDeleted) return [];
  full = matching(user, full);
  user = full ?? user;
  const status = statusEmoji(user);
  const statusId = emojiId(status?.emoji);
  const verificationId = emojiId(full?.botVerification?.emojiId ?? user.customVerificationEmojiId);
  return [
    ...(statusId ? ['<tg-emoji emoji-id="' + statusId + '">✨</tg-emoji> ' + escapeHtml(trim(status?.collectible?.title) ?? 'Emoji status')] : []),
    ...(verificationId ? ['<tg-emoji emoji-id="' + verificationId + '">🛡</tg-emoji> Third-party verification'] : []),
  ];
}
