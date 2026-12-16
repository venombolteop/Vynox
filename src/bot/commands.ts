import { logFailure } from '../log.js';
import { Dispatcher } from '@mtcute/dispatcher';
import { commandContext, mayReadPrivateStatus } from '../config/scope.js';
import { readBotCommand } from './command-input.js';
import { canonicalMusicCommand } from '../modules/music/access.js';
import { DmStartLogger } from '../modules/logger/dm-start.js';
import { botHealth } from '../ui/replies.js';
import { info } from '../ui/cards.js';
import { helpForInput, type MenuContext } from '../ui/menus.js';
import { markCommandTrace, rememberPlaybackDetail, reportDiagnostic } from '../modules/pampa/diagnostics/runtime-logs.js';
import { type BotClients, group, human } from './clients.js';
import { type BotReplies, CommandDeliveryError, recordCommandDeliveryFailure } from './replies.js';
import { type BotMenus } from './menus.js';
import { createMusicHandler } from './handlers/music.js';
import { createBrowseHandler, isPreview } from './handlers/browse.js';
import { createMixtapeHandler } from './handlers/mixtape.js';
import { createBlindbeatHandler } from './handlers/blindbeat.js';
import { type PresenceState } from './presence-state.js';

export function registerMusicCommands(deps: {
  absent: Map<number, number>;
  assistant: BotClients['assistant'];
  boot: number;
  botHandles: BotClients['botHandles'];
  browse: ReturnType<typeof createBrowseHandler>;
  cfg: BotClients['cfg'];
  commandReply: BotReplies['commandReply'];
  dispatcher: Dispatcher;
  dmStarts: DmStartLogger;
  emoji: BotClients['emoji'];
  group: typeof group;
  handle: ReturnType<typeof createMusicHandler>;
  human: typeof human;
  know: PresenceState['know'];
  send: BotReplies['send'];
  sendMenu: BotMenus['sendMenu'];
  showMixtape: ReturnType<typeof createMixtapeHandler>;
  startBlindbeat: ReturnType<typeof createBlindbeatHandler>;
}) {
  const { absent, assistant, boot, botHandles, browse, cfg, commandReply, dispatcher, dmStarts, emoji, group, handle, human, know, send, sendMenu, showMixtape, startBlindbeat } = deps;
  dispatcher.onNewMessage(m => {
    if (m.isOutgoing || m.isService) return;
    const input = readBotCommand(m.text, botHandles);
    const name = input && canonicalMusicCommand(input.word);
    if (!input || !name) return;
    const parsed = { name, args: input.args };
    const chat = m.chat;
    const actor = chat.type === 'chat' && chat.chatType === 'channel' ? undefined : m.sender;
    const inGroup = group(chat);
    if (inGroup) {
      markCommandTrace(m.raw, 'music');
      if (name === 'play' || name === 'vplay') rememberPlaybackDetail(m.raw, { chatId: chat.id,
        ...(actor?.type === 'user' && human(actor) ? { userId: actor.id } : {}), songQuery: input.args });
    }
    if (inGroup && actor?.type === 'chat' && actor.id === chat.id && parsed.name !== 'status') {
      markCommandTrace(m.raw, 'sender-blocked');
      reportDiagnostic('music-anonymous-sender');
      void send(m, info('Send as yourself', 'Switch from the group identity to your personal account, then try the command again.', emoji))
        .catch(error => recordCommandDeliveryFailure(error, m.chat.id));
      return;
    }
    const scope = commandContext(chat, actor);
    if (!scope) { markCommandTrace(m.raw, 'sender-blocked'); return; }
    if (parsed.name === 'status' && !mayReadPrivateStatus(chat, actor, cfg.ownerId)) {
      markCommandTrace(m.raw, 'owner-only');
      return;
    }
    const quiet = (error: unknown) => logFailure('telegram', 'Command delivery failed', error instanceof CommandDeliveryError ? error.failure : error, m.chat.id);
    if (scope === 'channel') {
      const ctx: MenuContext = { assistantOnline: assistant.online, mediaConfigured: false, owner: false, inGroup: false };
      if (parsed.name === 'help') void send(m, helpForInput(emoji, ctx, parsed.args)).catch(quiet);
      else if (parsed.name === 'ping') void send(m, botHealth(emoji, assistant.online, (performance.now() - boot) / 1000)).catch(quiet);
      else if (isPreview(parsed.name)) void browse(m, parsed.name, parsed.args).catch(quiet);
      else void send(m, info('Channel commands', 'Use /search, /playlist, /help or /ping here. Playback and group controls need a group Voice Chat.', emoji)).catch(quiet);
      return;
    }
    if (!actor || !human(actor)) { markCommandTrace(m.raw, 'sender-blocked'); return; }
    const literalStart = parsed.name === 'start' && /^\/start(?:@[a-z0-9_]+)?(?:\s|$)/i.test(m.text.trim());
    if (literalStart && scope === 'dm') {
      dmStarts.record({ user: actor, at: m.date.getTime(), withArgument: !!parsed.args });
    }
    if (parsed.name === 'mixtape' || (literalStart && /^mix_/i.test(parsed.args))) {
      void showMixtape(m, actor, parsed.args).catch(quiet);
      return;
    }
    if (parsed.name === 'blindbeat') {
      if (group(chat)) void startBlindbeat(m, chat, actor, parsed.args).catch(quiet);
      else void send(m, info('Blindbeat', 'Run /blindbeat in a group with an idle Voice Chat.', emoji)).catch(quiet);
      return;
    }
    if (parsed.name === 'start' || parsed.name === 'help' || parsed.name === 'status') {
      void sendMenu(m, actor, parsed.name, parsed.args).catch(quiet);
      return;
    }
    if (!group(chat)) {
      if (isPreview(parsed.name)) { void browse(m, parsed.name, parsed.args).catch(quiet); return; }
      const card = parsed.name === 'ping' ? botHealth(emoji, assistant.online, (performance.now() - boot) / 1000) :
        info('Voice Chat', 'Use /search here. For playback controls and queue, run this command in the group with the active Voice Chat.', emoji);
      void send(m, card).catch(quiet);
      return;
    }
    const leftAt = absent.get(chat.id);
    if (leftAt !== undefined) {
      if (!chat.isMember || m.date.getTime() <= leftAt) {
        markCommandTrace(m.raw, 'membership-blocked');
        return;
      }
      absent.delete(chat.id);
    }
    know(chat);
    const response = commandReply(m, name === 'play' || name === 'vplay' || name === 'end');
    void handle(m, chat, actor, parsed.name, parsed.args, response.reply).then(response.finish).catch((error: unknown) => {
      // The send may already have reached Telegram. Don't post another card.
      if (error instanceof CommandDeliveryError) return;
      markCommandTrace(m.raw, 'handler-failed', error);
      reportDiagnostic('music-command-failed');
      logFailure('bot', 'Music command handler failed: ' + parsed.name, error, chat.id);
      return send(m, info('Request not completed', 'Check /now before retrying.', emoji)).catch(error => recordCommandDeliveryFailure(error, m.chat.id));
    });
  });
}
