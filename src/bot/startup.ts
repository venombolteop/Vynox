import { readFile } from 'node:fs/promises';
import type { TelegramClient } from '@mtcute/node';
import { prettyOs } from '../modules/pampa/diagnostics/sysinfo.js';
import { renderUi as render } from '../ui/telegram-rich.js';
import { startupCard, startupStatus, type StartupDetails, type StartupIdentity } from '../ui/startup-card.js';
import type { EmojiPalette } from '../ui/emoji.js';
import { bounded } from './time.js';

type LogClient = Pick<TelegramClient, 'getFullChat' | 'sendRichMessage' | 'sendText'>;

async function versionOf(packageName: '@mtcute/node' | 'ntgcalls') {
  try {
    const file = new URL('./package.json', import.meta.resolve(packageName));
    const { version } = JSON.parse(await readFile(file, 'utf8')) as { version?: unknown };
    if (typeof version === 'string' && /^\d+\.\d+\.\d+(?:[-+][\w.-]{1,48})?$/.test(version)) return version;
  } catch { /* diagnostics must not block boot */ }
  return 'unknown';
}

async function runtimeInfo() {
  const [platform, mtcute, ntgcalls] = await Promise.all([prettyOs(), versionOf('@mtcute/node'), versionOf('ntgcalls')]);
  return { platform, node: process.version, mtcute, ntgcalls };
}

export function startupAnnouncer(tg: LogClient, destination: number | undefined, bot: StartupIdentity,
  assistant: StartupIdentity | null, palette: EmojiPalette, details: StartupDetails,
  warn: (message: string) => void = console.warn) {
  let active = false, attempted = false, warned = false, observed = false;
  const announce = async (hint?: number) => {
    if (!destination || !Number.isSafeInteger(destination) || destination >= 0 || attempted ||
        (hint !== undefined && hint !== destination)) return;
    if (active) { if (hint !== undefined) observed = true; return; }
    active = true;
    try {
      let chat;
      try {
        chat = await bounded(tg.getFullChat(destination), 7000);
        if (chat.id !== destination || !chat.isMember || chat.isMin ||
            !['group', 'supergroup', 'channel'].includes(chat.chatType) ||
            (chat.chatType === 'channel' && !chat.isCreator && !chat.adminRights?.postMessages))
          throw new Error('wrong or inaccessible logger');
      } catch {
        if (!warned) { warned = true; warn('Startup logger not resolved. Check that the bot can post in the configured logger chat.'); }
        return;
      }
      // Public and linked chats only get status. A message event can wake peer
      // resolution, but cannot bypass verification or supply a different target.
      const privateLogger = chat.full && !chat.username && !chat.usernames?.some(name => name.active) &&
        !('linkedChatId' in chat.full && chat.full.linkedChatId) &&
        !('hasLink' in chat.raw && chat.raw.hasLink);
      const markup = privateLogger ? startupCard(bot, assistant, details, await runtimeInfo(), palette)
        : startupStatus(!!assistant && !assistant.isBot, palette);
      // Never resend after an ambiguous Telegram response.
      attempted = true;
      await bounded(render(markup, content => tg.sendRichMessage(chat.inputPeer,
        { content, silent: true, abortSignal: AbortSignal.timeout(8000) }), plain => tg.sendText(chat.inputPeer,
        plain, { silent: true, abortSignal: AbortSignal.timeout(8000) }), undefined, palette), 17000);
    } catch { warn('Telegram did not confirm delivery of the startup logger card.'); }
    finally {
      active = false;
      if (observed && !attempted) {
        observed = false;
        queueMicrotask(() => { void announce(destination); });
      }
    }
  };
  return announce;
}
