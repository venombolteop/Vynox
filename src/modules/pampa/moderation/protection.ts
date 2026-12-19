// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { randomInt } from 'node:crypto';
import type { Chat, ChatMember, InputPeerLike, Message, TelegramClient, User } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { profileMention, telegramUsername } from '../ui/cards.js';
import type { ModerationUndo } from './moderation-undo.js';
import type { GroupState } from '../community/group-state.js';
import {
  copyableFilterMedia, parseFilterButtons, sourceFilterButtons, validFilterSource,
  type FilterMediaReply,
} from '../community/filter-media.js';
import { parseDuration } from './moderation.js';
import { explicitReply } from '../ui/delivery.js';
import { reportDiagnostic } from '../diagnostics/runtime-logs.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-protection');

export const reportLogKey = 'log.channel.verified';

type Client = Pick<TelegramClient, 'getChatMember' | 'getChat' | 'getUser' | 'getReplyTo' |
  'deleteMessages' | 'restrictChatMember' | 'banChatMember' | 'kickChatMember' | 'getMessages'>;
type Right = 'banUsers' | 'deleteMessages' | 'inviteUsers' | 'changeInfo' | 'pinMessages' | 'postMessages';
type Member = ChatMember | null;

export const protectionCommands = [
  'lock', 'unlock', 'locks', 'locktypes',
  'addblacklist', 'unblacklist', 'blacklist', 'blacklistmode',
  'filter', 'stop', 'stopfilter', 'filters', 'removeallfilters',
  'approve', 'unapprove', 'approved', 'approval', 'unapproveall',
  'afk', 'back', 'unafk', 'fsub', 'forcesubscribe', 'forcesub',
  'setflood', 'setfloodmode', 'flood',
  'logchannel', 'setlog', 'unsetlog',
  'report', 'reports',
] as const;
export type ProtectionCommand = typeof protectionCommands[number];

export const lockNames = [
  'audio', 'voice', 'document', 'video', 'contact', 'photo', 'sticker', 'gif', 'url',
  'forward', 'game', 'location', 'egame', 'videonote', 'inline', 'email', 'phone',
  'forwardchannel', 'forwardbot', 'stickerpremium', 'stickeranimated',
] as const;
export type LockName = typeof lockNames[number];

export type PunishMode = 'off' | 'delete' | 'warn' | 'mute' | 'kick' | 'ban' | 'tban' | 'tmute';
export type Punish = Readonly<{ mode: PunishMode; value?: string }>;
export const punishNames: readonly PunishMode[] = ['off', 'delete', 'warn', 'mute', 'kick', 'ban', 'tban', 'tmute'];

export function isLockName(value: string): value is LockName {
  return (lockNames as readonly string[]).includes(value);
}

export function parsePunish(args: string): Punish | null {
  const [head = '', value = ''] = args.trim().toLowerCase().split(/\s+/, 2);
  if (head === 'off' || head === 'nothing' || head === 'no') return { mode: 'off' };
  if (head === 'del' || head === 'delete') return { mode: 'delete' };
  if (head === 'warn' || head === 'mute' || head === 'kick' || head === 'ban') return { mode: head };
  if (head === 'tban' || head === 'tmute') {
    return parseDuration(value) ? { mode: head, value } : null;
  }
  return null;
}

export function punishLabel(punish: Punish): string {
  if (punish.mode === 'tban' || punish.mode === 'tmute') return `${punish.mode} ${punish.value}`;
  return punish.mode;
}

/** Whole-word trigger matching used by the old blacklist and filter plugins. */
export function matchesTrigger(text: string, trigger: string): boolean {
  if (!trigger) return false;
  const escaped = trigger.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const nonWord = '[^\\p{L}\\p{M}\\p{N}\\p{Pc}]';
  return new RegExp(`(?:^|${nonWord})${escaped}(?:$|${nonWord})`, 'iu').test(text);
}

export function renderFilter(template: string, user: User, chat: Chat, random = randomInt): string {
  const variants = template.includes('%%%') ? template.split('%%%').map(value => value.trim()).filter(Boolean) : [template];
  if (!variants.length) return '';
  const value = variants.length > 1 ? variants[random(0, variants.length)]! : variants[0]!;
  const first = user.firstName;
  const last = user.lastName || first;
  return value.replace(/\{(first|last|fullname|username|mention|chatname|id)\}/g, (_match, key: string) => {
    switch (key) {
      case 'first': return first;
      case 'last': return last;
      case 'fullname': return [user.firstName, user.lastName].filter(Boolean).join(' ');
      case 'username': return user.username ? '@' + user.username : first;
      case 'mention': return first;
      case 'chatname': return chat.title || 'this group';
      default: return String(user.id);
    }
  });
}

export function parseList(input: string): string[] {
  return [...new Set(input.split(/\r?\n/).map(value => value.trim().toLowerCase()).filter(Boolean))]
    .filter(value => value.length <= 64).slice(0, 20);
}

function box(title: string, detail: string, rows?: View['rows'], lines?: string[], icon: View['icon'] = 'signal'): View {
  return { title, quote: 'Group protection', featured: detail, rows, lines, icon, iconEmoji: '🛰' };
}

function admin(member: Member) {
  return member?.status === 'creator' || member?.status === 'admin';
}
function hasRight(member: Member, right: Right) {
  return member?.status === 'creator' || (member?.status === 'admin' && member.permissions?.[right] === true);
}
async function lookup(tg: Client, chat: Chat, user: User | 'me') {
  return tg.getChatMember({ chatId: chat.inputPeer, userId: user }).catch(error => {
    log.debug('Protection membership lookup failed', error);
    return null;
  });
}

/**
 * Per-chat membership cache for the per-message guard. Calling
 * getChatMember on every group message floods the RPC layer; a short TTL
 * is plenty for bypass decisions (admins, approvals). Keyed by the
 * client so separate sessions never share stale state.
 */
const memberCaches = new WeakMap<object, Map<string, { member: Member; at: number }>>();
const MEMBER_TTL_MS = 120_000;
function memberCacheFor(tg: Client): Map<string, { member: Member; at: number }> {
  let cache = memberCaches.get(tg);
  if (!cache) {
    cache = new Map();
    memberCaches.set(tg, cache);
  }
  return cache;
}
async function lookupCached(tg: Client, chatId: InputPeerLike, user: User | 'me',
  key: string, ttl = MEMBER_TTL_MS): Promise<Member> {
  const cache = memberCacheFor(tg);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.member;
  const member = await tg.getChatMember({ chatId, userId: user }).catch(error => {
    log.debug('Cached membership lookup failed', error);
    return null;
  });
  cache.set(key, { member, at: Date.now() });
  if (cache.size > 1024) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return member;
}
function actorOf(message: Message) {
  return message.sender.type === 'user' && !message.sender.isBot && !message.sender.isDeleted
    ? message.sender as User : null;
}
async function repliedUser(tg: Client, chat: Chat, message: Message) {
  const reply = explicitReply(message);
  if (reply?.origin !== 'same_chat' || !reply.id || reply.isScheduled) return null;
  const original = await tg.getReplyTo(message).catch(error => {
    log.debug('Protection reply lookup failed', error);
    return null;
  });
  return original?.chat.id === chat.id && original.id === reply.id && !original.isService &&
    original.sender.type === 'user' && !original.sender.isBot && !original.sender.isDeleted
    ? original.sender as User : null;
}
async function targetUser(tg: Client, chat: Chat, message: Message, args: string) {
  const replied = await repliedUser(tg, chat, message);
  if (replied) return { user: replied, rest: args };
  const head = args.split(/\s+/, 1)[0] ?? '';
  if (!/^(?:@[A-Za-z0-9_]{4,32}|[1-9]\d{0,15})$/.test(head)) return null;
  const id = Number(head);
  const user = await tg.getUser(head.startsWith('@') ? head : Number.isSafeInteger(id) ? id : 'invalid:')
    .catch(error => {
      log.debug('Protection user lookup failed', error);
      return null;
    });
  return user && !user.isBot && !user.isDeleted
    ? { user, rest: args.slice(head.length).trim() } : null;
}

export const muteRestrictions = {
  sendMessages: true, sendPlain: true, sendPhotos: true, sendVideos: true,
  sendRoundvideos: true, sendAudios: true, sendVoices: true, sendDocs: true,
  sendStickers: true, sendGifs: true, sendGames: true, sendInline: true,
  sendPolls: true, embedLinks: true,
} as const;

export const mediaRestrictions = {
  sendPhotos: true, sendVideos: true, sendRoundvideos: true, sendAudios: true,
  sendVoices: true, sendDocs: true, sendStickers: true, sendGifs: true,
} as const;

async function punish(tg: Client, chat: Chat, user: User, value: Punish): Promise<string | null> {
  const participant = { chatId: chat.inputPeer, participantId: user };
  const until = value.value ? parseDuration(value.value) ?? undefined : undefined;
  if (value.mode === 'delete' || value.mode === 'off') return null;
  if (value.mode === 'warn') return 'warned';
  if (value.mode === 'kick') {
    await tg.kickChatMember({ chatId: chat.inputPeer, userId: user });
    return 'kicked';
  }
  if (value.mode === 'ban' || value.mode === 'tban') {
    await tg.banChatMember({ ...participant, untilDate: until });
    return until ? `banned for ${value.value}` : 'banned';
  }
  if (value.mode === 'mute' || value.mode === 'tmute') {
    await tg.restrictChatMember({
      chatId: chat.inputPeer, userId: user, until, restrictions: muteRestrictions,
    });
    return until ? `muted for ${value.value}` : 'muted';
  }
  return null;
}

/** In-memory consecutive-message counters, bounded per chat. */
export class FloodBucket {
  private readonly state = new Map<string, { user: number; count: number }>();
  hit(chat: number, user: number, limit: number) {
    if (limit === 0) return false;
    const key = String(chat);
    const current = this.state.get(key);
    if (!current || current.user !== user) {
      this.state.delete(key);
      this.state.set(key, { user, count: 1 });
      this.limitEntries();
      return false;
    }
    current.count += 1;
    if (current.count > limit) {
      this.state.delete(key);
      return true;
    }
    return false;
  }
  reset(chat: number) { this.state.delete(String(chat)); }
  limitEntries(max = 256) {
    while (this.state.size > max) this.state.delete(this.state.keys().next().value!);
  }
}

export type GuardContext = Readonly<{
  tg: Client; state: GroupState; chat: Chat; message: Message;
  flood: FloodBucket; moderationUndo?: ModerationUndo;
}>;

export type ProtectionPublisher = (peer: InputPeerLike, view: View, threadId?: number) => Promise<unknown>;
type SubscriptionContext = Omit<GuardContext, 'flood'> & { publish: ProtectionPublisher };

export type GuardResult = Readonly<{
  afkReturn?: View;
  /** A protection rule consumed this message; do not count it as a vote. */
  blocked?: true;
  view?: View; delete?: boolean;
  /** Existing Telegram media, sent without download or reupload. */
  filterMedia?: FilterMediaReply;
  /** Optional text that cannot be a caption on the native media type. */
  afterFilterMedia?: View;
  /** Send a nudge only after the corresponding group message was deleted. */
  afterDelete?: () => Promise<void>;
}>;

const groupKinds = /^(group|supergroup|gigagroup|community)$/;
/** Resolve a channel reference that may be a username or a marked channel id. */
function chatRef(channel: string): string | number {
  return /^-?\d+$/.test(channel) ? Number(channel) : channel;
}

/** Does this message match a lock category (used by tests and the guard)? */
export function lockedKind(message: Message, lock: LockName): boolean {
  const media = message.media;
  const entities = message.entities;
  switch (lock) {
    case 'photo': return media?.type === 'photo';
    case 'audio': return media?.type === 'audio';
    case 'voice': return media?.type === 'voice';
    case 'document': return media?.type === 'document';
    case 'video': return media?.type === 'video' && !media.isAnimation && !media.isRound;
    case 'videonote': return media?.type === 'video' && media.isRound;
    case 'gif': return media?.type === 'video' && media.isAnimation;
    case 'contact': return media?.type === 'contact';
    case 'location': return media?.type === 'location';
    case 'game': return media?.type === 'game';
    case 'egame': return media?.type === 'dice';
    case 'sticker': return media?.type === 'sticker';
    case 'stickerpremium': return media?.type === 'sticker' && media.isPremiumSticker;
    case 'stickeranimated': return media?.type === 'sticker' && media.sourceType === 'animated';
    case 'url': return entities.some(entity => entity.kind === 'url' || entity.kind === 'text_link');
    case 'email': return entities.some(entity => entity.kind === 'email');
    case 'phone': return entities.some(entity => entity.kind === 'phone_number');
    case 'inline': return message.viaBot !== null;
    case 'forward': return message.forward !== null;
    case 'forwardchannel': return message.forward?.sender.type === 'chat';
    case 'forwardbot': return message.forward?.sender.type === 'user' && message.forward.sender.isBot;
    default: return false;
  }
}

type SubState = 'joined' | 'absent' | 'unknown';
type SubCheck = { value: Promise<SubState>; expiresAt: number };
type SubCache = { checks: Map<string, SubCheck>; notices: Map<string, number> };
const subCaches = new WeakMap<Client, SubCache>();

function subCacheFor(tg: Client): SubCache {
  const existing = subCaches.get(tg);
  if (existing) return existing;
  const cache: SubCache = { checks: new Map(), notices: new Map() };
  subCaches.set(tg, cache);
  return cache;
}

function bound<K, V>(map: Map<K, V>, key: K, value: V, max: number) {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value!);
}

function clearSubCache(tg: Client, chatId: number) {
  const cache = subCaches.get(tg);
  if (!cache) return;
  const prefix = `${chatId}:`;
  for (const key of cache.checks.keys()) if (key.startsWith(prefix)) cache.checks.delete(key);
  for (const key of cache.notices.keys()) if (key.startsWith(prefix)) cache.notices.delete(key);
}

function channelMembership(tg: Client, channel: string, user: User, cache: SubCache, key: string) {
  const hit = cache.checks.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  // mtcute maps channels.getParticipant USER_NOT_PARTICIPANT to null.
  // Other RPC failures are inconclusive, not proof that a user hasn't joined.
  const check: SubCheck = {
    expiresAt: Date.now() + 10_000,
    value: (async (): Promise<SubState> => {
      try {
        const member = await tg.getChatMember({ chatId: chatRef(channel), userId: user });
        if (member === null || member.status === 'left' || member.status === 'banned') return 'absent';
        if (member.status === 'restricted') {
          return member.isMember === true ? 'joined' : member.isMember === false ? 'absent' : 'unknown';
        }
        return member.status === 'member' || admin(member) ? 'joined' : 'unknown';
      } catch (error) {
        log.debug('Force-subscribe membership check failed', error);
        return 'unknown';
      }
    })(),
  };
  bound(cache.checks, key, check, 1024);
  void check.value.then(value => {
    // Misses age out quickly so the member can speak shortly after joining.
    check.expiresAt = Date.now() + (value === 'joined' ? 60_000 : value === 'absent' ? 2_000 : 5_000);
  });
  return check.value;
}

async function enforceFsub(ctx: SubscriptionContext, user: User): Promise<GuardResult | null> {
  const channel = ctx.state.setting(ctx.chat.id, 'fsub.channel');
  if (!channel) return null;
  const key = `${ctx.chat.id}:${channel.toLowerCase()}:${user.id}`;
  const cache = subCacheFor(ctx.tg);
  if (await channelMembership(ctx.tg, channel, user, cache, key) !== 'absent') return null;
  if (ctx.state.setting(ctx.chat.id, 'fsub.channel') !== channel) return null;
  return {
    delete: true,
    afterDelete: async () => {
      if (ctx.state.setting(ctx.chat.id, 'fsub.channel') !== channel) return;
      if ((cache.notices.get(key) ?? 0) > Date.now()) return;
      bound(cache.notices, key, Date.now() + 60_000, 512);
      const threadId = ctx.chat.isForum ? ctx.message.replyToMessage?.threadId ?? undefined : undefined;
      const view: View = {
        title: 'Join to chat', quote: 'Group membership requirement', icon: 'signal', iconEmoji: '📡',
        featured: 'Join the required channel, then send your message again.',
        rows: [['Member', profileMention(user)], ['Channel', telegramUsername(channel)]],
        buttons: [[{ label: 'Join channel', iconEmoji: '📢', icon: 'signal', style: 'success', url: `https://t.me/${channel}` }]],
      };
      await ctx.publish(ctx.chat.inputPeer, view, threadId && threadId !== 1 ? threadId : undefined)
        .catch(error => log.debug('Force-subscribe notice delivery failed', error));
    },
  };
}

/** Standalone subscription gate: runs before command dispatch, without flood/filter/AFK effects. */
export async function guardSubscription(ctx: SubscriptionContext): Promise<GuardResult> {
  const { chat, message, state } = ctx;
  if (message.isOutgoing || message.isService || chat.type !== 'chat' || !groupKinds.test(chat.chatType) ||
      !state.setting(chat.id, 'fsub.channel')) return {};
  const user = actorOf(message);
  if (!user || state.isApproved(chat.id, user.id)) return {};
  const member = await lookupCached(ctx.tg, chat.inputPeer, user, `${chat.id}:${user.id}`);
  // If we cannot verify group membership, do not apply fsub to a possible admin.
  if (!member || admin(member)) return {};
  return (await enforceFsub(ctx, user)) ?? {};
}

export function formatAfkDuration(since: number, now = Date.now()): string {
  let remaining = Math.max(0, Math.floor((now - since) / 1_000));
  if (!Number.isFinite(remaining)) return '0s';
  const parts: string[] = [];
  for (const [seconds, unit] of [[86_400, 'd'], [3_600, 'h'], [60, 'm']] as const) {
    const whole = Math.floor(remaining / seconds);
    if (whole) parts.push(String(whole) + unit);
    remaining %= seconds;
  }
  return [...parts, String(remaining) + 's'].join(' ');
}

function backCard(user: User, since: number, now = Date.now()): View {
  return {
    title: 'Welcome back', quote: 'AFK cleared in this group', icon: 'guide', iconEmoji: '👋',
    rows: [['Member', profileMention(user)], ['Time away', formatAfkDuration(since, now)], ['Status', 'AFK off']],
  };
}

/** Applies opt-in group protection. Returns a card only when a human should be told. */
export async function guardMessage(ctx: GuardContext): Promise<GuardResult> {
  const { chat, message, state } = ctx;
  if (message.isOutgoing || message.isService || chat.type !== 'chat' || !groupKinds.test(chat.chatType)) return {};
  const user = actorOf(message);
  if (!user) return {};
  const now = Date.now();
  const returning = state.takeAfk(chat.id, user.id);
  const withReturn = (result: GuardResult): GuardResult => returning
    ? { ...result, afkReturn: backCard(user, returning.since, now) } : result;
  const floodLimit = Number(state.setting(chat.id, 'flood.limit') ?? 0);
  const blacklistMode = parsePunish(state.setting(chat.id, 'blacklist') ?? 'delete') ?? { mode: 'delete' as const };
  const blacklist = blacklistMode.mode !== 'off' && message.text ? state.blacklist(chat.id) : [];
  const locks = state.locks(chat.id);
  // No membership RPC is needed for AFK or keyword responses, only moderation bypasses.
  const canEnforce = (floodLimit > 0 || blacklist.length > 0 || locks.length > 0) &&
    !state.isApproved(chat.id, user.id) &&
    !admin(await lookupCached(ctx.tg, chat.inputPeer, user, `${chat.id}:${user.id}`));
  if (canEnforce && floodLimit > 0 && ctx.flood.hit(chat.id, user.id, floodLimit)) {
    const mode = state.setting(chat.id, 'flood.mode') ?? 'ban';
    const value = state.setting(chat.id, 'flood.value') ?? '';
    const changes = mode !== 'off' && mode !== 'delete' && mode !== 'warn';
    const release = changes ? ctx.moderationUndo?.enter(chat.id, user.id) : undefined;
    if (changes && release === null) return { blocked: true };
    try {
      if (changes) ctx.moderationUndo?.invalidate(chat.id, user.id);
      const applied = await punish(ctx.tg, chat, user, { mode: mode as PunishMode, value }).catch(error => {
        log.warn('Anti-flood punishment failed', error);
        return null;
      });
      return { blocked: true, view: box('Anti-flood', `${user.displayName} exceeded ${floodLimit} consecutive messages${applied ? ` · ${applied}` : ''}.`,
        [['Member', profileMention(user)], ['Action', applied ?? 'Not confirmed']]) };
    } finally { release?.(); }
  }

  const text = message.text;
  if (canEnforce && text) {
    for (const word of blacklist) {
      if (!matchesTrigger(text, word)) continue;
      await ctx.tg.deleteMessages([message]).catch(error => log.warn('Blocked message deletion failed', error));
      const mode = blacklistMode;
      const changes = mode.mode !== 'off' && mode.mode !== 'delete';
      const release = changes ? ctx.moderationUndo?.enter(chat.id, user.id) : undefined;
      if (changes && release === null) return { blocked: true };
      try {
        if (changes) ctx.moderationUndo?.invalidate(chat.id, user.id);
        const applied = await punish(ctx.tg, chat, user, mode).catch(error => {
          log.warn('Blacklist punishment failed', error);
          return null;
        });
        if (mode.mode === 'warn') state.addWarn(chat.id, user.id, `Blacklisted trigger: ${word}`);
        return applied || mode.mode === 'warn'
          ? { blocked: true, view: box('Blacklist hit', `${user.displayName} used a blocked trigger.`,
            [['Trigger', word], ['Action', applied ?? mode.mode]]) }
          : { blocked: true };
      } finally { release?.(); }
    }
  }

  for (const lock of canEnforce ? locks : []) {
    if (!isLockName(lock) || !lockedKind(message, lock)) continue;
    await ctx.tg.deleteMessages([message]).catch(error => log.warn('Locked message deletion failed', error));
    return { blocked: true };
  }

  const filter = await autoFilter(ctx, user);
  if (filter.view || filter.filterMedia) return withReturn(filter);

  if (state.hasAfk(chat.id)) {
    const target = await repliedUser(ctx.tg, chat, message);
    const away = target ? state.afk(chat.id, target.id) : undefined;
    if (target && away) {
      return withReturn({ view: box('AFK status', `${target.displayName} is away.`,
        [['Member', profileMention(target)], ['Away', formatAfkDuration(away.since, now)],
          ['Reason', away.reason || 'No reason supplied']], undefined, 'guide') });
    }
  }
  return withReturn({});
}

function normalizedFilterText(text: string): string {
  return text.trim().slice(0, 1500).replace(/[\uD800-\uDBFF]$/, '');
}

async function autoFilter({ chat, message, state, tg }: GuardContext, user: User): Promise<GuardResult> {
  if (!message.text || message.text.startsWith('/')) return {};
  for (const trigger of state.listFilters(chat.id)) {
    if (!matchesTrigger(message.text, trigger)) continue;
    const filter = state.getFilterRecord(chat.id, trigger);
    if (!filter) continue;
    let media: ReturnType<typeof copyableFilterMedia> = null;
    if (filter.source) {
      if (chat.hasContentProtection) continue;
      const [source] = await tg.getMessages(chat.inputPeer, filter.source.id).catch(error => {
        log.debug('Filter source message lookup failed', error);
        return [];
      });
      if (!validFilterSource(source, chat, filter.source.id)) continue;
      if (filter.source.copiedText && normalizedFilterText(source.text) !== filter.reply) continue;
      if (filter.source.copiedButtons &&
          JSON.stringify(sourceFilterButtons(source)) !== JSON.stringify(filter.buttons)) continue;
      if (filter.source.mediaKey) {
        media = copyableFilterMedia(source);
        if (!media || media.key !== filter.source.mediaKey) continue;
      }
    }
    const rendered = renderFilter(filter.reply, user, chat).trim();
    const buttons = filter.buttons ?? [];
    const textView: View | undefined = rendered || buttons.length ? {
      title: 'SAVED FILTER', quote: '#' + trigger, lines: rendered.split('\n').filter(line => line.trim()),
      icon: 'guide', iconEmoji: '🛰', buttons,
    } : undefined;
    if (media) return {
      view: textView,
      filterMedia: {
        input: media.input,
        caption: media.canCaption ? rendered.slice(0, 1024).replace(/[\uD800-\uDBFF]$/, '') : '',
        buttons,
      },
      afterFilterMedia: !media.canCaption && rendered && textView ? { ...textView, buttons: undefined } : undefined,
    };
    if (textView) return { view: textView };
  }
  return {};
}

function safeChannel(input: string): string | null {
  const value = input.trim().replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
  if (/^[A-Za-z][A-Za-z0-9_]{4,31}$/.test(value)) return value;
  if (/^-?[1-9]\d{5,15}$/.test(value)) return value;
  return null;
}

const loggerId = (value: string | undefined): number | undefined => {
  if (!value || !/^-[1-9]\d{0,15}$/.test(value)) return;
  const id = Number(value);
  if (Number.isSafeInteger(id)) return id;
};

function isLoggerChat(chat: Chat | null): chat is Chat {
  return chat?.type === 'chat' && Number.isSafeInteger(chat.id) && chat.id < 0 &&
    (chat.chatType === 'channel' || groupKinds.test(chat.chatType));
}

function canLog(chat: Chat, member: Member) {
  return chat.chatType === 'channel' ? hasRight(member, 'postMessages') : admin(member);
}

async function findLogger(tg: Client, peer: InputPeerLike, expectedId?: number): Promise<Chat | null> {
  try {
    const chat = await tg.getChat(peer);
    return isLoggerChat(chat) && (expectedId === undefined || chat.id === expectedId) ? chat : null;
  } catch (error) {
    log.debug('Logger chat lookup failed', error);
    return null;
  }
}

async function loggerRole(tg: Client, chat: Chat, userId: User | 'me'): Promise<Member | undefined> {
  try { return await tg.getChatMember({ chatId: chat.inputPeer, userId }); }
  catch (error) {
    log.debug('Logger role lookup failed', error);
    return undefined;
  }
}

/** Only resolve explicit replies inside this group, never quote/forward origins from other chats. */
async function localReply(tg: Client, chat: Chat, message: Message): Promise<Message | null> {
  const reply = explicitReply(message);
  if (reply?.origin !== 'same_chat' || reply.raw?.replyToPeerId || reply.isScheduled ||
      !Number.isSafeInteger(reply.id) || !reply.id || reply.id <= 0 || reply.id === message.id) return null;
  const valid = (target: Message | null | undefined): target is Message =>
    target?.id === reply.id && target.chat.id === chat.id && !target.isService && !target.isScheduled;
  const fromReply = await tg.getReplyTo(message).catch(error => {
    log.debug('Local reply lookup failed', error);
    return null;
  });
  if (fromReply) return valid(fromReply) ? fromReply : null;
  // Older or quoted reply headers can fail the by-reply lookup. Try the exact
  // verified target ID only in the same group; never follow a cross-chat quote.
  const match = await tg.getMessages(chat.inputPeer, [reply.id]).then(messages => messages[0]).catch(error => {
    log.debug('Local reply message lookup failed', error);
    return null;
  });
  return valid(match) ? match : null;
}

function forwardedChat(message: Message | null): Chat | null {
  try {
    const from = message?.forward?.sender;
    return from?.type === 'chat' && isLoggerChat(from) ? from : null;
  } catch (error) {
    log.debug('Forwarded logger resolution failed', error);
    return null;
  }
}

function reportMessageLink(message: Message): View['linkRows'] {
  try {
    const url = message.link;
    if (/^https:\/\/t\.me\/(?:c\/[1-9]\d*|[A-Za-z][A-Za-z0-9_]*)\/[1-9]\d*$/.test(url)) {
      return [['Open reported message', url]];
    }
  } catch (error) {
    log.debug('Reported message link unavailable', error);
  }
}

export async function protectionCommand(tg: Client, state: GroupState, chat: Chat,
  message: Message, command: ProtectionCommand, args: string, publishLog?: ProtectionPublisher): Promise<View> {
  const group = chat.type === 'chat' && groupKinds.test(chat.chatType);
  if (!group) return box('Group only', 'This command belongs in a group chat.');
  const actor = actorOf(message);
  if (!actor) return box('Admin needed', 'Send from your own account, not as a channel or anonymously.');
  const self = command === 'afk' || command === 'back' || command === 'unafk' || command === 'report' ? null : await lookup(tg, chat, actor);
  const isAdmin = admin(self);
  const needAdmin = () => box('Admin needed', 'Only a verified group admin can change this.');
  const needRight = (right: Right) => hasRight(self, right)
    ? null : box('Admin needed', 'You need the matching Telegram admin permission.');

  switch (command) {
    case 'back':
    case 'unafk':
    case 'afk': {
      const value = args.trim();
      if (command !== 'afk' || value.toLowerCase() === 'off') {
        if (command !== 'afk' && value) return box('AFK', `Send /${command} without arguments.`);
        const previous = state.takeAfk(chat.id, actor.id);
        return previous ? backCard(actor, previous.since) :
          box('AFK off', 'You are not marked as away in this group.', [['Member', profileMention(actor)]]);
      }
      const reason = value.slice(0, 100);
      state.setAfk(chat.id, actor.id, reason);
      return box('AFK on', `${actor.displayName} is away${reason ? `: ${reason}` : ''}.`,
        [['Member', profileMention(actor)], ['Reason', reason || 'No reason supplied']], undefined, 'guide');
    }
    case 'lock':
    case 'unlock': {
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      const kind = args.trim().toLowerCase().split(/\s+/, 1)[0] ?? '';
      if (!isLockName(kind)) return box('Lock types', 'Choose a supported lock type.',
        undefined, [lockNames.join(' · ')], 'guide');
      state.setLock(chat.id, kind, command === 'lock');
      return box(command === 'lock' ? 'Locked' : 'Unlocked', `${kind} is now ${command === 'lock' ? 'deleted' : 'allowed'} for non-admins.`,
        [['Lock', kind], ['State', command === 'lock' ? 'On' : 'Off']]);
    }
    case 'locks': {
      const locks = state.locks(chat.id);
      return box('Active locks', locks.length ? `${locks.length} lock(s) enabled.` : 'No message locks are enabled.',
        locks.length ? locks.map(lock => [lock, 'Locked']) : undefined);
    }
    case 'locktypes':
      return box('Lock types', 'Supported message locks.', undefined, [lockNames.join(' · ')], 'guide');
    case 'addblacklist': {
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      const words = parseList(args);
      if (!words.length) return box('Blacklist', 'Send one trigger per line, up to 20.');
      const added = state.addBlacklist(chat.id, words);
      return box('Blacklist updated', `${added} trigger(s) added.`, words.map(word => [word, 'Blocked']));
    }
    case 'unblacklist': {
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      const words = parseList(args);
      if (!words.length) return box('Blacklist', 'Send one trigger per line, up to 20.');
      const removed = state.removeBlacklist(chat.id, words);
      return box('Blacklist updated', `${removed} trigger(s) removed.`);
    }
    case 'blacklist': {
      if (!isAdmin) return needAdmin();
      const words = state.blacklist(chat.id);
      return box('Blacklist', words.length ? `${words.length} trigger(s) active.` : 'No blacklist triggers.',
        words.slice(0, 40).map(word => [word, 'Blocked']));
    }
    case 'blacklistmode': {
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      if (!args) return box('Blacklist mode', 'Current action for blocked triggers.',
        undefined, [`Current: ${state.setting(chat.id, 'blacklist') ?? 'delete'}`, 'Use off/del/warn/mute/kick/ban/tban/tmute.']);
      const value = parsePunish(args);
      if (!value) return box('Blacklist mode', 'Use off/del/warn/mute/kick/ban/tban <time>/tmute <time>.');
      state.setSetting(chat.id, 'blacklist', punishLabel(value));
      return box('Blacklist mode', value.mode === 'off' ? 'Blacklist enforcement is off. Saved triggers are kept.' :
        `Action for matching messages: ${punishLabel(value)}.`);
    }
    case 'filter': {
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      const parts = /^("([^"]+)"|(\S+))(?:\s+([\s\S]*))?$/.exec(args.trim());
      const trigger = (parts?.[2] ?? parts?.[3] ?? '').trim().toLowerCase();
      const explicit = parts?.[4]?.trim() ?? '';
      if (!trigger || trigger.length > 64 || /[\r\n]/.test(trigger)) {
        return box('Filters', 'Save a reply that PampaRobot sends when someone uses a keyword.',
          [['Text', '/filter <keyword> <reply>'], ['Multiple words', '/filter "two words" <reply>'],
            ['From a reply', 'Reply to a message with /filter <keyword>.'],
            ['Media', 'Photo, video, GIF, video note, audio, voice, file, or sticker.'],
            ['Link buttons', 'On a new line: [Label](buttonurl:https://example.org)'],
            ['Same row', '[Label](buttonurl:https://example.org:same)'],
            ['Manage', '/filters to list · /stop <keyword> to remove']]);
      }
      const parsed = parseFilterButtons(explicit);
      if (!parsed) return box('Invalid buttons', 'Put each button on its own line: [Label](buttonurl:https://example.org).');
      const reference = explicitReply(message);
      let source: Message | undefined;
      let media: ReturnType<typeof copyableFilterMedia> = null;
      if (reference) {
        if (reference.origin !== 'same_chat' || reference.isScheduled || !reference.id) {
          return box('Filter not saved', 'Reply to a regular message in this group.');
        }
        const original = await tg.getReplyTo(message).catch(error => {
          log.debug('Filter reply lookup failed', error);
          return null;
        });
        if (!validFilterSource(original, chat, reference.id)) {
          return box('Filter not saved', 'The replied message is protected, temporary or unavailable.');
        }
        source = original;
        media = copyableFilterMedia(original);
        if (!media && (original.richMessage || (original.media && original.media.type !== 'webpage'))) {
          return box('Unsupported filter media', 'Reply to a photo, video, GIF, audio, voice message, document or sticker.');
        }
      }
      const buttons = parsed.buttons.length ? parsed.buttons : source ? sourceFilterButtons(source) : [];
      const value = normalizedFilterText(parsed.text || source?.text || '');
      if (!value && !media && !buttons.length) {
        return box('Filters', 'Provide text, add an HTTPS link button, or reply to a supported message.');
      }
      const payload = {
        buttons: buttons.length ? buttons : undefined,
        source: source ? { id: source.id, mediaKey: media?.key,
          copiedText: !parsed.text && !!value, copiedButtons: !parsed.buttons.length && !!buttons.length } : undefined,
      };
      if (!state.saveFilter(chat.id, trigger, value, payload)) return box('Filters', 'This group already has 150 filters.');
      return box('Filter saved', `#${trigger} will reply in this group.`,
        [['Response', media ? 'Telegram media' : value ? 'Text' : 'Link buttons'],
          ['Link buttons', String(buttons.flat().length)]],
        source ? ['Keep the original message available so the filter can use it.'] : undefined);
    }
    case 'stop':
    case 'stopfilter': {
      if (!args.trim()) return box('Filters', 'Use /stop <keyword> to remove a filter. To stop music, use /end.');
      const denied = needRight('deleteMessages');
      if (denied) return denied;
      const trigger = (args.trim().match(/^"([^"]+)"$/)?.[1] ?? args.trim()).toLowerCase();
      return state.removeFilter(chat.id, trigger)
        ? box('Filter removed', `#${trigger} was removed.`)
        : box('Filters', 'No filter has that keyword.');
    }
    case 'filters': {
      const triggers = state.listFilters(chat.id);
      return box('Filters', triggers.length ? `${triggers.length} filter(s) active.` : 'No filters saved.',
        triggers.slice(0, 40).map(trigger => ['#' + trigger, '/stop ' + trigger]));
    }
    case 'removeallfilters': {
      if (self?.status !== 'creator') return box('Group creator only', 'Only the group creator can remove every filter.');
      const count = state.listFilters(chat.id).length;
      if (args.trim().toLowerCase() !== 'confirm') {
        return box('Clear filters', `Preview: ${count} filter(s) would be removed.`,
          [['Filters', String(count)]], ['Run /removeallfilters confirm to remove them.']);
      }
      const removed = state.clearFilters(chat.id);
      return box('Filters cleared', `${removed} filter(s) removed.`);
    }
    case 'approve':
    case 'unapprove':
    case 'approval': {
      if (!isAdmin) return needAdmin();
      const target = await targetUser(tg, chat, message, args);
      if (!target) return box('Target needed', 'Reply to the member, or provide their @username or ID.');
      const member = await lookup(tg, chat, target.user);
      if (!member || admin(member)) return box('Protected member', 'That account is not an eligible non-admin member.');
      if (command === 'approval') {
        const value = state.isApproved(chat.id, target.user.id);
        return box('Approval status', `${target.user.displayName} is ${value ? '' : 'not '}approved.`,
          [['Member', profileMention(target.user)], ['Approved', value ? 'Yes' : 'No']], undefined, 'guide');
      }
      if (command === 'approve') {
        return state.approve(chat.id, target.user.id)
          ? box('Member approved', `${target.user.displayName} is exempt from automatic moderation.`, [['Member', profileMention(target.user)]])
          : box('Already approved', `${target.user.displayName} is already approved.`);
      }
      return state.disapprove(chat.id, target.user.id)
        ? box('Approval removed', `${target.user.displayName} is subject to automatic moderation again.`)
        : box('Not approved', `${target.user.displayName} was not approved.`);
    }
    case 'approved': {
      if (!isAdmin) return needAdmin();
      const users = state.approvedUsers(chat.id);
      return box('Approved members', users.length ? `${users.length} approved member(s).` : 'No approved members.',
        users.slice(0, 40).map(id => [String(id), 'Approved']));
    }
    case 'unapproveall': {
      if (self?.status !== 'creator') return box('Group creator only', 'Only the group creator can clear all approvals.');
      const users = state.approvedUsers(chat.id);
      if (args.trim().toLowerCase() !== 'confirm') {
        return box('Clear approvals', `Preview: ${users.length} approval(s) would be removed.`,
          [['Approvals', String(users.length)]], ['Run /unapproveall confirm to remove them.']);
      }
      const removed = state.clearApproved(chat.id);
      return box('Approvals cleared', `${removed} approval(s) removed.`);
    }
    case 'fsub':
    case 'forcesubscribe':
    case 'forcesub': {
      if (self?.status !== 'creator') return box('Group creator only', 'Only the group creator can change force-subscribe.');
      const value = args.trim();
      if (!value) {
        const channel = state.setting(chat.id, 'fsub.channel');
        return box('Force-subscribe', channel ? `Members must join @${channel}.` : 'Force-subscribe is off.',
          [['Channel', channel ? telegramUsername(channel) : 'Not set']]);
      }
      if (/^(off|no|disable)$/i.test(value)) {
        state.setSetting(chat.id, 'fsub.channel', null);
        clearSubCache(tg, chat.id);
        return box('Force-subscribe', 'Force-subscribe is disabled. Existing Telegram restrictions were not changed.');
      }
      const channel = safeChannel(value);
      if (!channel) return box('Force-subscribe', 'Use a public channel username such as @mychannel.');
      const resolved = await tg.getChat(chatRef(channel)).catch(error => {
        log.debug('Force-subscribe channel lookup failed', error);
        return null;
      });
      if (!resolved || resolved.type !== 'chat' || resolved.chatType !== 'channel' || !resolved.username) {
        return box('Force-subscribe', 'Telegram did not resolve that public channel.');
      }
      const botMember = await tg.getChatMember({ chatId: resolved.inputPeer, userId: 'me' }).catch(error => {
        log.debug('Force-subscribe bot membership lookup failed', error);
        return null;
      });
      if (!botMember || !admin(botMember)) {
        return box('Channel admin needed', `Add PampaRobot as an admin in @${resolved.username}.`);
      }
      const botGroupMember = await lookup(tg, chat, 'me');
      if (!hasRight(botGroupMember, 'deleteMessages')) {
        return box('Delete messages permission needed', 'Give PampaRobot permission to delete messages in this group.');
      }
      state.setSetting(chat.id, 'fsub.channel', resolved.username);
      clearSubCache(tg, chat.id);
      return box('Force-subscribe', `Members must join @${resolved.username}. Non-members’ messages are removed; nobody is muted.`,
        [['Channel', telegramUsername(resolved.username)]]);
    }
    case 'setflood':
    case 'setfloodmode':
    case 'flood': {
      if (command === 'flood') {
        const limit = Number(state.setting(chat.id, 'flood.limit') ?? 0);
        return box('Anti-flood', limit ? `Action after ${limit} consecutive messages.` : 'Antiflood is off.',
          [['Limit', String(limit)], ['Action', state.setting(chat.id, 'flood.mode') ?? 'ban']]);
      }
      const denied = needRight('banUsers');
      if (denied) return denied;
      if (command === 'setfloodmode') {
        if (!args) return box('Anti-flood mode', `Current: ${state.setting(chat.id, 'flood.mode') ?? 'ban'}.`, undefined,
          ['Use ban/kick/mute/tban <time>/tmute <time>.']);
        const value = parsePunish(args);
        if (!value || value.mode === 'delete' || value.mode === 'warn' || value.mode === 'off') {
          return box('Anti-flood mode', 'Use ban/kick/mute/tban <time>/tmute <time>.');
        }
        state.setSetting(chat.id, 'flood.mode', value.mode);
        state.setSetting(chat.id, 'flood.value', value.value ?? '');
        return box('Anti-flood mode', `Flood action is now ${punishLabel(value)}.`);
      }
      const input = args.trim().toLowerCase();
      if (/^(off|no|0)$/.test(input)) {
        state.setSetting(chat.id, 'flood.limit', '0');
        return box('Anti-flood', 'Antiflood is disabled.');
      }
      const limit = Number(input);
      if (!Number.isInteger(limit) || limit < 4 || limit > 100) {
        return box('Anti-flood', 'Use /setflood off or a number from 4 to 100.');
      }
      state.setSetting(chat.id, 'flood.limit', String(limit));
      return box('Anti-flood', `Antiflood is set to ${limit} consecutive messages.`, undefined,
        ['This is consecutive-message counting, not a time window.']);
    }
    case 'setlog': {
      if (!isAdmin) return needAdmin();
      const value = args.trim();
      let destination: Chat | null = null;
      if (value) {
        const normalized = value.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
        if (/^-?\d+$/.test(normalized)) {
          const id = loggerId(normalized);
          if (!id) return box('Report log', 'Use the negative chat ID of the logger group or channel.');
          destination = await findLogger(tg, id, id);
        } else if (/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(normalized)) {
          destination = await findLogger(tg, normalized);
        } else {
          return box('Report log', 'Use /setlog @username, a negative chat ID, or reply with /setlog to a forwarded logger post.');
        }
      } else {
        const forwarded = forwardedChat(message) ?? forwardedChat(await localReply(tg, chat, message));
        if (!forwarded) return box('Report log', 'Use /setlog @username or /setlog <chat ID>, or reply with /setlog to a forwarded logger post.');
        // Use the Telegram-provided peer if the forward carried an access hash.
        let peer: InputPeerLike = forwarded.id;
        try { peer = forwarded.inputPeer; }
        catch (error) {
          log.debug('Forwarded logger access hash unavailable', error);
        }
        destination = await findLogger(tg, peer, forwarded.id) ??
          (peer !== forwarded.id ? await findLogger(tg, forwarded.id, forwarded.id) : null);
      }
      if (!destination) {
        reportDiagnostic('report-link');
        return box('Report log', 'Telegram did not verify that logger. Add PampaRobot there first and check the username or negative chat ID.');
      }
      if (destination.id === chat.id) {
        return box('Report log', 'Choose a separate group or channel for the log.');
      }
      const [destinationActor, botMember] = await Promise.all([
        loggerRole(tg, destination, actor), loggerRole(tg, destination, 'me'),
      ]);
      if (destinationActor === undefined || botMember === undefined) {
        reportDiagnostic('report-link');
        return box('Logger access not verified', 'Telegram could not verify both admin roles in the logger. Check access and try again.');
      }
      if (!admin(destinationActor)) {
        return box('Logger admin needed', 'You need to be an admin in both this group and the logger chat.');
      }
      const isChannel = destination.chatType === 'channel';
      if (!canLog(destination, botMember)) {
        return box('Logger admin needed', isChannel ? 'Give PampaRobot permission to post in that channel.' :
          'Add PampaRobot as an admin in the logger group first.');
      }
      state.setSetting(chat.id, reportLogKey, String(destination.id));
      state.setSetting(chat.id, 'log.channel', null);
      const enabled = state.setting(chat.id, 'reports') === 'on';
      return box('Report log', enabled ? 'This group’s member reports will be sent to the linked logger.' :
        'Logger linked for this group. Reports are off; send /reports on here to enable them.',
      [['Destination type', isChannel ? 'Channel' : 'Group'], ['Member reports', enabled ? 'On' : 'Off']]);
    }
    case 'unsetlog': {
      if (!isAdmin) return needAdmin();
      if (!state.setting(chat.id, reportLogKey) && !state.setting(chat.id, 'log.channel')) {
        return box('Report log', 'No logger group or channel is linked.');
      }
      state.setSetting(chat.id, reportLogKey, null);
      state.setSetting(chat.id, 'log.channel', null);
      return box('Report log', 'The logger chat was unlinked.');
    }
    case 'logchannel': {
      if (!isAdmin) return needAdmin();
      const stored = state.setting(chat.id, reportLogKey);
      const enabled = state.setting(chat.id, 'reports') === 'on';
      if (!stored && state.setting(chat.id, 'log.channel')) {
        return box('Report log', 'The old log link needs verification. Re-link it with /setlog.');
      }
      if (!stored) return box('Report log', 'No logger group or channel is linked.',
        [['Member reports', enabled ? 'On' : 'Off']]);
      const id = loggerId(stored);
      const destination = id !== undefined && id !== chat.id ? await findLogger(tg, id, id) : null;
      if (!destination) return box('Report log', 'Logger access could not be verified. Check access or re-link with /setlog.');
      const bot = await loggerRole(tg, destination, 'me');
      return box('Report log', bot === undefined ? 'Logger role could not be verified. Try again shortly.' :
        !canLog(destination, bot) ? 'The linked logger needs PampaRobot’s admin or posting permission.' :
        enabled ? 'Logger access verified; reports are on.' : 'Logger access verified. Send /reports on here to enable reports.',
      [['Destination type', destination.chatType === 'channel' ? 'Channel' : 'Group'], ['Member reports', enabled ? 'On' : 'Off']]);
    }
    case 'report':
    case 'reports': {
      if (command === 'reports') {
        if (!isAdmin) return needAdmin();
        const value = args.trim().toLowerCase();
        if (!['on', 'off'].includes(value)) {
          return box('Reports', `Reports are ${state.setting(chat.id, 'reports') === 'on' ? 'on' : 'off'}.`,
            undefined, ['Use /reports on or /reports off.']);
        }
        state.setSetting(chat.id, 'reports', value === 'on' ? 'on' : null);
        return box('Reports', `Member reports are ${value}.`);
      }
      const disabled = () => box('Reports', 'Member reports are off. Ask an admin to send /reports on.');
      if (state.setting(chat.id, 'reports') !== 'on') return disabled();
      const original = await localReply(tg, chat, message);
      if (!original) return box('Reports', 'Reply to a regular message in this group with /report [reason].');
      if (state.setting(chat.id, 'reports') !== 'on') return disabled();
      const reason = args.trim().slice(0, 200) || 'No reason supplied';
      const stored = state.setting(chat.id, reportLogKey);
      if (!stored && !state.setting(chat.id, 'log.channel')) {
        return box('Report filed', 'Report posted in this group. No external logger is linked.',
          [['Reporter', profileMention(actor)], ['Message', String(original.id)], ['Reason', reason]]);
      }
      const failed = (detail: string) => box('Report not delivered', detail, [['Message', String(original.id)]]);
      const id = loggerId(stored);
      const destination = id !== undefined && id !== chat.id && publishLog ? await findLogger(tg, id, id) : null;
      const bot = destination ? await loggerRole(tg, destination, 'me') : undefined;
      if (!destination || !publishLog || bot === undefined || !canLog(destination, bot)) {
        reportDiagnostic('report-route');
        return failed('The linked logger is unavailable. Ask an admin to check /logchannel.');
      }
      // Never send to a logger that was unlinked/replaced while the verification was in flight.
      if (state.setting(chat.id, 'reports') !== 'on') return disabled();
      if (state.setting(chat.id, reportLogKey) !== stored) return failed('The logger changed. Ask an admin to check /logchannel.');
      const logView = { ...box('Group report', 'A message was reported in a linked group.',
        [['Group', chat.title ?? String(chat.id)], ['Message', String(original.id)], ['Reporter', profileMention(actor)],
          ['Reason', reason]]), linkRows: reportMessageLink(original) };
      try {
        await publishLog(destination.inputPeer, logView);
      } catch (error) {
        reportDiagnostic('report-send', error);
        return box('Report delivery unconfirmed', 'Telegram did not confirm the logger post. Check the logger before retrying.',
          [['Message', String(original.id)]]);
      }
      return box('Report filed', 'Delivered to the linked report logger.', [['Message', String(original.id)]]);
    }
  }
}
