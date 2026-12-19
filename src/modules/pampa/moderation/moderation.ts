// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { optionalTelegram, readTelegram } from '../diagnostics/telegram-read.js';
import { reportDiagnostic } from '../diagnostics/runtime-logs.js';
import type { tl } from '@mtcute/core';
import type { Chat, ChatMember, Message, TelegramClient, User } from '@mtcute/node';
import type { CardCell, View } from '../ui/cards.js';
import type { ModerationUndo } from './moderation-undo.js';
import { profileMention } from '../ui/cards.js';
import type { GroupState } from '../community/group-state.js';
import { shortText } from '../community/group-state.js';
import { explicitReply } from '../ui/delivery.js';

export const modCommands = ['ban', 'dban', 'tban', 'unban', 'kick', 'mute', 'dmute', 'tmute', 'tempmute', 'unmute',
  'pin', 'unpin', 'del', 'warn', 'warns', 'resetwarn',
  'promote', 'fullpromote', 'demote', 'title', 'invitelink', 'purge', 'spurge', 'unpinall'] as const;
type Mod = typeof modCommands[number];
type Right = 'banUsers' | 'pinMessages' | 'deleteMessages' | 'inviteUsers' | 'addAdmins';
type ModClient = Pick<TelegramClient, 'getReplyTo' | 'getMessages' | 'getUser' | 'getChatMember' | 'banChatMember' |
  'kickChatMember' | 'unbanChatMember' | 'restrictChatMember' | 'unrestrictChatMember' |
  'pinMessage' | 'unpinMessage' | 'deleteMessages' | 'editAdminRights' | 'editChatMemberRank' |
  'exportInviteLink' | 'deleteMessagesById' | 'unpinAllMessages'> & Partial<Pick<TelegramClient, 'getChatMembers'>>;
const targets = /^(?:@[A-Za-z0-9_]{4,32}|[1-9]\d{0,15})$/;
const current = (member: ChatMember) => member.status === 'member' ||
  (member.status === 'restricted' && member.isMember);

export function mayAct(member: Pick<ChatMember, 'status' | 'permissions'> | null, right: Right) {
  return member?.status === 'creator' || (member?.status === 'admin' && member.permissions?.[right] === true);
}
export function parseDuration(input: string, now = Date.now()): Date | null {
  const tokens = /^(\d{1,5})([mhd])$/i.exec(input);
  if (!tokens) return null;
  const multiplier = tokens[2]?.toLowerCase() === 'm' ? 60_000 :
    tokens[2]?.toLowerCase() === 'h' ? 3_600_000 : 86_400_000;
  const elapsed = Number(tokens[1]) * multiplier;
  return elapsed >= 60_000 && elapsed <= 30 * 86_400_000 ? new Date(now + elapsed) : null;
}
export const muteRights = {
  sendMessages: true, sendPlain: true, sendPhotos: true, sendVideos: true, sendRoundvideos: true,
  sendAudios: true, sendVoices: true, sendDocs: true, sendStickers: true, sendGifs: true,
  sendGames: true, sendInline: true, sendPolls: true, embedLinks: true,
} as const;
export function pampaMuteOnly(rights: object) {
  return Object.entries(rights).every(([name, value]) =>
    value !== true || Object.hasOwn(muteRights, name)) &&
    (rights as { sendMessages?: boolean }).sendMessages === true;
}

function alert(title: string, detail: string, rows?: View['rows'], lines?: string[]): View {
  return { title, quote: 'Admin action', featured: detail, rows, lines, icon: 'signal', iconEmoji: '🛡',
    ...(rows?.length ? { columns: ['DETAIL', 'VALUE'] as const } : {}) };
}

function forumTopicId(message: Message): number | null {
  // Telegram omits the forum-topic flag for General. For other topics,
  // mtcute resolves the root from reply_to_top_id or the topic-root reply.
  if (message.isTopicMessage === false || (message.isTopicMessage === undefined &&
      message.raw?.replyTo?._ === 'messageReplyHeader' && message.raw.replyTo.forumTopic !== true)) return 1;
  if (message.isTopicMessage !== true) return null;
  const id = message.replyToMessage?.threadId;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 1 ? id : null;
}

type AdminRights = Omit<tl.RawChatAdminRights, '_'>;
const fullAdminRights: AdminRights = {
  changeInfo: true, postMessages: true, editMessages: true, deleteMessages: true,
  banUsers: true, inviteUsers: true, pinMessages: true, addAdmins: true,
  manageCall: true, manageTopics: true, postStories: true, editStories: true, deleteStories: true,
};
const baseAdminRights = ['changeInfo', 'deleteMessages', 'banUsers', 'inviteUsers', 'pinMessages'] as const;
export async function moderate(tg: ModClient, state: GroupState, botId: number, chat: Chat, message: Message,
  cmd: Mod, argument: string, undo?: ModerationUndo): Promise<View> {
  if (chat.chatType !== 'supergroup') return alert('Moderation', 'Use this module in a supergroup.');
  const actor = message.sender;
  if (actor.type !== 'user' || actor.isBot) return alert('Moderation', 'Send from your own account, not anonymously.');
  const isPin = cmd === 'pin' || cmd === 'unpin';
  const isMessageAction = isPin || cmd === 'del';
  const deletesReply = cmd === 'dban' || cmd === 'dmute';
  const right: Right =
    isPin || cmd === 'unpinall' ? 'pinMessages' :
    isMessageAction || cmd === 'purge' || cmd === 'spurge' ? 'deleteMessages' :
    cmd === 'invitelink' ? 'inviteUsers' :
    cmd === 'promote' || cmd === 'fullpromote' || cmd === 'demote' || cmd === 'title' ? 'addAdmins' :
    'banUsers';
  const lookup = (peer: User | 'me') => readTelegram('role', () => tg.getChatMember({ chatId: chat.inputPeer, userId: peer }));
  const actionRows = (...details: [string, CardCell][]): [string, CardCell][] => [
    ...details, ['Action by', profileMention(actor)], ['Action', '/' + cmd],
  ];
  const noAccess = () => alert('Moderation', 'You need the matching Telegram admin permission.');
  const busy = () => alert('Try again', 'Another moderation action is in progress for this member.');
  let release: (() => void) | undefined;
  try {
    const actorMember = cmd === 'warns' ? null : await lookup(actor);
    if (deletesReply && (!mayAct(actorMember, 'banUsers') || !mayAct(actorMember, 'deleteMessages'))) {
      return alert('Admin permissions needed', 'You need both Restrict Members and Delete Messages.');
    }
    if (cmd !== 'warns' && !mayAct(actorMember, right)) return noAccess();
    const needsTelegramRights = cmd !== 'warn' && cmd !== 'warns' && cmd !== 'resetwarn';
    const replyInfo = explicitReply(message);
    // Both calls are read-only. Start them together only after the requester
    // passes the same live authorization check as before.
    const replyRead = Promise.resolve().then(() => replyInfo?.origin === 'same_chat' && replyInfo.id && !replyInfo.isScheduled
      ? readTelegram('source', () => tg.getReplyTo(message)) : null).then(value => ({ value }), error => ({ error }));
    const botMember = needsTelegramRights ? await lookup('me') : null;
    if (deletesReply && (!mayAct(botMember, 'banUsers') || !mayAct(botMember, 'deleteMessages'))) {
      return alert('Bot permissions needed', 'Give the bot both Restrict Members and Delete Messages.');
    }
    if (needsTelegramRights && !mayAct(botMember, right)) {
      return alert('Bot permission', 'Give the bot the matching Telegram admin permission.');
    }

    const result = await replyRead;
    if ('error' in result) throw result.error;
    const replied = result.value;
    const inGroup = replied?.chat.id === chat.id && replied.id === replyInfo?.id && !replied.isService ? replied : null;
    if (deletesReply) {
      if (argument.trim() || !inGroup || inGroup.sender.type !== 'user' ||
          !Number.isSafeInteger(inGroup.id) || !Number.isSafeInteger(message.id) ||
          inGroup.id <= 0 || inGroup.id >= message.id) {
        return alert('Reply needed', 'Reply to a regular member message with /' + cmd + ' and no arguments.');
      }
      if (chat.isForum) {
        const topic = forumTopicId(message);
        if (topic === null || forumTopicId(inGroup) !== topic) {
          return alert('Same topic required', 'Reply to a message in this forum topic. No action was taken.');
        }
      }
    }
    const deletionReceipt = async (view: View, original?: Message): Promise<View> => {
      if (!deletesReply || !original) return view;
      let messageStatus = 'Deleted · Undo cannot restore it';
      try { await tg.deleteMessagesById(chat.inputPeer, [original.id]); }
      catch {
        reportDiagnostic('moderation');
        console.warn(`Moderation /${cmd}: replied message deletion not confirmed.`);
        messageStatus = 'Deletion not confirmed · Check the chat';
      }
      return { ...view, rows: [...(view.rows ?? []), ['Replied message', messageStatus]] };
    };

    const promoteCmd = cmd === 'promote' || cmd === 'fullpromote' || cmd === 'demote' || cmd === 'title';
    if (promoteCmd) {
      let target: User | undefined;
      if (inGroup?.sender.type === 'user') {
        target = inGroup.sender;
      } else if (!replyInfo && targets.test(argument.split(/\s+/)[0] ?? '')) {
        const head = argument.split(/\s+/, 1)[0]!;
        const id = Number(head);
        target = await tg.getUser(head.startsWith('@') ? head : Number.isSafeInteger(id) ? id : 'invalid:')
          .catch(() => undefined);
      }
      if (!target || target.isBot || target.isDeleted || target.id === botId) {
        return alert('Target needed', 'Reply to the member, or provide their @username or known ID.');
      }
      if (undo) {
        release = undo.enter(chat.id, target.id) ?? undefined;
        if (!release) return busy();
      }
      const member = await lookup(target);
      if (!member || member.status === 'banned') {
        return alert('Protected member', 'Telegram did not verify an eligible member for this action.');
      }
      const rows = actionRows(['Member', profileMention(target)]);
      if (cmd === 'title') {
        if (member.status !== 'admin' && member.status !== 'creator') {
          return alert('Admin target', 'Custom titles apply to administrators. Promote the member first.');
        }
        const rankText = inGroup?.sender.type === 'user' ? argument.trim() :
          argument.trim().replace(/^\S+(?:\s+|$)/, '');
        const rank = rankText.slice(0, 16);
        if (!rank) return alert('Title needed', 'Use /title followed by the new title (max 16 characters).');
        await tg.editChatMemberRank({ chatId: chat.inputPeer, participantId: target, rank });
        return alert('Title updated', 'Telegram applied the new admin title.', [...rows, ['Title', rank]]);
      }
      if (cmd === 'demote') {
        if (member.status !== 'admin') return alert('NOT AN ADMIN', 'Only administrators can be demoted.');
        undo?.invalidate(chat.id, target.id);
        await tg.editAdminRights({ chatId: chat.inputPeer, userId: target, rights: {} });
        return alert('Member demoted', 'The member is a regular participant again.', rows);
      }
      if (member.status === 'admin' || member.status === 'creator') {
        return alert('Protected member', 'That account already holds admin powers.');
      }
      const keys = cmd === 'fullpromote' ? Object.keys(fullAdminRights) as (keyof AdminRights)[] : baseAdminRights;
      const rights: AdminRights = {};
      for (const key of keys) {
        if (key === 'postMessages' || key === 'editMessages' || (key === 'manageTopics' && !chat.isForum)) continue;
        if ((actorMember?.status === 'creator' || actorMember?.permissions?.[key]) &&
            (botMember?.status === 'creator' || botMember?.permissions?.[key])) rights[key] = true;
      }
      if (!Object.keys(rights).length) {
        return alert('Bot permission', 'No Telegram admin rights can be granted by both you and the bot.');
      }
      undo?.invalidate(chat.id, target.id);
      await tg.editAdminRights({ chatId: chat.inputPeer, userId: target, rights });
      return alert('Member promoted',
        cmd === 'fullpromote'
          ? 'Telegram granted the applicable rights both you and the bot hold.'
          : 'Standard admin rights were granted, capped by the rights both you and the bot hold.', rows);
    }

    if (cmd === 'invitelink') {
      const link = await tg.exportInviteLink(chat.inputPeer);
      return alert('Invite link', 'This is the group’s primary invite link.',
        actionRows(['Link', link.link]), ['Share carefully: anyone with the link can join.']);
    }

    if (cmd === 'unpinall') {
      if (argument.trim().toLowerCase() !== 'confirm') {
        return alert('Unpin all', 'Preview: every pinned message in this group would be unpinned.',
          [['Scope', 'All pinned messages']], ['Run /unpinall confirm to clear them.']);
      }
      await tg.unpinAllMessages(chat.inputPeer);
      return alert('Pins cleared', 'Every pinned message was unpinned.', actionRows(['Scope', 'This group']));
    }

    if (cmd === 'purge' || cmd === 'spurge') {
      if (!inGroup || inGroup.isService) return alert('Reply needed', 'Reply to the first message you want to delete.');
      const from = inGroup.id;
      const to = message.id;
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from <= 0 || from >= to) {
        return alert('Purge unavailable', 'The message range could not be verified. Nothing was deleted.');
      }
      if (to - from >= 100) return alert('Purge limit', 'Reply within the last 100 message IDs.');
      const topic = chat.isForum ? forumTopicId(message) : null;
      if (chat.isForum && (topic === null || forumTopicId(inGroup) !== topic)) {
        return alert('Same topic required', 'Reply to a message in this same forum topic. Nothing was deleted.');
      }

      // IDs are scoped to the supergroup, not a forum topic. Inspect the
      // bounded range by ID and delete only verified regular messages.
      const candidates = Array.from({ length: to - from + 1 }, (_, index) => from + index);
      const checked = await optionalTelegram('source', () => tg.getMessages(chat.inputPeer, candidates));
      const eligible = new Set<number>();
      for (const item of checked ?? []) {
        if (!item || item.isService || item.chat.id !== chat.id || !candidates.includes(item.id)) continue;
        if (!chat.isForum || forumTopicId(item) === topic) eligible.add(item.id);
      }
      if (!eligible.has(from) || !eligible.has(to)) {
        return alert('Purge unavailable', 'Telegram did not return a verifiable message range. Nothing was deleted.');
      }
      const ids = candidates.filter(id => eligible.has(id));
      await tg.deleteMessagesById(chat.id, ids);
      const rows = actionRows(['Removed', String(ids.length)]);
      if (cmd !== 'spurge') rows.push(['Range', `${from} – ${to}`]);
      return alert('Purged', 'Telegram removed the verified messages.', rows);
    }

    if (isMessageAction) {
      if (!inGroup || inGroup.isService) return alert('Reply needed', 'Reply to a regular message here.');
      const rows = actionRows(['Message', '#' + inGroup.id]);
      if (cmd === 'pin') {
        await tg.pinMessage({ message: inGroup, notify: false });
        return alert('Pinned', 'Message pinned silently.', rows);
      }
      if (cmd === 'unpin') {
        await tg.unpinMessage({ message: inGroup });
        return alert('Unpinned', 'Message unpinned.', rows);
      }
      await tg.deleteMessages([inGroup]);
      return alert('Message removed', 'Only the replied-to message was deleted.', rows);
    }
    let target: User | undefined;
    let rest = argument;
    if (inGroup?.sender.type === 'user') {
      target = inGroup.sender;
    } else if (!replyInfo && targets.test(argument.split(/\s+/)[0] ?? '')) {
      const head = argument.split(/\s+/, 1)[0]!;
      const id = Number(head);
      target = await tg.getUser(head.startsWith('@') ? head : Number.isSafeInteger(id) ? id : 'invalid:')
        .catch(() => undefined);
      rest = argument.slice(head.length).trim();
    } else if (!replyInfo && cmd === 'warns' && !argument) {
      target = actor;
    }
    if (!target || target.isDeleted) return alert('Target needed', 'Reply to the member, or provide their @username or known ID.');
    const warning = cmd === 'warn' || cmd === 'warns' || cmd === 'resetwarn';
    if ((cmd !== 'warns' && target.id === actor.id) || target.id === botId ||
        (warning && target.isBot)) return alert('Protected member', 'That account is not eligible for this action.');
    if (undo && cmd !== 'warns') {
      release = undo.enter(chat.id, target.id) ?? undefined;
      if (!release) return busy();
    }
    const member = await lookup(target);
    if (!member || member.status === 'creator' || member.status === 'admin') {
      return alert('Protected member', 'Telegram did not verify an eligible non-admin target.');
    }
    const options = { chatId: chat.inputPeer, userId: target };
    const participant = { chatId: chat.inputPeer, participantId: target };
    const rows = actionRows(['Member', profileMention(target)]);
    if (cmd === 'unban') {
      if (member.status !== 'banned') return alert('Not banned', 'This member is not banned.');
      undo?.invalidate(chat.id, target.id);
      await tg.unbanChatMember(participant);
      return alert('Unbanned', 'The member can rejoin on their own.', rows);
    }
    if (cmd === 'unmute') {
      if (member.status !== 'restricted' || member.raw._ !== 'channelParticipantBanned' ||
          !pampaMuteOnly(member.raw.bannedRights)) {
        return alert('Mixed restrictions', 'Remove other or mixed restrictions in Telegram’s admin settings.');
      }
      undo?.invalidate(chat.id, target.id);
      await tg.unrestrictChatMember(participant);
      return alert('Unmuted', 'The standard mute was removed.', rows);
    }
    if (!current(member)) return alert('Not a member', 'That account is not an active member of this group.');
    if (warning) {
      if (cmd === 'resetwarn') {
        undo?.invalidate(chat.id, target.id);
        const removed = state.clearWarns(chat.id, target.id);
        return alert('Warnings cleared', `${removed} warning(s) removed.`, rows);
      }
      const reason = shortText(rest || 'No reason supplied', 240);
      if (cmd === 'warn' && !reason) return alert('WARNING', 'Keep the reason to 240 characters.');
      if (cmd === 'warn') {
        const result = state.appendWarn(chat.id, target.id, reason!);
        if (result.warningId === null) return alert('Warning limit', 'No warning added: this member already has 30.', rows);
        const view = alert('Warning added', `${result.warnings.total} active warning(s) · no automatic ban`, rows);
        return undo?.warn(chat.id, target, result.warningId, result.warnings.total, view) ?? view;
      }
      return alert('Warnings', `${state.warns(chat.id, target.id).total} active warning(s) · no automatic ban`, rows);
    }
    const temporary = cmd === 'tban' || cmd === 'tmute' || cmd === 'tempmute';
    const duration = rest.split(/\s+/, 1)[0] ?? '';
    const until = temporary ? parseDuration(duration) : undefined;
    if (temporary && !until) return alert('Duration needed', 'Use 1m to 30d, for example /tmute 30m.');
    if (until) rows.push(['Duration', duration]);
    if (cmd === 'kick') {
      if (member.status !== 'member') return alert('Existing restrictions', 'Use Telegram admin controls to avoid clearing existing restrictions.');
      undo?.invalidate(chat.id, target.id);
      await tg.kickChatMember(options);
      return alert('Member kicked', 'The member may rejoin.', rows);
    }
    if (cmd === 'ban' || cmd === 'tban' || cmd === 'dban') {
      undo?.invalidate(chat.id, target.id);
      await tg.banChatMember({ ...participant, untilDate: until ?? undefined });
      const view = await deletionReceipt(alert('Member banned', 'Telegram applied the ban.', rows), inGroup ?? undefined);
      // Unbanning clears restrictions; a previously restricted member cannot
      // be restored faithfully, so don't offer Undo for that case.
      if (!undo) return view;
      if (member.status !== 'member') {
        return { ...view, lines: ['Undo unavailable: this member had restrictions before the ban.'] };
      }
      return await undo.telegram(tg, botId, chat, target, 'ban', until ?? undefined, view);
    }
    if (member.status === 'restricted') return alert('Existing restrictions', 'This member already has restrictions. No change was made.');
    undo?.invalidate(chat.id, target.id);
    await tg.restrictChatMember({ ...options, restrictions: muteRights, until: until ?? undefined });
    const view = await deletionReceipt(alert('Member muted', 'Telegram applied the mute.', rows), inGroup ?? undefined);
    return undo ? await undo.telegram(tg, botId, chat, target, 'mute', until ?? undefined, view) : view;
  } catch (error) {
    // Surface the real failure in the journal; the card stays generic.
    reportDiagnostic('moderation');
    console.error(`Moderation /${cmd} failed:`,
      error instanceof Error ? error.message : error);
    return alert('Action not confirmed', 'Telegram or local storage did not confirm this action. Check current state before retrying.');
  } finally {
    release?.();
  }
}
