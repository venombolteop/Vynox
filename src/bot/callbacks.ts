import { rpcError } from '../ui/telegram-rich.js';
import { logFailure } from '../log.js';
import { Dispatcher } from '@mtcute/dispatcher';
import { TelegramClient, type Message } from '@mtcute/node';
import { bounded } from './time.js';
import { resolveMixtape } from './resolve-mixtape.js';
import { Blindbeat, blindbeatCallback, blindbeatPlay } from '../modules/blindbeat/game.js';
import { Mixtapes } from '../modules/mixtape/mixtape.js';
import { PlaybackAdmissions, PlaybackPreparationCancelled, waitForAdmission } from '../playback/admission.js';
import { Rooms } from '../playback/rooms.js';
import { isAdmin, mayControl } from '../modules/music/access.js';
import { Updater } from '../modules/update/controller.js';
import { PlaybackLogger } from '../modules/logger/playback.js';
import { Settings } from '../modules/settings/store.js';
import { renderPlayerUi, renderUi as render } from '../ui/telegram-rich.js';
import { currentPanel } from '../ui/player-panel.js';
import { CommandArt } from '../ui/command-art.js';
import { TrackCovers } from '../ui/track-cover.js';
import { info, playerTiming } from '../ui/cards.js';
import { menuCard } from '../ui/menus.js';
import { MenuSessions } from '../modules/menu/sessions.js';
import { markCapturedCommandTrace } from '../modules/pampa/diagnostics/runtime-logs.js';
import { installPampa } from '../modules/pampa/install.js';
import { type BotClients, group, human } from './clients.js';
import { type BotReplies } from './replies.js';
import { type PlayerPanels } from './panels.js';
import { type QueueActions } from './queue-actions.js';
import { type BotMenus } from './menus.js';
import { isControl } from './handlers/music.js';
import { type PresenceState } from './presence-state.js';

export function registerCallbacks(deps: {
  absent: Map<number, number>;
  add: QueueActions['add'];
  admissions: PlaybackAdmissions;
  assistant: BotClients['assistant'];
  blindbeat: Blindbeat;
  blocked: (chatId: number) => boolean;
  busy: Set<number>;
  cfg: BotClients['cfg'];
  commandArt: CommandArt;
  covers: TrackCovers;
  dispatcher: Dispatcher;
  editPanel: BotReplies['editPanel'];
  emoji: BotClients['emoji'];
  group: typeof group;
  human: typeof human;
  know: PresenceState['know'];
  mediaState: BotClients['mediaState'];
  menuContext: BotMenus['menuContext'];
  menus: MenuSessions;
  mixtapes: Mixtapes;
  mountPanel: PlayerPanels['mountPanel'];
  pampa: Awaited<ReturnType<typeof installPampa>>;
  getPanel: PlayerPanels['getPanel'];
  playbackLogger: PlaybackLogger;
  playerCard: BotReplies['playerCard'];
  isRetired: PlayerPanels['isRetired'];
  roomBusy: (chatId: number) => boolean;
  rooms: Rooms;
  selections: QueueActions['selections'];
  settings: Settings;
  shutdown: AbortController;
  tg: TelegramClient;
  updatePanel: PlayerPanels['updatePanel'];
  updater: Updater;
  updates: { requesting: boolean };
}) {
  const { absent, add, admissions, assistant, blindbeat, blocked, busy, cfg, commandArt, covers, dispatcher, editPanel, emoji, group, human, know, mediaState, menuContext, menus, mixtapes, mountPanel, pampa, getPanel, playbackLogger, playerCard, isRetired, roomBusy, rooms, selections, settings, shutdown, tg, updatePanel, updater, updates } = deps;
  dispatcher.onCallbackQuery(query => /^(?:vmnav|vmselect|vmlog|vmmix|vmbb|vm):/.test(query.dataStr ?? ''), query => { void (async () => {
    const chat = query.chat, actor = query.user, data = query.dataStr ?? '';
    const dm = chat.type === 'user' && chat.id === actor.id;
    if (!human(actor) || (!dm && !group(chat))) return;
    const edit = async (content: string) => {
      const art = commandArt.take(chat.id, chat.inputPeer);
      const emit = (richMessage: Parameters<Parameters<typeof renderPlayerUi<Message>>[1]>[0]) => query.editMessage({ richMessage });
      return bounded(group(chat) ? renderPlayerUi(content, emit, art, emoji) :
        render(content, emit, text => query.editMessage({ text }), art, emoji), 14000).catch(error => {
        if (rpcError(error) !== 'MESSAGE_NOT_MODIFIED') logFailure('telegram', 'Playback callback card edit failed', error, chat.id);
        throw error;
      });
    };
    const answer = (text?: string) => bounded(Promise.resolve().then(() => query.answer(text ? { text } : undefined)), 4000).catch(error => logFailure('telegram', 'Callback answer failed', error, chat.id));
    if (data.startsWith('vmlog:')) {
      if (actor.id !== cfg.ownerId) { await answer('Owner only.'); return; }
      const result = await playbackLogger.callback({ chatId: chat.id, actorId: actor.id, messageId: query.messageId },
        data, async markup => { await edit(markup); });
      await answer(result);
      return;
    }
    if (data.startsWith('vmnav:')) {
      const ctx = menuContext(chat, actor);
      const selected = menus.claim(data, { chat: chat.id, actor: actor.id, message: query.messageId, owner: ctx.owner, privateStatus: ctx.privateStatus });
      if (!selected) { await answer('This menu expired, is busy, or belongs to someone else. Open /help.'); return; }
      try {
        void answer();
        if (selected.page === 'grouphelp') await pampa.editHelp(query);
        else await edit(menuCard(selected.page, ctx, emoji, selected.token));
      }
      finally { selected.release(); }
      return;
    }
    if (!group(chat)) return;
    know(chat);
    if (data.startsWith('vmmix:')) {
      if (!await isAdmin(tg, actor, chat)) { await answer('Only a verified group admin can replay this mix.'); return; }
      if (!assistant.online || absent.has(chat.id) || blocked(chat.id) ||
          updates.requesting || await updater.waiting() || updates.requesting || blocked(chat.id)) {
        await answer('Playback is unavailable, busy, or updating.'); return;
      }
      const claim = mixtapes.claim(data, { chatId: chat.id, actorId: actor.id, messageId: query.messageId });
      if (!claim) { await answer('This preview expired, is busy, or belongs to another admin.'); return; }
      const ticket = admissions.begin(chat.id, actor.id);
      if (!ticket) { claim.finish(false); await answer('Another request is loading.'); return; }
      let applied = false;
      busy.add(chat.id);
      void answer('Checking the mix…');
      try {
        const tracks = await waitForAdmission(ticket,
          () => resolveMixtape(claim.mix.tracks.map(track => track.id), url => mediaState.current.search(url), ticket.signal));
        if (!tracks.length) { await edit(info('Mixtape unavailable', 'No tracks from this mix could be verified. Open the share code to try again.', emoji)); return; }
        if (absent.has(chat.id) || updates.requesting || await updater.waiting() || updates.requesting ||
            !await isAdmin(tg, actor, chat) || absent.has(chat.id) || shutdown.signal.aborted) return;
        // A failed first stream can still leave the submitted tracks in the queue.
        ticket.signal.throwIfAborted();
        applied = true;
        const before = rooms.view(chat.id);
        const next = await add(chat.id, actor, tracks, false, undefined, ticket.signal);
        if (next.current && next.run !== before.run) {
          mountPanel(chat, query.messageId);
          updatePanel(chat.id, next);
        } else {
          updatePanel(chat.id, next);
          const skipped = claim.mix.tracks.length - tracks.length;
          await edit(info('Mixtape queued', tracks.length + ' tracks added.' + (skipped ? ' ' + skipped + ' unavailable.' : ''), emoji));
        }
      } catch (error) {
        if (!(error instanceof PlaybackPreparationCancelled)) logFailure('playback', 'Mixtape replay failed', error, chat.id);
        await edit(error instanceof PlaybackPreparationCancelled
          ? info('Mixtape cancelled', 'This attempt will not add more tracks.', emoji)
          : info('Mixtape not confirmed', 'Check /queue before trying the share code again.', emoji)).catch(() => {});
      } finally {
        claim.finish(applied);
        admissions.finish(chat.id, ticket);
        busy.delete(chat.id);
      }
      return;
    }
    if (data.startsWith(blindbeatCallback)) {
      if (absent.has(chat.id)) return;
      const member = await bounded(tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }), 6000).catch(error => { logFailure('telegram', 'Group member lookup failed', error, chat.id); return null; });
      if (!member || !(['member', 'admin', 'creator'].includes(member.status) ||
        (member.status === 'restricted' && member.isMember))) { await answer('Only verified group members can join this round.'); return; }
      const play = blindbeatPlay(data);
      if (play && settings.mode(chat.id) === 'admins' && member.status !== 'admin' && member.status !== 'creator') {
        await answer('Only group admins can queue the full track.'); return;
      }
      if (play && rooms.previewing(chat.id)) { await answer('Wait for the mystery clip to finish.'); return; }
      if (play && (!assistant.online || absent.has(chat.id) || blocked(chat.id) ||
          updates.requesting || await updater.waiting() || updates.requesting || blocked(chat.id))) {
        await answer('Playback is unavailable, busy, or updating.'); return;
      }
      if (play) busy.add(chat.id);
      try {
        const result = await blindbeat.answer(chat.id, actor.id, query.messageId, data);
        await answer(result.notice);
        if (play && result.play && !absent.has(chat.id) && !shutdown.signal.aborted && !updates.requesting) {
          const before = rooms.view(chat.id);
          const next = await add(chat.id, actor, [result.play]);
          const started = next.current && next.run !== before.run;
          if (started) mountPanel(chat, query.messageId);
          updatePanel(chat.id, next);
          if (!started) await edit(info('Blindbeat track queued', 'The full track was added to this group’s queue.', emoji));
        }
      } catch (error) { logFailure('playback', 'Button playback failed', error, chat.id); await edit(info('Playback not confirmed', 'Check /queue before retrying.', emoji)).catch(() => {}); }
      finally { if (play) busy.delete(chat.id); }
      return;
    }
    const pick = /^vmselect:([a-f0-9]{16}):([0-4])$/.exec(data);
    if (pick) {
      if (!assistant.online) { await answer('Playback assistant is offline. See /ping.'); return; }
      const entry = selections.get(pick[1]!);
      const track = entry?.tracks[Number(pick[2])];
      if (!entry || !track || entry.group !== chat.id || entry.messageId !== query.messageId ||
          entry.actor !== actor.id || entry.expires <= Date.now()) { await answer('This selection is not available to you.'); return; }
      if (settings.mode(chat.id) === 'admins' && !await isAdmin(tg, actor, chat)) {
        await answer('Only group admins can queue tracks.'); return;
      }
      if (selections.get(pick[1]!) !== entry || entry.expires <= Date.now()) {
        await answer('This selection expired.'); return;
      }
      if (updates.requesting || await updater.waiting() || updates.requesting) { await answer('The host update is pending.'); return; }
      if (selections.get(pick[1]!) !== entry || entry.expires <= Date.now()) { await answer('This selection expired.'); return; }
      if (blocked(chat.id)) { await answer('Another request is loading.'); return; }
      busy.add(chat.id); selections.delete(pick[1]!);
      try {
        void answer('Adding track…');
        const before = rooms.view(chat.id);
        markCapturedCommandTrace(entry.command, 'selection-picked');
        const v = await add(chat.id, actor, [track], entry.logPlay, entry.trace, undefined, entry.command);
        if (v.current && v.run !== before.run) {
          mountPanel(chat, query.messageId);
          updatePanel(chat.id, v);
        } else {
          updatePanel(chat.id, v);
          await edit(playerCard(rooms.view(chat.id), emoji, true)).catch(() => {});
        }
      } catch (error) {
        if (!(error instanceof PlaybackPreparationCancelled)) logFailure('playback', 'Selected track failed', error, chat.id);
        await edit(error instanceof PlaybackPreparationCancelled
          ? info('Playback cancelled', 'The requester or an admin ended this attempt.', emoji)
          : info('Playback unavailable', 'Check /now before retrying. Ref: ' + entry.trace.reference, emoji)).catch(() => {});
      } finally { busy.delete(chat.id); }
      return;
    }
    const match = /^vm:([a-f0-9]{16}):(progress|queue|now|pause|resume|skip|stop)$/.exec(data);
    const existing = rooms.view(chat.id);
    if (!match || isRetired(chat.id, query.messageId) || existing.run !== match[1] || !existing.current) { await answer('This player is no longer active.'); return; }
    const op = match[2]!;
    if (op === 'progress') { await answer(playerTiming(existing).notice); return; }
    if (!isControl(op)) {
      const panel = getPanel(chat.id);
      void answer();
      const latest = rooms.view(chat.id);
      if (latest.run !== match[1]) return;
      if (panel?.id === query.messageId) {
        panel.queue = op === 'queue';
        updatePanel(chat.id, latest);
      } else {
        const target = await currentPanel(latest, () => rooms.view(chat.id),
          track => covers.get(chat.id, chat.inputPeer, track), op === 'queue');
        if (target)
          await editPanel(chat.id, chat.inputPeer, query.messageId, playerCard(target.view, emoji, op === 'queue'), target.photo, true).catch(() => {});
      }
      return;
    }
    if (!await mayControl(tg, actor, chat, existing.current.requestedBy)) { await answer('Only admins or the requester can control this track.'); return; }
    if (roomBusy(chat.id)) { await answer('One music action at a time in this group.'); return; }
    busy.add(chat.id);
    void answer();
    try {
      if (await rooms.control(chat.id, op, match[1]) && getPanel(chat.id)?.id !== query.messageId) {
        const target = await currentPanel(rooms.view(chat.id), () => rooms.view(chat.id),
          track => covers.get(chat.id, chat.inputPeer, track));
        if (target && getPanel(chat.id)?.id !== query.messageId)
          await editPanel(chat.id, chat.inputPeer, query.messageId, playerCard(target.view, emoji), target.photo, true).catch(() => {});
      }
    } catch (error) { logFailure('playback', 'Button control failed: ' + op, error, chat.id); await edit(info('Control not completed', 'Use /now to check the current stream.', emoji)).catch(() => {}); }
    finally { busy.delete(chat.id); }
  })().catch(error => logFailure('telegram', 'Playback button failed', error, query.chat.id)); });
}
