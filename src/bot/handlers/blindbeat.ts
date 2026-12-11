import { CommandDeliveryError } from '../replies.js';
import { logMediaFailure } from '../../media/failure.js';
import { logFailure } from '../../log.js';
import { TelegramClient, type Chat, type Message, type User } from '@mtcute/node';
import { Blindbeat } from '../../modules/blindbeat/game.js';
import { findBlindbeatTracks } from '../../modules/blindbeat/lookup.js';
import { Rooms } from '../../playback/rooms.js';
import { isAdmin } from '../../modules/music/access.js';
import { Updater } from '../../modules/update/controller.js';
import { info } from '../../ui/cards.js';
import { type BotClients } from '../clients.js';
import { type BotReplies } from '../replies.js';
import { type PresenceState } from '../presence-state.js';

export function createBlindbeatHandler(deps: {
  absent: Map<number, number>;
  assistant: BotClients['assistant'];
  blindbeat: Blindbeat;
  blocked: (chatId: number) => boolean;
  busy: Set<number>;
  commandReply: BotReplies['commandReply'];
  editPanel: BotReplies['editPanel'];
  emoji: BotClients['emoji'];
  know: PresenceState['know'];
  mediaState: BotClients['mediaState'];
  rooms: Rooms;
  shutdown: AbortController;
  tg: TelegramClient;
  updater: Updater;
  updates: { requesting: boolean };
}) {
  const { absent, assistant, blindbeat, blocked, busy, commandReply, editPanel, emoji, know, mediaState, rooms, shutdown, tg, updater, updates } = deps;
  let blindbeatLookups = 0;
  async function startBlindbeat(m: Message, chat: Chat, actor: User, args: string) {
    const response = commandReply(m);
    const say = (body: string) => response.reply(info('Blindbeat', body, emoji));
    if (!assistant.online) { await say('The playback assistant is offline. See /ping.'); return; }
    if (args.length > 100 || /(?:https?:|tg:|www\.)/i.test(args)) { await say('Use a short genre or song search, not a URL.'); return; }
    if (!await isAdmin(tg, actor, chat)) { await say('Only a verified group admin can start a round.'); return; }
    if (absent.has(chat.id)) return;
    if (updates.requesting || await updater.waiting() || updates.requesting) { await say('An update is pending. Try after restart.'); return; }
    const v = rooms.view(chat.id);
    if (blocked(chat.id) || v.current || v.interrupted || v.pending.length) {
      await say('Start a round when this group’s player and queue are idle.'); return;
    }
    if (blindbeatLookups >= 4) { await say('Too many Blindbeat lookups are running. Try again in a moment.'); return; }
    busy.add(chat.id);
    try {
      know(chat);
      blindbeatLookups++;
      let tracks;
      try { tracks = await findBlindbeatTracks(args, (query, limit) => mediaState.current.search(query, limit), shutdown.signal); }
      catch (error) { logMediaFailure('Blindbeat lookup failed', error, chat.id); await say('The YouTube provider did not answer the Blindbeat search. Try again shortly.'); return; }
      finally { blindbeatLookups--; }
      if (shutdown.signal.aborted || absent.has(chat.id) || updates.requesting || await updater.waiting() || updates.requesting) return;
      if (!await isAdmin(tg, actor, chat) || absent.has(chat.id) || shutdown.signal.aborted || updates.requesting) return;
      const message = await blindbeat.start(chat.id, tracks, {
        send: async markup => (await response.reply(markup)).id,
        edit: (id, markup) => editPanel(chat.id, chat.inputPeer, id, markup),
      });
      if (message) await say(message);
      await response.finish();
    } catch (error) {
      logFailure('playback', 'Blindbeat setup failed', error instanceof CommandDeliveryError ? error.failure : error, chat.id);
      await say('Could not prepare a round. Check the YouTube provider and open a group Voice Chat.');
      await response.finish();
    } finally { busy.delete(chat.id); }
  }
  return startBlindbeat;
}
