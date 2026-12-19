// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { randomBytes } from 'node:crypto';
import type { Chat, ChatMember, TelegramClient, User } from '@mtcute/node';
import { profileMention } from '../ui/cards.js';
import type { View } from '../ui/cards.js';
import type { GroupState } from '../community/group-state.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-moderation');

export const MOD_UNDO_PREFIX = 'pampa:modundo:';
const TTL_MS = 5 * 60_000;
const LIMIT = 1_024;
const UNAVAILABLE = 'This Undo is no longer available.';
const UNCONFIRMED = 'Undo could not be confirmed. Check the member’s current state.';
const allowedRestrictionFlags = new Set(['sendMessages', 'sendMedia', 'sendPlain', 'sendPhotos', 'sendVideos',
  'sendRoundvideos', 'sendAudios', 'sendVoices', 'sendDocs', 'sendStickers', 'sendGifs', 'sendGames',
  'sendInline', 'sendPolls', 'embedLinks']);
type Client = Pick<TelegramClient, 'getChatMember' | 'unbanChatMember' | 'unrestrictChatMember'> &
  Partial<Pick<TelegramClient, 'getChatMembers'>>;
type UndoAction = { kind: 'warn'; warningId: number; total: number } |
  { kind: 'ban' | 'mute'; fingerprint: string };
type Entry = { token: string; chatId: number; target: User; action: UndoAction;
  expiresAt: number; messageId?: number; original?: View };

export type UndoResult = Readonly<{ text: string; view?: View }>;
const notice = (text: string): UndoResult => ({ text });

const completed = {
  ban: ['Member unbanned', 'Ban undone. The member can rejoin on their own.'],
  mute: ['Member unmuted', 'Mute undone. The individual mute was removed.'],
  warn: ['Warning removed', 'Warning undone. The latest warning was removed.'],
} as const;

function success(entry: Entry, actor: User): UndoResult {
  const [title, text] = completed[entry.action.kind];
  const original = entry.original;
  if (!original) return notice(text);
  return {
    text,
    view: {
      ...original, title, titleHtml: undefined, iconEmoji: '✅',
      quote: 'Moderation · reversal confirmed', featured: text,
      rows: [...(original.rows ?? []).filter(([name]) => name !== 'Status'),
        ['Undone by', profileMention(actor)], ['Status', 'Reversed']],
      buttons: undefined, lines: undefined,
    },
  };
}

/** Present only a confirmed undo. An edit failure never repeats the moderation action. */
export async function publishUndoResult(result: UndoResult, callbacks: {
  answer: (text: string) => Promise<void>;
  edit: (view: View) => Promise<unknown>;
  reply: (view: View) => Promise<unknown>;
}): Promise<void> {
  const acknowledgment = callbacks.answer(result.text).catch(error => {
    log.debug('Moderation undo callback acknowledgment failed', error);
  });
  try {
    if (!result.view) return;
    try { await callbacks.edit(result.view); }
    catch (error) {
      log.debug('Moderation undo edit failed; replying instead', error);
      await callbacks.reply(result.view);
    }
  } finally {
    await acknowledgment;
  }
}

const allowed = (member: ChatMember | null) => member?.status === 'creator' ||
  (member?.status === 'admin' && member.permissions?.banUsers === true);
const keyFor = (chatId: number, targetId: number) => `${chatId}:${targetId}`;

async function readTarget(tg: Client, chat: Chat, target: User, kind: UndoAction['kind']): Promise<ChatMember | null> {
  const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: target });
  if (kind !== 'ban' || (member && member.status !== 'left') || !tg.getChatMembers) return member;
  // A banned peer may be absent from an ordinary participant read. Consult
  // only one bounded page of Telegram's explicit removed-user list.
  const banned = await tg.getChatMembers(chat.inputPeer, { type: 'banned', limit: 40 });
  const exact = banned.slice(0, 40).filter(({ raw }) => raw._ === 'channelParticipantBanned' &&
    raw.peer._ === 'peerUser' && raw.peer.userId === target.id);
  return exact.length === 1 ? exact[0]! : null;
}

function fingerprint(member: ChatMember | null, kind: 'ban' | 'mute', targetId: number, botId: number,
  now: number): string | null {
  if (!member || member.status !== (kind === 'ban' ? 'banned' : 'restricted') ||
      (kind === 'mute' && !member.isMember)) return null;
  const raw = member.raw;
  if (raw._ !== 'channelParticipantBanned' || raw.peer._ !== 'peerUser' ||
      raw.peer.userId !== targetId || raw.kickedBy !== botId ||
      !Number.isSafeInteger(raw.date) || raw.date < 0) return null;
  const until = raw.bannedRights.untilDate;
  if (!Number.isSafeInteger(until) || until < 0 ||
      (until !== 0 && until * 1000 <= now)) return null;
  const flags = Object.entries(raw.bannedRights).filter(([, value]) => value === true).map(([name]) => name).sort();
  // Telegram can expand a full ban into additional denied rights. Preserve
  // every returned flag for the comparison; a mute must still be send-only.
  if (kind === 'ban' ? !flags.includes('viewMessages') :
      !flags.includes('sendMessages') || flags.some(name => !allowedRestrictionFlags.has(name))) return null;
  return JSON.stringify([raw.date, Boolean(raw.left), until, flags]);
}

export class ModerationUndo {
  private readonly entries = new Map<string, Entry>();
  private readonly latest = new Map<string, string>();
  private readonly busy = new Set<string>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Share the lock between commands, callbacks and bot-driven sanctions. */
  enter(chatId: number, targetId: number): (() => void) | null {
    const key = keyFor(chatId, targetId);
    if (this.busy.has(key)) return null;
    this.busy.add(key);
    return () => { this.busy.delete(key); };
  }

  invalidate(chatId: number, targetId: number) {
    const key = keyFor(chatId, targetId);
    const old = this.latest.get(key);
    if (old) this.drop(old);
  }

  private drop(token: string) {
    const entry = this.entries.get(token);
    if (!entry) return;
    const key = keyFor(entry.chatId, entry.target.id);
    if (this.latest.get(key) === token) this.latest.delete(key);
    this.entries.delete(token);
  }

  private attach(chatId: number, target: User, action: UndoAction, view: View): View {
    const now = this.now();
    for (const entry of this.entries.values()) if (entry.expiresAt <= now) this.drop(entry.token);
    while (this.entries.size >= LIMIT) this.drop(this.entries.keys().next().value!);
    this.invalidate(chatId, target.id);
    const token = randomBytes(12).toString('base64url');
    this.entries.set(token, { token, chatId, target, action, expiresAt: now + TTL_MS });
    this.latest.set(keyFor(chatId, target.id), token);
    const featured = action.kind === 'ban'
      ? 'Undo lifts the ban; the member can rejoin on their own.'
      : view.featured;
    return { ...view, quote: 'Moderation · action applied', featured,
      rows: [...(view.rows ?? []), ['Status', 'Applied']],
      buttons: [[{ label: 'Undo', iconEmoji: '↩️', icon: 'signal',
        style: 'success', callback: MOD_UNDO_PREFIX + token }]],
      lines: [...(view.lines ?? []), 'Undo is available to admins for 5 minutes.'] };
  }

  warn(chatId: number, target: User, warningId: number, total: number, view: View) {
    return this.attach(chatId, target, { kind: 'warn', warningId, total }, view);
  }

  async telegram(tg: Client, botId: number, chat: Chat, target: User, kind: 'ban' | 'mute',
    until: Date | undefined, view: View): Promise<View> {
    const unavailable = (reason: string) => ({
      ...view, lines: [...(view.lines ?? []), 'Undo unavailable: ' + reason],
    });
    try {
      const member = await readTarget(tg, chat, target, kind);
      const raw = member?.raw;
      if (raw?._ !== 'channelParticipantBanned') {
        return unavailable('Telegram did not return the restriction for this member.');
      }
      if (raw.kickedBy !== botId) return unavailable('Telegram did not attribute the restriction to this bot.');
      // Telegram's participant date is not a reliable timestamp for this restriction.
      // The caller holds the member lock, verified the member was unrestricted, and
      // got a successful edit. Re-read the bot-authored restriction and match expiry.
      const expiry = raw.bannedRights.untilDate;
      if (until ? Math.abs(expiry - Math.floor(until.getTime() / 1000)) > 1
        : expiry !== 0 && expiry !== 2_147_483_647) return unavailable('Telegram returned a different expiry.');
      const value = fingerprint(member, kind, target.id, botId, this.now());
      return value ? this.attach(chat.id, target, { kind, fingerprint: value }, view) :
        unavailable('Telegram returned a different kind of restriction.');
    } catch (error) {
      // A successful action should still be reported even if verification is unavailable.
      log.warn('New moderation restriction could not be verified', error);
      return unavailable('Telegram could not verify the new restriction.');
    }
  }

  bind(chatId: number, messageId: number, view: View) {
    if (!Number.isSafeInteger(messageId) || messageId <= 0) return;
    const data = view.buttons?.[0]?.[0]?.callback;
    if (!data?.startsWith(MOD_UNDO_PREFIX)) return;
    const entry = this.entries.get(data.slice(MOD_UNDO_PREFIX.length));
    if (entry?.chatId === chatId && entry.messageId === undefined) {
      entry.messageId = messageId;
      entry.original = view;
    }
  }

  async undo(tg: Client, state: GroupState, botId: number, chat: Chat, actor: User,
    messageId: number, data: string): Promise<UndoResult> {
    if (chat.chatType !== 'supergroup' || !data.startsWith(MOD_UNDO_PREFIX)) return notice(UNAVAILABLE);
    const token = data.slice(MOD_UNDO_PREFIX.length);
    if (!/^[A-Za-z0-9_-]{16}$/.test(token)) return notice(UNAVAILABLE);
    const entry = this.entries.get(token);
    if (!entry || entry.chatId !== chat.id || entry.messageId !== messageId) return notice(UNAVAILABLE);
    if (entry.expiresAt <= this.now()) { this.drop(token); return notice(UNAVAILABLE); }
    if (actor.type !== 'user' || actor.isBot || actor.isDeleted || actor.id === entry.target.id) {
      return notice('Only a verified group admin can undo.');
    }
    const release = this.enter(chat.id, entry.target.id);
    if (!release) return notice('Another moderation action is in progress.');
    try {
      const chatId = chat.inputPeer;
      if (!allowed(await tg.getChatMember({ chatId, userId: actor }))) {
        return notice('You need the Telegram permission to restrict members.');
      }
      const action = entry.action;
      if (action.kind !== 'warn' && !allowed(await tg.getChatMember({ chatId, userId: 'me' }))) {
        return notice('PampaRobot needs permission to restrict members.');
      }
      const member = await readTarget(tg, chat, entry.target, action.kind);
      if (this.entries.get(token) !== entry || entry.expiresAt <= this.now()) {
        this.drop(token);
        return notice(UNAVAILABLE);
      }
      if (!member || member.status === 'admin' || member.status === 'creator') {
        this.drop(token);
        return notice('Member status changed. Nothing was undone.');
      }
      // Consume before issuing a non-idempotent mutation. In particular, an RPC timeout
      // must not cause repeated presses to clear a fresh restriction.
      this.drop(token);
      if (action.kind === 'warn') {
        if (!state.removeLastWarn(chat.id, entry.target.id, action.warningId, action.total)) {
          return notice('Warnings changed. Nothing was undone.');
        }
        return success(entry, actor);
      }
      if (fingerprint(member, action.kind, entry.target.id, botId, this.now()) !== action.fingerprint) {
        return notice('Member restrictions changed. Nothing was undone.');
      }
      const params = { chatId, participantId: entry.target };
      if (action.kind === 'ban') {
        await tg.unbanChatMember(params);
        return success(entry, actor);
      }
      await tg.unrestrictChatMember(params);
      return success(entry, actor);
    } catch (error) {
      log.warn('Moderation undo failed', error);
      this.drop(token);
      return notice(UNCONFIRMED);
    } finally {
      release();
    }
  }
}
