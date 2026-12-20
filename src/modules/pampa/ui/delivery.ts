// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { Message } from '@mtcute/node';

/** Telegram uses the reply header for forum routing even without a reply to a message. */
export function explicitReply(message: Pick<Message, 'replyToMessage'>) {
  const reply = message.replyToMessage;
  return reply?.isForumTopic && reply.id === reply.threadId ? null : reply;
}

export type Mode = 'dm' | 'group';
type ChatKind = { type: 'user'; isBot: boolean } | { type: 'chat'; chatType: string };
export type Reply = { replyTo: number; mustReply: true; threadId?: number };

export function chatMode(chat: ChatKind): Mode | null {
  if (chat.type === 'user') return chat.isBot ? null : 'dm';
  return /^(group|supergroup|gigagroup|community)$/.test(chat.chatType) ? 'group' : null;
}

export function commandTarget(mode: Mode, messageId: number, threadId?: number): Reply {
  return replyTarget(messageId, mode === 'group' ? threadId : undefined);
}

function replyTarget(messageId: number, threadId?: number): Reply {
  return { replyTo: messageId, mustReply: true, ...(threadId && threadId !== 1 && threadId !== messageId ? { threadId } : {}) };
}

/** Drop concurrent taps and bound the number of retained cooldown entries. */
export class TapGuard {
  private readonly active = new Set<number>();
  private readonly last = new Map<number, number>();
  constructor(private readonly clock = Date.now) {}
  tryEnter(chatId: number) {
    const now = this.clock();
    if (this.active.size >= 256 || this.active.has(chatId) ||
        now < (this.last.get(chatId) ?? -Infinity) + 1100) return false;
    this.active.add(chatId);
    this.remember(this.last, chatId, now);
    return true;
  }
  leave(chatId: number) {
    this.active.delete(chatId);
  }
  private remember<K>(map: Map<K, number>, key: K, now: number) {
    map.delete(key);
    map.set(key, now);
    if (map.size > 2048) map.delete(map.keys().next().value!);
  }
}
