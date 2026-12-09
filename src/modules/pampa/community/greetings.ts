// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { View } from '../ui/cards.js';
import { greetingText } from './community.js';
import type { Greeting } from './community.js';

const MAX_EVENT_AGE = 120_000;
const DUPLICATE_WINDOW = 10_000;
export function freshGreetingEvent(date: Date, now = Date.now()) {
  const age = now - date.getTime();
  return age >= -10_000 && age <= MAX_EVENT_AGE;
}

export function greetingForService(type: string): Greeting | null {
  return type === 'user_left' ? 'goodbye' : null;
}

export function greetingForMember(type: string): Greeting | null {
  return type === 'left' ? 'goodbye' : null;
}

export type GreetingMember = { id: number; firstName: string; isBot: boolean; isDeleted: boolean };

export class GreetingDedupe {
  private readonly recent = new Map<string, number>();

  accept(chat: number, kind: Greeting, date: Date, users: readonly GreetingMember[]) {
    const eventTime = date.getTime();
    return users.filter((user) => {
      if (user.isBot || user.isDeleted) return false;
      const key = `${chat}:${kind}:${user.id}`;
      const previous = this.recent.get(key);
      // An update and a service message can both describe the same human's departure.
      if (previous !== undefined && eventTime <= previous + DUPLICATE_WINDOW) return false;
      this.recent.delete(key);
      this.recent.set(key, eventTime);
      if (this.recent.size > 2048) this.recent.delete(this.recent.keys().next().value!);
      return true;
    });
  }
}

export function liveGreetingCard(kind: Greeting, template: string | undefined, names: string, group: string): View {
  const text = greetingText(kind, template, names, group);
  return { title: 'Goodbye',
    quote: 'See you around.',
    linesAreData: true, lines: text.split('\n').filter((line) => line.trim()), icon: 'guide', iconEmoji: '👋' };
}
