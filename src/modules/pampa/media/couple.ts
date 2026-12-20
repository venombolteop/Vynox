// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { Chat, ChatMember, Message, TelegramClient, User } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import type { GroupState } from '../community/group-state.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-couple');

export const coupleCommands = ['couple', 'couples', 'shipping'] as const;
export type CoupleCommand = typeof coupleCommands[number];

type Client = Pick<TelegramClient, 'getChatMembers'>;

function utcDate(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

/** Pure picker so tests can inject randomness. */
export function pickCouple(members: readonly User[], rand: () => number = Math.random): [string, string] | null {
  const humans = members.filter(member => member && !member.isBot && !member.isDeleted);
  if (humans.length < 2) return null;
  const first = humans[Math.floor(rand() * humans.length)]!;
  const rest = humans.filter(member => member.id !== first.id);
  const second = rest[Math.floor(rand() * rest.length)]!;
  return [first.displayName, second.displayName];
}

function memberUser(member: ChatMember): User | null {
  return member.user && !member.user.isBot && !member.user.isDeleted ? member.user : null;
}

/** Couple of the day: one deterministic pair per group per UTC day. */
export async function coupleCommand(tg: Client, state: GroupState, chat: Chat,
  _message: Message, _command: CoupleCommand): Promise<View> {
  const today = utcDate();
  const cached = state.couple(chat.id);
  if (cached && cached.date === today && cached.names.length === 2) {
    return view(cached.names[0]!, cached.names[1]!, today);
  }
  const members = await tg.getChatMembers(chat.inputPeer, { type: 'recent', limit: 50 })
    .catch(error => {
      log.warn('Couple member list lookup failed', error);
      return [] as ChatMember[];
    });
  const picked = pickCouple(members.map(memberUser).filter((user): user is User => user !== null));
  if (!picked) {
    return { title: 'Couple of the day', quote: 'Need more humans.', icon: 'guide', iconEmoji: '💗',
      lines: ['Not enough active human members to pick a couple yet.'] };
  }
  state.saveCouple(chat.id, today, picked);
  return view(picked[0], picked[1], today);
}

function view(a: string, b: string, date: string): View {
  return {
    title: 'Couple of the day', quote: 'Fresh pair, every midnight UTC.', icon: 'guide', iconEmoji: '💗',
    featuredIsData: true, featured: `💗 ${a} × ${b}`,
    rows: [['Date', date], ['Couple', `${a} + ${b}`]],
    lines: ['The pair stays the same for the whole day. Come back tomorrow.'],
  };
}
