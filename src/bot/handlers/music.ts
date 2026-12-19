import { isVerifiedGroupMember, publicPlaybackStartError } from '../../modules/music/access.js';
import { logMediaFailure } from '../../media/failure.js';
import { logFailure } from '../../log.js';
import { randomBytes } from 'node:crypto';
import { TelegramClient, type Chat, type Message, type User } from '@mtcute/node';
import { bounded } from '../time.js';
import { preparingControl } from '../preparing-controls.js';
import { lookupWithReceipt } from '../lookup-receipt.js';
import { replyScope } from '../reply-anchors.js';
import { mediaDiagnostic } from '../../media/failure.js';
import { Media } from '../../media/provider.js';
import { playbackMaxSeconds } from '../../media/limits.js';
import { requestSource } from '../../media/platforms/catalogs.js';
import { isTelegramPostInput, telegramLinkTrack, telegramTrack } from '../../media/platforms/telegram.js';
import { PlaybackAdmissions, PlaybackPreparationCancelled, waitForAdmission } from '../../playback/admission.js';
import { Rooms, type PlayView, type Track, type Operation } from '../../playback/rooms.js';
import { isAdmin, mayControl, seekSeconds, type MusicCommand } from '../../modules/music/access.js';
import { Updater } from '../../modules/update/controller.js';
import { PlaybackLogger } from '../../modules/logger/playback.js';
import { Settings } from '../../modules/settings/store.js';
import { currentLyrics } from '../../modules/lyrics/view.js';
import { actionReceipt, botHealth, loopStatus, requestMode, voteReceipt } from '../../ui/replies.js';
import { info, searchCard } from '../../ui/cards.js';
import { captureCommandTrace, markCommandTrace, playbackTrace, rememberPlaybackDetail, reportPlaybackFailure } from '../../modules/pampa/diagnostics/runtime-logs.js';
import { type BotClients } from '../clients.js';
import { type BotReplies, type MusicReply, CommandDeliveryError } from '../replies.js';
import { type PlayerPanels } from '../panels.js';
import { type BotStores } from '../stores.js';
import { type QueueActions, type Selection } from '../queue-actions.js';

export const isControl = (op: string): op is Operation => ['pause', 'resume', 'skip', 'stop'].includes(op);

export function createMusicHandler(deps: {
  add: QueueActions['add'];
  admissions: PlaybackAdmissions;
  assistant: BotClients['assistant'];
  blocked: (chatId: number) => boolean;
  boot: number;
  busy: Set<number>;
  busyLimit: number;
  editPanel: BotReplies['editPanel'];
  emoji: BotClients['emoji'];
  expire: QueueActions['expire'];
  logPlay: BotStores['logPlay'];
  mediaState: BotClients['mediaState'];
  mountPanel: PlayerPanels['mountPanel'];
  playbackLogger: PlaybackLogger;
  playerCard: BotReplies['playerCard'];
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
  const { add, admissions, assistant, blocked, boot, busy, busyLimit, editPanel, emoji, expire, logPlay, mediaState, mountPanel, playbackLogger, playerCard, roomBusy, rooms, selections, settings, shutdown, tg, updatePanel, updater, updates } = deps;
  async function handle(m: Message, chat: Chat, actor: User, name: MusicCommand, args: string, reply: MusicReply) {
    const status = async (heading: string, body: string) => { await reply(info(heading, body, emoji)); };
    const report = (markup: string) => reply(markup).catch(error => {
      // An unconfirmed receipt is not a failed playback action. Never resend blindly.
      logFailure('telegram', 'Music result card was not confirmed', error instanceof CommandDeliveryError ? error.failure : error, chat.id);
    });
    if (name === 'ping') { await reply(botHealth(emoji, assistant.online, (performance.now() - boot) / 1000)); return; }
    if (name === 'settings' || name === 'playmode') {
      if (name === 'playmode' && args) {
        const mode = args.toLowerCase();
        if (mode !== 'open' && mode !== 'admins') { await status('Playback settings', 'Use /playmode open or /playmode admins.'); return; }
        if (!await isAdmin(tg, actor, chat)) { await status('Playback settings', 'Only a verified group admin can change who starts tracks.'); return; }
        settings.setMode(chat.id, mode);
      }
      await reply(requestMode(emoji, settings.mode(chat.id), name === 'playmode' && !!args));
      return;
    }
    if (name === 'lyrics') {
      const current = rooms.view(chat.id);
      const card = await currentLyrics(mediaState.current, current, emoji).catch(error => {
        logMediaFailure('Lyrics lookup failed', error, chat.id);
        return info('Lyrics unavailable', 'The lyrics provider did not answer. Try again shortly.', emoji);
      });
      if (current.run !== rooms.view(chat.id).run) {
        await status('Lyrics', 'The track changed during the lookup. Send /lyrics again.'); return;
      }
      await reply(card); return;
    }
    if (name === 'now' || name === 'queue') {
      const latest = rooms.view(chat.id);
      const sent = await reply(playerCard(latest, emoji, name === 'queue'), undefined, true, !!latest.current);
      if (name === 'now' && rooms.view(chat.id).current && rooms.view(chat.id).run === latest.run) {
        mountPanel(chat, sent, replyScope(m));
        // Cover work can update the reply once ready without slowing the first card.
        updatePanel(chat.id, rooms.view(chat.id));
      }
      return;
    }
    if (name === 'voteskip') {
      const live = rooms.view(chat.id);
      if (!live.current || !live.run) { await status('Skip vote', 'Nothing is playing.'); return; }
      const member = await bounded(tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }), 8000).catch(error => { logFailure('telegram', 'Group member lookup failed', error, chat.id); return null; });
      if (!isVerifiedGroupMember(member)) {
        await status('Skip vote', 'Only verified group members can vote.'); return;
      }
      const result = await rooms.vote(chat.id, actor.id, live.run);
      if (!result) { await status('Skip vote', 'The track changed before the vote could be counted.'); return; }
      await report(voteReceipt(emoji, live.current, result.count, result.skipped));
      return;
    }
    if (name === 'loop' && !args) { await reply(loopStatus(emoji, rooms.view(chat.id))); return; }
    if (name === 'loop' || name === 'shuffle' || name === 'remove' || name === 'clearqueue' ||
        name === 'seek' || name === 'reconnect') {
      const live = rooms.view(chat.id);
      const owner = live.current?.requestedBy ?? live.interrupted?.requestedBy ?? -1;
      if (!await mayControl(tg, actor, chat, owner)) {
        await status('Playback controls', 'Only an admin or the current track requester can do that.'); return;
      }
      // Admission limits for new media must not block queue controls in another group.
      if (roomBusy(chat.id) || ((name === 'seek' || name === 'reconnect') && busy.size >= busyLimit)) {
        await status('Playback controls', 'A music action is already in progress.'); return;
      }
      busy.add(chat.id);
      try {
        let ok = false;
        if (name === 'seek') {
          const position = seekSeconds(args);
          if (position === undefined) { await status('Seek', 'Use /seek 45 or /seek 1:30.'); return; }
          ok = !!live.run && await rooms.seek(chat.id, position, live.run);
        } else if (name === 'reconnect') {
          ok = !!live.interruption && await rooms.reconnect(chat.id, live.interruption);
        } else if (name === 'loop') {
          if (args !== 'off' && args !== 'track' && args !== 'queue') {
            await reply(loopStatus(emoji, live, true)); return;
          }
          ok = await rooms.change(chat.id, { type: 'loop', mode: args }, live.run ?? null);
        } else if (name === 'remove') {
          if (!/^[1-9][0-9]?$/.test(args)) { await status('Remove from queue', 'Use /remove <position from /queue>.'); return; }
          ok = await rooms.change(chat.id, { type: 'remove', index: Number(args) }, live.run ?? null);
        } else {
          if (args) { await status('Queue controls', 'Use /' + name + ' without arguments.'); return; }
          ok = await rooms.change(chat.id, { type: name === 'shuffle' ? 'shuffle' : 'clear' }, live.run ?? null);
        }
        if (ok) await report(actionReceipt(emoji, name, rooms.view(chat.id), name === 'remove' ? args : undefined));
        else await status('Control unavailable', 'That action is not available for the current queue or playback position.');
      } catch (error) {
        logFailure('playback', 'Music control failed: ' + name, error instanceof CommandDeliveryError ? error.failure : error, chat.id);
        await report(info('Control not completed', name === 'seek' || name === 'reconnect' ?
          'Check Voice Chat and the assistant’s access. Use /now before retrying. Ref: ' + playbackLogger.reference(chat.id) :
          'Check /queue before trying this action again.', emoji));
      } finally { busy.delete(chat.id); }
      return;
    }
    if (name === 'end' || name === 'pause' || name === 'resume' || name === 'skip') {
      if (args) { await status('Playback controls', 'Send /' + name + ' without arguments.'); return; }
      const op = name === 'end' ? 'stop' : name;
      const ticket = admissions.get(chat.id);
      const preparing = rooms.preparing(chat.id);
      const existing = rooms.view(chat.id);
      const lookupOnly = !!ticket && !existing.current && !existing.interrupted && existing.run === undefined;
      // Don't enqueue a control behind the very startup it is trying to cancel.
      const during = await preparingControl(op, preparing, lookupOnly,
        requester => mayControl(tg, actor, chat, requester),
        run => rooms.skipPreparation(chat.id, run));
      if (during) { await status(...during); return; }
      if (op === 'stop' && preparing) {
        if (!await mayControl(tg, actor, chat, preparing.requestedBy)) {
          await status('Playback controls', 'Only an admin or the requester can cancel this track.'); return;
        }
        const cancelled = await rooms.cancelPreparation(chat.id, preparing.run, () => {
          if (ticket) admissions.cancel(chat.id, ticket);
        });
        await status(cancelled ? 'Playback cancelled' : 'Playback changed',
          cancelled ? 'The pending download or Voice Chat startup was cancelled.' : 'This attempt ended already; send /end again for the current player.');
        return;
      }
      if (!await mayControl(tg, actor, chat, existing.current?.requestedBy ?? existing.interrupted?.requestedBy ??
          (lookupOnly ? ticket?.requestedBy ?? -1 : -1))) {
        await status('Playback controls', 'Only an admin or the current track requester can do that.'); return;
      }
      if (ticket && op === 'stop') {
        const live = rooms.view(chat.id);
        if (live.run !== existing.run || live.interruption !== existing.interruption) {
          await status('Playback changed', 'Send /end again for the current player.'); return;
        }
        const stoppedLookup = admissions.cancel(chat.id, ticket);
        if (lookupOnly && stoppedLookup && !live.pending.length) {
          await status('Playback cancelled', 'The pending source lookup will not start or queue playback.'); return;
        }
      }
      if (!await rooms.control(chat.id, op, existing.run ?? null, existing.interruption)) { await status('Playback controls', 'That action is not available now.'); return; }
      await report(actionReceipt(emoji, name, rooms.view(chat.id)));
      return;
    }
    // Usage help doesn't start work, so it remains available while the assistant or updater is busy.
    if (!args && (name === 'vplay' || name === 'play' && !m.replyToMessage)) {
      const usage = name === 'vplay' ? 'Use /vplay <song or video link>. Video limit: 3 hours.' :
        'Use /play <song>, /search <song>, /playlist <link>, or reply with /play to Telegram audio.';
      await reply(info(name === 'vplay' ? 'Play video' : 'Play music', usage, emoji),
        undefined, false, false, false, usage);
      return;
    }
    if (!assistant.online && name !== 'search') {
      await status('Assistant offline', 'Music playback needs the authorized assistant. /ping shows its state.'); return;
    }
    if (updates.requesting || await updater.waiting() || updates.requesting) {
      markCommandTrace(m.raw, 'update-blocked');
      await status('Update pending', 'Wait for the host update before queuing more music.'); return;
    }
    if (name !== 'search' && settings.mode(chat.id) === 'admins' && !await isAdmin(tg, actor, chat)) {
      await status('Admin play mode', 'Only group admins can start or queue new tracks.'); return;
    }
    if (!args && !(name === 'play' && m.replyToMessage)) {
      await status('Play music', 'Use /play <song>, /search <song>, /playlist <link>, or reply with /play to Telegram audio.'); return;
    }
    if (updates.requesting || await updater.waiting() || updates.requesting) {
      markCommandTrace(m.raw, 'update-blocked');
      await status('Update pending', 'Wait for the host update before queuing more music.'); return;
    }
    if (blocked(chat.id)) { await status('One request at a time', 'A music request is already being prepared.'); return; }
    const literalPlayback = /^\/(v?play)(?:@[a-z0-9_]+)?(?:\s|$)/i.exec(m.text.trim());
    const logThisPlay = literalPlayback?.[1]?.toLowerCase() === name;
    const temporaryPlay = name === 'play' && logThisPlay;
    const telegramLink = (name === 'play' || name === 'vplay') && isTelegramPostInput(args);
    const trace = playbackTrace(name === 'playlist' ? '/playlist' : name === 'search' ? '/search' :
      name === 'vplay' ? '/vplay' : '/play', telegramLink ? (name === 'vplay' ? 'Telegram video post' : 'Telegram audio post') : requestSource(args, name === 'playlist'));
    const ticket = name === 'search' ? undefined : admissions.begin(chat.id, actor.id);
    if (name !== 'search' && !ticket) { markCommandTrace(m.raw, 'admission-busy'); return; }
    busy.add(chat.id);
    try {
      const { receipt: note, result: lookup } = await lookupWithReceipt(async () => {
        markCommandTrace(m.raw, 'lookup-start');
        try {
          return await waitForAdmission(ticket, async () => name === 'playlist' ? { tracks: await mediaState.current.playlist(args), playlist: true as const } :
            !args ? { tracks: [await telegramTrack(tg, m)] } :
              telegramLink ? { tracks: [await telegramLinkTrack(assistant.mediaClient, args, ticket?.signal, name === 'vplay')] } :
              name === 'play' ? mediaState.current.playRequest(args) :
                name === 'vplay' ? mediaState.current.videoCandidates(args) : mediaState.current.candidates(args));
        } finally { markCommandTrace(m.raw, 'lookup-done'); }
      }, () => reply(info('Working on your request',
        name === 'search' ? 'Searching for matching tracks…' : 'Checking the requested source…', emoji), undefined, true, true, temporaryPlay))
        .catch(error => { if (ticket) admissions.cancel(chat.id, ticket); throw error; });
      const show = (markup: string) => editPanel(chat.id, chat.inputPeer, note.id, markup).then(sent => {
        markCommandTrace(m.raw, 'reply-edited');
        return sent;
      }, error => {
        markCommandTrace(m.raw, 'edit-failed', error);
        if (logThisPlay) throw new CommandDeliveryError(error);
        throw error;
      });
      let result: Awaited<ReturnType<Media['candidates']>>;
      try {
        const outcome = await lookup;
        if (!outcome.ok) throw outcome.error;
        ticket?.signal.throwIfAborted();
        result = outcome.value;
      } catch (error) {
        if (error instanceof PlaybackPreparationCancelled) {
          void show(info('Playback cancelled', 'This source will not be queued.', emoji)).catch(() => {});
          return;
        }
        markCommandTrace(m.raw, 'playback-failed');
        if (!shutdown.signal.aborted) logMediaFailure('Playback lookup failed', error, chat.id);
        const problem = error instanceof Error ? error.message : '';
        const detail = /^(?:Use |Give |Reply to |Protected audio|Media API|Local YouTube:|Spotify did not|Apple Music did not|SoundCloud did not|JioSaavn did not|Resso did not)/.test(problem)
          ? problem : 'This source could not be read. Try a song name or a supported audio file.';
        const media = mediaDiagnostic(error) ?? { stage: 'input' as const,
          ...(/^(Use |Give |Reply to |Protected audio)/.test(problem) ? { reason: 'invalid-input' as const } : {}) };
        if (!shutdown.signal.aborted) reportPlaybackFailure({ trace, cause: 'source-failed', media });
        if (logThisPlay) logPlay({ chatId: chat.id, phase: 'failed', cause: 'source-failed', media });
        await show(info('Source unavailable', name === 'search' ? detail :
          detail + ' · Ref: ' + trace.reference, emoji)); return;
      }
      const { catalog } = result;
      const tracks: Track[] = name === 'vplay' ? result.tracks.flatMap(t =>
        (t.source === 'api' || t.source === 'telegram' && t.video) && t.seconds && t.seconds <= playbackMaxSeconds ? [{ ...t, video: true }] : []) : result.tracks;
      if (!tracks.length) {
        markCommandTrace(m.raw, 'playback-failed');
        logMediaFailure('Playback lookup failed', new Error('No matching playable tracks.'), chat.id);
        reportPlaybackFailure({ trace, cause: 'source-failed', media: { stage: 'match', reason: 'no-match' } });
        const detail = name === 'vplay' ? result.tracks.length && result.tracks.every(t => (t.seconds ?? 0) > playbackMaxSeconds)
          ? 'The videos found exceed the 3-hour limit. Try a shorter version.'
          : result.tracks.length && result.tracks.some(t => !t.seconds)
            ? 'No video with a confirmed duration of 3 hours or less. Try a direct link to a short YouTube video.'
            : 'No playable video matched. Try a YouTube or public Telegram video link up to 3 hours.'
          : 'Try a different song or playlist.';
        await show(info('No tracks found', detail + ' · Ref: ' + trace.reference, emoji)); return;
      }
      if (name === 'search' || catalog) {
        expire();
        const token = randomBytes(8).toString('hex');
        const entry: Selection = { actor: actor.id, group: chat.id, tracks, expires: Date.now() + 120_000, logPlay: logThisPlay, trace, command: captureCommandTrace(m.raw) };
        selections.set(token, entry);
        try { entry.messageId = note.id; await show(searchCard(tracks, token, emoji, catalog ? catalog.platform + ' · ' + catalog.title : undefined)); }
        catch (error) { selections.delete(token); throw error; }
      } else {
        if (name === 'play' || name === 'vplay') rememberPlaybackDetail(m.raw, { resolvedTitle: tracks[0]?.title });
        const before = rooms.view(chat.id);
        const loading = note;
        // The loading card is already sent. Start media work without another Telegram edit.
        if (settings.mode(chat.id) === 'admins' && !await isAdmin(tg, actor, chat)) {
          await show(info('Admin play mode', 'Only group admins can start or queue tracks.', emoji)).catch(() => {});
          return;
        }
        let v: PlayView;
        try { v = await add(chat.id, actor, result.playlist ? tracks : tracks.slice(0, 1), logThisPlay, trace, ticket?.signal, captureCommandTrace(m.raw)); }
        catch (error) {
          if (error instanceof PlaybackPreparationCancelled) {
            void show(info('Playback cancelled', 'The requester or an admin ended this attempt.', emoji)).catch(() => {});
            return;
          }
          markCommandTrace(m.raw, 'playback-failed');
          await show(info('Playback unavailable', publicPlaybackStartError(error) +
            ' · Ref: ' + trace.reference, emoji))
            .catch(error => logFailure('telegram', 'Playback failure card edit failed', error, chat.id));
          return;
        }
        const started = !!v.current && v.run !== before.run;
        if (started) {
          mountPanel(chat, loading, replyScope(m));
          updatePanel(chat.id, v);
        } else {
          updatePanel(chat.id, v);
          // Playback already changed; do not report it as failed or send a
          // duplicate card just because an acknowledgement edit was rejected.
          await editPanel(chat.id, chat.inputPeer, loading.id, playerCard(rooms.view(chat.id), emoji, true), undefined, true).catch(() => {});
        }
      }
    } finally {
      if (ticket) admissions.finish(chat.id, ticket);
      busy.delete(chat.id);
    }
  }
  return handle;
}
