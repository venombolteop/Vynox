import { CommandDeliveryError } from './replies.js';
import { logFailure } from '../log.js';
import { homeCard, helpForInput, statusCard, type MenuContext } from '../ui/menus.js';
import { type Chat, type Message, type User } from '@mtcute/node';
import { mayReadPrivateStatus } from '../config/scope.js';
import { MenuSessions } from '../modules/menu/sessions.js';
import { installPampa, pampaCommands } from '../modules/pampa/install.js';
import { type BotClients, group } from './clients.js';
import { type BotReplies } from './replies.js';
import { type BotStores } from './stores.js';

export function createBotMenus(deps: {
  assistant: BotClients['assistant'];
  cfg: BotClients['cfg'];
  commandReply: BotReplies['commandReply'];
  emoji: BotClients['emoji'];
  group: typeof group;
  me: User;
  mediaStatus: BotStores['mediaStatus'];
  menus: MenuSessions;
  pampa: Awaited<ReturnType<typeof installPampa>>;
}) {
  const { assistant, cfg, commandReply, emoji, group, me, mediaStatus, menus, pampa } = deps;
  function menuContext(chat: Chat | User, actor: User): MenuContext {
    const inGroup = group(chat);
    const privateStatus = mayReadPrivateStatus(chat, actor, cfg.ownerId);
    return { inGroup, privateStatus, owner: actor.id === cfg.ownerId, botUsername: me.username ?? undefined, assistantOnline: assistant.online,
      welcome: { actor, bot: me, links: cfg.welcome },
      ...(privateStatus ? { ...mediaStatus(), groupPrivacy: !me.isBotWithHistory } : { mediaConfigured: false }) };
  }
  async function sendMenu(m: Message, actor: User, action: 'start' | 'help' | 'status', arg: string) {
    if (action === 'status' && !mayReadPrivateStatus(m.chat, actor, cfg.ownerId)) return;
    const groupCommand = arg.trim().replace(/^\//, '').toLowerCase();
    if (action === 'help' && pampaCommands.some(command => command === groupCommand)) {
      await pampa.sendHelp(m, groupCommand).catch(error => logFailure('telegram', 'Group help delivery failed', error, m.chat.id));
      return;
    }
    const token = menus.open(m.chat.id, actor.id);
    const ctx = menuContext(m.chat, actor);
    const markup = action === 'start' ? homeCard(ctx, emoji, token) :
      action === 'status' ? statusCard(ctx, emoji, token) : helpForInput(emoji, ctx, arg, token);
    const response = commandReply(m);
    try {
      const sent = await response.reply(markup);
      menus.bind(token, sent.id);
      await response.finish();
    }
    catch (error) { menus.discard(token); logFailure('telegram', 'Music menu delivery failed', error instanceof CommandDeliveryError ? error.failure : error, m.chat.id); }
  }
  return { menuContext, sendMenu };
}

export type BotMenus = ReturnType<typeof createBotMenus>;
