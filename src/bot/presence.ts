import { logFailure } from '../log.js';
import { Dispatcher } from '@mtcute/dispatcher';
import { type User } from '@mtcute/node';
import { readBotCommand } from './command-input.js';
import { Blindbeat } from '../modules/blindbeat/game.js';
import { Mixtapes } from '../modules/mixtape/mixtape.js';
import { PresenceDedupe, presenceFromMember, presenceFromMessage, type ChatPresence } from './chat-lifecycle.js';
import { PlaybackAdmissions } from '../playback/admission.js';
import { Rooms } from '../playback/rooms.js';
import { canonicalMusicCommand } from '../modules/music/access.js';
import { beginCommandTrace, markCommandTrace } from '../modules/pampa/diagnostics/runtime-logs.js';
import { type BotClients, group } from './clients.js';
import { type BotReplies } from './replies.js';
import { type PlayerPanels } from './panels.js';
import { type QueueActions } from './queue-actions.js';
import { keepRecent } from './recent.js';

export function registerPresence(deps: {
  absent: Map<number, number>;
  admissions: PlaybackAdmissions;
  assistant: BotClients['assistant'];
  blindbeat: Blindbeat;
  botHandles: BotClients['botHandles'];
  forgetPanel: PlayerPanels['forgetPanel'];
  dispatcher: Dispatcher;
  group: typeof group;
  groupToolCommands: Set<string>;
  hints: Map<number, string>;
  me: User;
  mixtapes: Mixtapes;
  presenceSeen: PresenceDedupe;
  replyAnchors: BotReplies['replyAnchors'];
  rooms: Rooms;
  selections: QueueActions['selections'];
}) {
  const { absent, admissions, assistant, blindbeat, botHandles, dispatcher, forgetPanel, group, groupToolCommands, hints, me, mixtapes, presenceSeen, replyAnchors, rooms, selections } = deps;
  function trackPresence(event: ChatPresence | undefined) {
    if (!event || !presenceSeen.accepts(event)) return;
    if (event.kind === 'added') absent.delete(event.chat.id);
    else {
      const ticket = admissions.get(event.chat.id);
      if (ticket) admissions.cancel(event.chat.id, ticket);
      keepRecent(absent, event.chat.id, event.at, 512);
      forgetPanel(event.chat.id);
      hints.delete(event.chat.id);
      assistant.voice?.invalidateGroup(event.chat.id);
      replyAnchors.leave(event.chat.id);
      try { mixtapes.forget(event.chat.id); }
      catch (error) { logFailure('mixtape', 'Departed group history cleanup failed', error, event.chat.id); }
      void Promise.resolve(blindbeat.leave(event.chat.id)).catch(error => logFailure('playback', 'Blindbeat group cleanup failed', error, event.chat.id));
      for (const [key, selection] of selections) if (selection.group === event.chat.id) selections.delete(key);
      void rooms.leave(event.chat.id).catch(error => logFailure('playback', 'Departed group playback cleanup failed', error, event.chat.id));
    }
  }
  dispatcher.onChatMemberUpdate(update => trackPresence(presenceFromMember(update, me.id)), -4);
  dispatcher.onNewMessage(message => {
    if (!message.isOutgoing && !message.isService && group(message.chat)) {
      const parsed = readBotCommand(message.text, botHandles);
      if (parsed && (canonicalMusicCommand(parsed.word) || groupToolCommands.has(parsed.word) ||
          ['logger', 'update', 'updatestatus', 'test'].includes(parsed.word))) {
        beginCommandTrace(message.raw, parsed.word, parsed.addressed, !!parsed.args);
        if (parsed.word === 'play' || parsed.word === 'vplay') markCommandTrace(message.raw, 'parser-accepted');
      }
    }
    trackPresence(presenceFromMessage(message, me.id));
    replyAnchors.remember(message);
  }, -4);
}
