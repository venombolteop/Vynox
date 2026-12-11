import type { Dispatcher, MessageContext, PropagationAction } from '@mtcute/dispatcher';
import { readBotCommand } from './command-input.js';

type Input = NonNullable<ReturnType<typeof readBotCommand>>;
const ownerGroup = -2;

/** Use a dispatcher filter, not a guard in an unfiltered handler. mtcute only
 * runs the first matching handler in a group unless it explicitly continues. */
export function bindOwnerCommand(dispatcher: Pick<Dispatcher, 'onNewMessage'>, handles: readonly string[],
  words: readonly ('logger' | 'update' | 'updatestatus' | 'test')[],
  handler: (message: MessageContext, input: Input) => void | PropagationAction) {
  const match = (message: MessageContext) => {
    if (message.isOutgoing || message.isService ||
        message.chat.type === 'chat' && message.chat.chatType === 'channel') return;
    const input = readBotCommand(message.text, handles);
    return input && words.some(word => word === input.word) ? input : undefined;
  };
  dispatcher.onNewMessage(message => !!match(message), message => {
    const input = match(message);
    if (input) return handler(message, input);
  }, ownerGroup);
}
