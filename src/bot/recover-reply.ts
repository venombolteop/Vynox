import type { InputPeerLike, Message, TelegramClient } from '@mtcute/node';
import { replyScope, type ReplyAnchors } from './reply-anchors.js';
import { bounded } from './time.js';

type ReadClient = Pick<TelegramClient, 'getMessages'>;
export type RecoveryContext = { chatId: number; peer: InputPeerLike; scope?: number; command: number; explicit?: number };
const validId = (id: number) => Number.isSafeInteger(id) && id > 0;

export function replyThreadId(scope: number | undefined, target: number) {
  return scope && scope > 1 && scope !== target ? scope : undefined;
}
export function explicitSameChatTarget(message: Pick<Message, 'replyToMessage'>) {
  const reply = message.replyToMessage;
  return reply?.origin === 'same_chat' && !reply.isScheduled ? reply.id ?? undefined : undefined;
}

export async function recoverGroupReply(tg: ReadClient, anchors: ReplyAnchors, context: RecoveryContext,
  attempted: readonly number[], signal?: AbortSignal): Promise<readonly number[]> {
  const { chatId, peer, scope, command, explicit } = context;
  if (scope === undefined || !validId(command) || !Number.isSafeInteger(chatId) || chatId >= 0 || signal?.aborted) return [];
  // A channel/supergroup uses IDs scoped to that chat. Never probe adjacent
  // basic-group/DM message IDs, which can belong to another conversation.
  const channelScoped = typeof peer === 'object' && peer !== null && '_'
    in peer && (peer._ === 'inputPeerChannel' || peer._ === 'inputPeerChannelFromMessage');
  const known = [
    ...(explicit !== undefined ? [explicit] : []),
    ...(channelScoped && scope > 1 ? [scope] : []),
    ...(channelScoped ? Array.from({ length: 7 }, (_, i) => command - i - 1) : []),
  ];
  const ids = [...new Set(known)].filter(id => validId(id) && id !== command && !attempted.includes(id));
  if (ids.length) {
    const rows = await bounded(tg.getMessages(peer, ids), 1800).catch(() => []);
    if (signal?.aborted) return [];
    const eligible = new Set(rows.filter(message => {
      if (!message || !ids.includes(message.id) || message.chat.id !== chatId || message.isScheduled) return false;
      if (message.isService) {
        const raw = message.raw;
        return channelScoped && scope > 1 && message.id === scope && raw._ === 'messageService' &&
          raw.action._ === 'messageActionTopicCreate';
      }
      return replyScope(message) === scope;
    }).map(message => message!.id));
    const verified = ids.filter(id => eligible.has(id)).slice(0, 2);
    if (verified.length) return verified;
  }
  const newest = await anchors.waitFor(chatId, scope, [command, ...attempted], 1000, signal);
  return newest !== undefined ? [newest] : [];
}
