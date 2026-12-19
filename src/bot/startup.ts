import type { InputPeerLike, User, TelegramClient } from '@mtcute/node';
import { render } from '../ui/telegram-rich.js';
import { startupCard } from '../ui/cards.js';
import type { EmojiPalette } from '../ui/emoji.js';
import { bounded } from './time.js';
import { createLogger } from '../logger.js';

const log = createLogger('startup');

type Identity = Pick<User, 'username' | 'isBot'>;
type LogClient = Pick<TelegramClient, 'getChat' | 'sendRichMessage' | 'sendText'>;

export function startupAnnouncer(tg: LogClient, destination: number | undefined, bot: Identity, assistant: Identity | null,
  palette: EmojiPalette, warn: (message: string, error?: unknown) => void = (message, error) => log.warn(message, error)) {
  let active = false, attempted = false, warned = false;
  let observed: { id: number; peer: InputPeerLike } | undefined;
  const markup = startupCard(bot.username ?? undefined, assistant?.username ?? undefined, !!assistant && !assistant.isBot, palette);
  const announce = async (hint?: { id: number; peer: InputPeerLike }) => {
    if (!destination || attempted || (hint && hint.id !== destination)) return;
    if (active) { if (hint) observed = hint; return; }
    active = true;
    try {
      let peer = hint?.peer;
      if (!peer) {
        try {
          const chat = await bounded(tg.getChat(destination), 7000);
          if (chat.id !== destination || !['group','supergroup','channel'].includes(chat.chatType)) throw new Error('wrong logger');
          peer = chat.inputPeer;
        } catch (error) {
          if (!warned) { warned = true; warn('Startup logger not resolved. Check that the bot can read the configured logger chat.', error); }
          return;
        }
      }
      // After attempting delivery, do not send a second startup card on an
      // ambiguous Telegram error. A peer discovered later can only retry resolution.
      attempted = true;
      const dest = peer;
      await bounded(render(markup, content => tg.sendRichMessage(dest, { content, silent: true, abortSignal: AbortSignal.timeout(8000) }),
        plain => tg.sendText(dest, plain, { silent: true, abortSignal: AbortSignal.timeout(8000) })), 17000);
    } catch (error) { warn('Telegram did not confirm delivery of the startup logger card.', error); }
    finally {
      active = false;
      if (observed && !attempted) {
        const next = observed; observed = undefined;
        queueMicrotask(() => { void announce(next); });
      }
    }
  };
  return announce;
}
