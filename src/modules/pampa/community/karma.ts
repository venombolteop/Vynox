// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { reportDiagnostic } from '../diagnostics/runtime-logs.js';
import type { Chat, Message, TelegramClient, User } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { profileMention } from '../ui/cards.js';
import { pemoji } from '../ui/emoji-db.js';
import { explicitReply } from '../ui/delivery.js';
import type { GroupState } from './group-state.js';
import { mayManageRules } from './rules.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-karma');

export const karmaCommands = ['karma', 'karmastat'] as const;
export type KarmaCommand = typeof karmaCommands[number];

type Client = Pick<TelegramClient, 'getChatMember' | 'getReplyTo'>;
type Participant = Pick<User, 'id' | 'displayName'>;
export type KarmaObserver = (chatId: number, voter: Participant, target: Participant, delta: 1 | -1) => void;

const praise = /(^|\s|\W)(\+\+|\+1|thanks?|thankyou|thank you|thanx|thx|pro|cool|good|nice|great|legit|op|god)(\s|$|\W)/i;
const trash = /(^|\s|\W)(--|-1|bad|hate|noob|trash|worst|ugly|cringe|fail|dumb|stupid)(\s|$|\W)/i;

export function karmaDelta(text: string): 1 | -1 | 0 {
  const trimmed = text.trim();
  if (trimmed === '+') return 1;
  if (trimmed === '-') return -1;
  if (trash.test(trimmed)) return -1;
  if (praise.test(trimmed)) return 1;
  return 0;
}

function human(sender: Message['sender']) {
  return sender.type === 'user' && !sender.isBot && !sender.isDeleted ? sender : null;
}

async function replyMember(tg: Client, chat: Chat, message: Message) {
  const reply = explicitReply(message);
  if (reply?.origin !== 'same_chat' || !reply.id || reply.isScheduled) return null;
  const original = await tg.getReplyTo(message).catch(error => {
    log.debug('Karma reply lookup failed', error);
    return null;
  });
  if (!original || original.id !== reply.id || original.chat.id !== chat.id || original.isService) return null;
  return human(original.sender);
}

function recordVote(state: GroupState, chat: Chat, voter: User, member: User, delta: 1 | -1, record?: KarmaObserver): View | undefined {
  const previous = state.karma(chat.id, member.id);
  const score = state.bumpKarma(chat.id, member.id, member.displayName, delta);
  if (score === previous) return;
  // Optional analytics must never prevent a karma change from being shown.
  try { record?.(chat.id, voter, member, delta); }
  catch (error) { reportDiagnostic('rewind-tally', error); }
  const up = score > previous;
  return {
    titleHtml: `${pemoji(up ? '📈' : '📉')} ${up ? 'Karma increased' : 'Karma decreased'}`,
    quote: 'Group reputation',
    columns: ['DETAIL', 'RESULT'],
    rows: [
      ['Member', profileMention(member)],
      ['Voted by', profileMention(voter)],
      ['Change', up ? '+1' : '−1'],
      ['Score', `${previous} → ${score}`],
    ],
  };
}

/** Award a qualifying reply and build a card only if the score changed. */
export async function applyKarma(tg: Client, state: GroupState, chat: Chat, message: Message, record?: KarmaObserver) {
  if (!state.karmaOn(chat.id)) return;
  const author = human(message.sender);
  if (!author) return;
  const delta = karmaDelta(message.text);
  if (delta === 0) return;
  const target = await replyMember(tg, chat, message);
  if (!target || target.id === author.id || !state.karmaOn(chat.id)) return;
  return recordVote(state, chat, author, target, delta, record);
}

export async function karmaCommand(tg: Client, state: GroupState, chat: Chat, message: Message,
  command: KarmaCommand, args: string, record?: KarmaObserver): Promise<View> {
  const card = (title: string, featured: string, rows?: View['rows'], lines?: string[]): View =>
    ({ title, quote: 'Karma', featured, rows, lines, icon: 'guide', iconEmoji: '💗' });
  const status = () => card('Karma', state.karmaOn(chat.id)
    ? 'Karma is on. Reply with +, -, or thanks. You can also reply with /karma +1 or /karma -1.'
    : 'Karma is off. Turn it on with /karma on.');

  if (command === 'karma') {
    const value = args.trim().toLowerCase();
    if (!value) return status();
    const actor = human(message.sender);
    if (!actor) return card('Karma', 'Send from your own account, not anonymously.');
    const delta = value === '+1' || value === '++' ? 1 : value === '-1' || value === '--' ? -1 : 0;
    if (delta) {
      if (!state.karmaOn(chat.id)) return status();
      const target = await replyMember(tg, chat, message);
      if (!target) return card('Karma', 'Reply to a member’s message in this group to vote.');
      if (target.id === actor.id) return card('Karma', 'You cannot vote for yourself.');
      if (!state.karmaOn(chat.id)) return status();
      return recordVote(state, chat, actor, target, delta, record) ??
        card('Karma score', 'The score is already at its limit.', [
          ['Member', profileMention(target)], ['Score', String(state.karma(chat.id, target.id))],
        ]);
    }
    if (value !== 'on' && value !== 'off') {
      return card('Karma', 'Reply with /karma +1 or /karma -1 to vote. Admins: /karma on or /karma off.');
    }
    const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor }).catch(error => {
      log.debug('Karma admin membership lookup failed', error);
      return null;
    });
    if (!mayManageRules(member?.status)) return card('Karma', 'Only a verified group admin can change this.');
    state.setKarmaOn(chat.id, value === 'on');
    return status();
  }

  // /karmastat [reply]
  if (explicitReply(message)) {
    const target = await replyMember(tg, chat, message);
    if (!target) return card('Karma score', 'Could not verify the member you replied to.');
    const score = state.karma(chat.id, target.id);
    return card('Karma score', `${target.displayName} has ${score} karma.`,
      [['Member', profileMention(target)], ['Score', String(score)]]);
  }
  const top = state.topKarma(chat.id, 10);
  if (!top.length) return card('Karma score', 'Nobody has karma here yet.');
  return { ...card('Karma leaderboard', 'Top members in this group.',
    top.map((entry, index) => [`${index + 1}. ${entry.name || entry.user}`, String(entry.value)])),
    columns: ['MEMBER', 'SCORE'] };
}