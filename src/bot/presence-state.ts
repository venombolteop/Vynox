import { type Chat } from '@mtcute/node';
import { PresenceDedupe } from './chat-lifecycle.js';
import { keepRecent } from './recent.js';

export function createPresenceState() {
  const hints = new Map<number, string>();
  const know = (chat: Chat) => {
    if (chat.username && /^[a-z][a-z0-9_]{2,31}$/i.test(chat.username)) keepRecent(hints, chat.id, '@' + chat.username);
  };
  const presenceSeen = new PresenceDedupe();
  const absent = new Map<number, number>();
  return { hints, know, presenceSeen, absent };
}

export type PresenceState = ReturnType<typeof createPresenceState>;
