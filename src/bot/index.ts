import { log, logFailure } from '../log.js';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Dispatcher, PropagationAction } from '@mtcute/dispatcher';
import { Long, TelegramClient, type Chat, type Message, type TextWithEntities, type User } from '@mtcute/node';
import { config } from '../config/env.js';
import { inspectMediaTools } from '../config/media-status.js';
import { provisionManagedMedia, type AutoMediaStage } from '../modules/update/media-setup.js';
import { commandContext, isMusicGroup, mayReadPrivateStatus } from '../config/scope.js';
import { bounded } from './time.js';
import { lookupWithReceipt } from './lookup-receipt.js';
import { botCommandHandles, readBotCommand } from './command-input.js';
import { ReplyAnchors, replyScope } from './reply-anchors.js';
import { explicitSameChatTarget, recoverGroupReply, replyThreadId } from './recover-reply.js';
import { maintainPlayerReply } from './player-reply.js';
import { richReceiptIssue } from './rich-receipts.js';
import { resolveMixtape } from './resolve-mixtape.js';
import { Blindbeat, blindbeatCallback, blindbeatPlay } from '../modules/blindbeat/game.js';
import { findBlindbeatTracks } from '../modules/blindbeat/lookup.js';
import { Mixtapes, mixCard, parseMixCode } from '../modules/mixtape/mixtape.js';
import { temporaryPlayReply } from './play-reply-anchor.js';
import { canCleanCommand, commandReplyAnchor, cleanHandledCommand } from './command-cleanup.js';
import { startupAnnouncer } from './startup.js';
import { PresenceDedupe, presenceFromMember, presenceFromMessage, type ChatPresence } from './chat-lifecycle.js';
import { logMediaFailure, mediaDiagnostic, type PlaybackTrace } from '../media/failure.js';
import { Media } from '../media/provider.js';
import { requestSource } from '../media/platforms/catalogs.js';
import { downloadTelegram, telegramTrack } from '../media/platforms/telegram.js';
import { PlaybackAdmissions, PlaybackPreparationCancelled, waitForAdmission } from '../playback/admission.js';
import { Rooms, type PlayView, type RoomEvent, type Track, type Operation, type VoicePort } from '../playback/rooms.js';
import { TelegramVoice } from '../voice/telegram.js';
import { canonicalMusicCommand, isAdmin, mayControl, seekSeconds, type MusicCommand } from '../modules/music/access.js';
import { deployedRevision, markReady, ownerScope, updateCard, Updater } from '../modules/update/controller.js';
import { readTestReport, testReportRequest } from '../modules/update/test-report.js';
import { DmStartLogger } from '../modules/logger/dm-start.js';
import { PlaybackLogger } from '../modules/logger/playback.js';
import { Settings } from '../modules/settings/store.js';
import { currentLyrics } from '../modules/lyrics/view.js';
import { ReplyTargetMissing, rpcError, stableReply, renderPlayerUi, renderUi as render } from '../ui/telegram-rich.js';
import { makePalette, premiumIcon, readEmojiCatalog, standard } from '../ui/emoji.js';
import { currentPanel } from '../ui/player-panel.js';
import { CommandArt } from '../ui/command-art.js';
import { TrackCovers, type TrackPhoto } from '../ui/track-cover.js';
import { actionReceipt, botHealth, loopStatus, requestMode, voteReceipt } from '../ui/replies.js';
import { browseCard, info, playerCard as renderPlayerCard, playerTiming, searchCard } from '../ui/cards.js';
import { homeCard, helpForInput, menuCard, statusCard, type MenuContext } from '../ui/menus.js';
import { MenuSessions } from '../modules/menu/sessions.js';

import { beginCommandTrace, captureCommandTrace, markCapturedCommandTrace, markCommandTrace, playbackTrace, reportDiagnostic, reportPlaybackFailure, type CommandTraceHandle } from '../modules/pampa/diagnostics/runtime-logs.js';
import { installPampa, pampaCommands } from '../modules/pampa/install.js';

process.umask(0o077);
const cfg = (() => {
  try { return config(); }
  catch (error) { logFailure('startup', 'Bot configuration failed', error); throw new Error('Bot configuration could not be loaded.'); }
})();
const emojiCatalog = await readEmojiCatalog(cfg.emojiFile);
const { palette: emoji, entries: emojiCount, emojiFor } = makePalette(emojiCatalog, cfg.emoji);
const updater = new Updater(cfg.ownerId, cfg.enableUpdates);
const revision = await deployedRevision();
if (!cfg.botToken || !/^\d+:[A-Za-z0-9_-]{25,}$/.test(cfg.botToken)) throw new Error('Set a dedicated VM_BOT_TOKEN.');
await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 }).catch(error => {
  logFailure('startup', 'State directory initialization failed', error);
  throw new Error('Could not initialize bot state.');
});
const client = (name: string) => new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash,
  storage: join(cfg.stateDir, name + '.session') });
const tg = client('bot');
const shutdown = new AbortController();
const covers = new TrackCovers(tg, fetch, Date.now, shutdown.signal);
const commandArt = new CommandArt(tg, shutdown.signal);
const createMedia = (options: typeof cfg) => new Media(options, fetch,
  (track, signal) => downloadTelegram(tg, track, signal), shutdown.signal);
let media = createMedia(cfg);
let { localYoutube, fallbackYoutube } = cfg;
let autoMediaStage: AutoMediaStage | undefined;
const assistant = client('assistant');
const boot = performance.now();
const startedAt = new Date();
const me = await tg.start({ botToken: cfg.botToken }).catch(async error => {
  logFailure('startup', 'Bot authorization failed', error);
  await Promise.allSettled([assistant.destroy(), tg.destroy()]);
  throw new Error('Bot login failed. Verify the dedicated bot token.');
});
if (!me.isBot || cfg.botToken.split(':')[0] !== String(me.id)) {
  await Promise.allSettled([assistant.destroy(), tg.destroy()]);
  throw new Error('Stored bot session is not for the configured token. Use a fresh state directory.');
}
const authorized = await bounded((async () => {
  await assistant.connect();
  const account = await assistant.getMe();
  return account.isBot || account.isDeleted ? null : account;
})(), 10_000).catch(error => { logFailure('startup', 'Assistant connection failed', error); return null; });
if (!authorized) void assistant.destroy().catch(() => {});
const botHandles = botCommandHandles(me);
const group = (chat: Chat | User): chat is Chat => isMusicGroup(chat);
const human = (user: Chat | User): user is User => user.type === 'user' && !user.isBot && !user.isDeleted;
const replyAnchors = new ReplyAnchors();
let lastRichWarning = 0;
function checkRichReceipt(sent: Message, markup: string, isGroup: boolean) {
  if (Date.now() - lastRichWarning < 90_000) return;
  try {
    const expected = [...markup.matchAll(/<tg-emoji\b/g)].length;
    const issue = richReceiptIssue(sent, expected, isGroup);
    if (issue) {
      lastRichWarning = Date.now();
      log('warn', 'telegram', 'Rich card receipt: ' + issue + '; catalogue entries=' + emojiCount, sent.chat.id);
    }
  } catch { /* diagnostics should not change a confirmed delivery */ }
}
const playerCard = (view: PlayView, ids: typeof emoji, queue = false) => renderPlayerCard(view, ids, queue, me, emojiFor);
const temporaryPlayCards = new WeakSet<Message>();
const sendCardReply = async (m: Message, markup: string, photo?: TrackPhoto, original?: number, _quick = false, strict = false, temporary = false) => {
  const peer = m.chat.inputPeer;
  const scope = replyScope(m);
  const options = (replyTo: number) => ({
    replyTo, mustReply: true as const, threadId: replyThreadId(scope, replyTo), silent: true,
    abortSignal: AbortSignal.timeout(8000),
  });
  replyAnchors.remember(m);
  // Optional art must not block commands. The shared cache warms in parallel.
  const artwork = commandArt.take(m.chat.id, peer, photo);
  const rpcReceipt = <T>(pending: Promise<T>) => pending.catch(error => {
    if (rpcError(error)) logFailure('telegram', 'Telegram reply attempt rejected', error, m.chat.id);
    throw error;
  });
  const sendTo = (replyTo: number, quote?: TextWithEntities) => {
    const emit = (content: Parameters<Parameters<typeof renderPlayerUi<Message>>[1]>[0]) =>
      rpcReceipt(tg.sendRichMessage(peer, { content, ...options(replyTo), ...(quote ? { quote, quoteOffset: 0 } : {}) }));
    return bounded(strict || group(m.chat) ? renderPlayerUi(markup, emit, artwork, emoji) :
      render(markup, emit, text => rpcReceipt(tg.sendText(peer, text, options(replyTo))), artwork, emoji), 18000);
  };
  const remove = (id: number) => bounded(tg.deleteMessagesById(peer, [id]), 4500);
  const tryTemporary = async () => {
    const match = /^<tg-emoji emoji-id="(\d+)">([^<]+)<\/tg-emoji>$/.exec(premiumIcon('MUSIC', emoji));
    if (!temporary || !canCleanCommand(m, cfg.scope.cleanCommands) || scope === undefined) return;
    const documentId = match?.[1], glyph = match?.[2] ?? standard.MUSIC;
    const icon: TextWithEntities = { text: glyph, ...(documentId ? { entities: [{
      _: 'messageEntityCustomEmoji', offset: 0, length: glyph.length, documentId: Long.fromString(documentId),
    }] } : {}) };
    const sendIcon = (text: TextWithEntities) => bounded(rpcReceipt(tg.sendText(peer, text,
      { silent: true, ...(scope > 1 ? { replyTo: scope } : {}), abortSignal: AbortSignal.timeout(6500) })), 8000);
    let quote: TextWithEntities | undefined;

    const result = await temporaryPlayReply({
      command: m.id,
      cleanCommand: true,
      create: async () => {
        let sent: Message;
        try { sent = await sendIcon(icon); }
        catch (error) {
          // Match legacy VenomMusic's plain temporary icon when Telegram explicitly
          // rejects custom emoji on a standalone text message. Never resend ambiguity.
          if (!documentId || !/^(?:CUSTOM_EMOJI_INVALID|CUSTOM_EMOJI_NOT_ALLOWED|EMOJI_DOCUMENT_INVALID|PREMIUM_ACCOUNT_REQUIRED|ENTITY_BOUNDS_INVALID)$/.test(rpcError(error))) throw error;
          sent = await sendIcon({ text: '🎵' });
        }
        if (sent.chat.id !== m.chat.id || !sent.isOutgoing || replyScope(sent) !== scope || sent.isScheduled) {
          throw new Error('Unconfirmed temporary reply target.');
        }
        if (documentId && !richReceiptIssue(sent, 1, false) && sent.text === glyph) quote = icon;
        return sent;
      },
      send: async id => {
        try { return await sendTo(id, quote); }
        catch (error) {
          if (!quote || !/^(?:QUOTE_TEXT_INVALID|QUOTE_OFFSET_INVALID)$/.test(rpcError(error))) throw error;
          return sendTo(id);
        }
      },
      confirmed: (card, id) => card.chat.id === m.chat.id && replyScope(card) === scope &&
        card.replyToMessage?.origin === 'same_chat' && card.replyToMessage.id === id && !!card.richMessage && (!documentId || !richReceiptIssue(card, 1, true)),
      remove,
    });
    if (result?.temporary) {
      temporaryPlayCards.add(result.sent);
      markCommandTrace(m.raw, 'temporary-play-reply');
    } else if (!result) markCommandTrace(m.raw, 'temporary-play-fallback');
    return result;
  };
  const result = await (async () => await tryTemporary() ?? await stableReply(m.id, original, sendTo, group(m.chat) || strict ? replyAnchors.recent(m.chat.id, scope, [m.id, ...(original ? [original] : [])]) :
    replyAnchors.before(m.chat.id, scope, m.id), group(m.chat) && scope !== undefined
    ? attempted => recoverGroupReply(tg, replyAnchors, { chatId: m.chat.id, peer, scope, command: m.id,
      explicit: explicitSameChatTarget(m) }, attempted, shutdown.signal)
    : undefined))().catch((error: unknown) => {
      markCommandTrace(m.raw, 'reply-failed', error);
      logFailure('telegram', 'Command reply failed', error, m.chat.id);
      throw error;
    });
  markCommandTrace(m.raw, 'reply-sent');
  replyAnchors.add(m.chat.id, scope, result.sent.id);
  checkRichReceipt(result.sent, markup, group(m.chat));
  return result;
};
const send = async (m: Message, markup: string) => (await sendCardReply(m, markup)).sent;
class CommandDeliveryError extends Error {
  constructor(readonly failure: unknown) { super('Telegram command delivery did not complete.'); }
}
function recordCommandDeliveryFailure(error: unknown, chatId?: number) {
  logFailure('telegram', 'Music command delivery failed', error, chatId);
  if (error instanceof ReplyTargetMissing) reportDiagnostic('music-no-reply-target');
  else {
    const code = rpcError(error);
    if (/^FLOOD_(?:PREMIUM_)?WAIT(?:_|$)|^SLOWMODE_WAIT(?:_|$)/.test(code)) reportDiagnostic('flood-wait');
    else reportDiagnostic(code ? 'music-reply-rejected' : 'music-reply-unconfirmed');
  }
}
const commandReply = (m: Message) => {
  const anchor = commandReplyAnchor(m, cfg.scope.cleanCommands,
    () => replyAnchors.cleanupBefore(m.chat.id, replyScope(m), m.id));
  let keepCommand = anchor.original === undefined;
  let confirmed: number | undefined;
  return {
    reply: async (markup: string, cover?: TrackPhoto, quick = false, strict = false, temporary = false) => {
      // When cleanup is enabled, only erase the command if every outgoing card
      // retained an independent native reply target in this same chat.
      const result = await sendCardReply(m, markup, cover, anchor.original, quick, strict, temporary).catch((error: unknown) => {
        if (!group(m.chat)) throw error;
        recordCommandDeliveryFailure(error, m.chat.id);
        throw new CommandDeliveryError(error);
      });
      const actualReply = result.sent.replyToMessage;
      if (temporaryPlayCards.has(result.sent) || result.sent.chat.id !== m.chat.id || result.replyTo !== anchor.original || actualReply?.origin !== 'same_chat' ||
          actualReply.id !== anchor.original) keepCommand = true;
      confirmed = result.sent.id;
      return result.sent;
    },
    finish: () => !keepCommand ? cleanHandledCommand(anchor.command, confirmed,
      id => bounded(tg.deleteMessagesById(m.chat.inputPeer, [id]), 4500)) : Promise.resolve(),
  };
};
type MusicReply = ReturnType<typeof commandReply>['reply'];
const editPanel = (chatId: number, peer: Chat['inputPeer'], id: number, markup: string, photo?: TrackPhoto, strict = true) => {
  const artwork = photo ?? commandArt.peek(chatId);
  const emit = (richMessage: Parameters<Parameters<typeof renderPlayerUi<Message>>[1]>[0]) =>
    tg.editMessage({ chatId: peer, message: id, richMessage });
  return bounded(strict ? renderPlayerUi(markup, emit, artwork, emoji) :
    render(markup, emit, text => tg.editMessage({ chatId: peer, message: id, text }), artwork, emoji), 14000)
    .then(sent => { checkRichReceipt(sent, markup, false); return sent; }, error => {
      if (rpcError(error) !== 'MESSAGE_NOT_MODIFIED') logFailure('telegram', 'Player card edit failed', error, chatId);
      throw error;
    });
};
function keepRecent<K, V>(map: Map<K, V>, key: K, value: V, limit = 128) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}
const hints = new Map<number, string>();
const know = (chat: Chat) => {
  if (chat.username && /^[a-z][a-z0-9_]{2,31}$/i.test(chat.username)) keepRecent(hints, chat.id, '@' + chat.username);
};
const presenceSeen = new PresenceDedupe();
const absent = new Map<number, number>();
const announce = startupAnnouncer(tg, cfg.scope.loggerId, me, authorized, emoji, {
  ownerId: cfg.ownerId, emojiCount, emojiFor, revision, startedAt,
});
type Panel = { peer: Chat['inputPeer']; id: number; queue?: boolean; scope?: number; anchor?: number;
  richRecoveryUsed?: boolean; uncertain?: boolean; editOnly?: boolean };
const panels = new Map<number, Panel>();
const revisions = new Map<number, Promise<unknown>>();
const retiredPanels = new Map<string, true>();
const sameReply = (m: Message | null | undefined) => m?.replyToMessage?.origin === 'same_chat' ? (m.replyToMessage.id ?? undefined) : undefined;
function mountPanel(chat: Chat, message: Message | number, scope?: number) {
  keepRecent(panels, chat.id, typeof message === 'number'
    ? { peer: chat.inputPeer, id: message, scope: chat.isForum ? scope : 0 }
    : { peer: chat.inputPeer, id: message.id, scope: scope ?? replyScope(message), anchor: sameReply(message), editOnly: temporaryPlayCards.has(message) });
}
async function refreshReplyPanel(chatId: number, panel: Panel, markup: string, photo: TrackPhoto | undefined, stillCurrent: () => boolean) {
  if (panel.uncertain || !stillCurrent()) return;
  if (panel.editOnly) {
    await editPanel(chatId, panel.peer, panel.id, markup, photo, true);
    return;
  }
  await maintainPlayerReply({
    canRecoverRich: !panel.richRecoveryUsed,
    stillCurrent,
    // Telegram edits the bot's message by ID, not the message it quotes.
    // A removed reply header alone is not evidence that rich markup was lost.
    edit: () => editPanel(chatId, panel.peer, panel.id, markup, photo, true),
    needsRichRepair: sent => {
      panel.scope ??= replyScope(sent);
      panel.anchor = sameReply(sent) ?? panel.anchor;
      const issue = richReceiptIssue(sent, [...markup.matchAll(/<tg-emoji\b/g)].length, false);
      return !sent.richMessage || issue === 'custom-emoji-count-reduced';
    },
    findTargets: async () => {
      if (panel.scope === undefined) return [];
      const candidates = [...new Set([
        ...(panel.anchor && panel.anchor !== panel.id ? [panel.anchor] : []),
        ...replyAnchors.recent(chatId, panel.scope, [panel.id, ...(panel.anchor ? [panel.anchor] : [])]),
      ])].slice(0, 5);
      if (!candidates.length) return [];
      const messages = await bounded(tg.getMessages(panel.peer, candidates), 5000);
      return candidates.filter(id => messages.some(msg =>
        msg?.id === id && msg.chat.id === chatId && replyScope(msg) === panel.scope && !msg.isService &&
        (id === panel.anchor || !msg.isOutgoing)));
    },
    sendReply: id => bounded(renderPlayerUi(markup, content => tg.sendRichMessage(panel.peer, {
      content, replyTo: id, mustReply: true, silent: true, threadId: panel.scope && panel.scope > 1 ? panel.scope : undefined,
      abortSignal: AbortSignal.timeout(8000),
    }), photo, emoji), 14000),
    uncertainty: () => { panel.uncertain = true; },
    replace: (sent, richRepair, expectedAnchor) => {
      const reply = sameReply(sent);
      // Telegram accepted a send, so never resend if it didn't confirm the attachment.
      if (reply !== expectedAnchor || sent.chat.id !== chatId || !stillCurrent()) { panel.uncertain = true; return; }
      keepRecent(retiredPanels, chatId + ':' + panel.id, true, 512);
      keepRecent(panels, chatId, { ...panel, id: sent.id, anchor: reply, richRecoveryUsed: panel.richRecoveryUsed || richRepair });
      checkRichReceipt(sent, markup, true);
    },
  });
}
function updatePanel(chatId: number, v: PlayView) {
  const panel = panels.get(chatId);
  if (!panel) return;
  const task = (revisions.get(chatId) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (panels.get(chatId) !== panel) return;
    const newest = rooms.view(chatId);
    // An older track-end notification must never overwrite a newer song.
    if (v.run !== newest.run || v.paused !== newest.paused) return;
    const cover = panel.queue ? undefined : await covers.get(chatId, panel.peer, newest.current);
    const photo = commandArt.take(chatId, panel.peer, cover);
    if (panels.get(chatId) !== panel) return;
    const latest = rooms.view(chatId);
    if (latest.run !== newest.run || latest.paused !== newest.paused) return;
    const stillCurrent = () => panels.get(chatId) === panel && !absent.has(chatId) &&
      rooms.view(chatId).run === latest.run && rooms.view(chatId).paused === latest.paused;
    if (latest.current) await refreshReplyPanel(chatId, panel, playerCard(latest, emoji, panel.queue), photo, stillCurrent);
    else await editPanel(chatId, panel.peer, panel.id, playerCard(latest, emoji, panel.queue), photo, true).catch(() => {});
  });
  revisions.set(chatId, task);
  void task.catch(error => logFailure('telegram', 'Background player card refresh failed', error, chatId))
    .finally(() => { if (revisions.get(chatId) === task) revisions.delete(chatId); });
}
const settings = (() => {
  try { return new Settings(join(cfg.stateDir, 'groups.sqlite')); }
  catch (error) { logFailure('startup', 'Group settings initialization failed', error); throw new Error('Could not initialize group settings.'); }
})();
const playbackLogger = new PlaybackLogger({
  tg, stateDir: cfg.stateDir, ownerId: cfg.ownerId, destination: cfg.scope.loggerId, emoji, signal: shutdown.signal, covers,
});
const logPlay: (event: RoomEvent) => void = event => {
  void playbackLogger.log(event).catch(error => logFailure('logger', 'Playback logger delivery failed', error, event.chatId));
};
const unavailable: VoicePort = {
  async start() { throw new Error('Playback assistant is offline. Authorize it locally, then restart Next.'); },
  async stop() {}, async pause() { return false; }, async resume() { return false; },
};
const mixtapes = (() => {
  try { return new Mixtapes(join(cfg.stateDir, 'mixtapes.sqlite')); }
  catch (error) { logFailure('mixtape', 'Persistent mixtape storage unavailable', error); return new Mixtapes(); }
})();
const rooms = new Rooms(authorized ? new TelegramVoice(assistant, { audio: (...args) => media.audio(...args) }, undefined, id => hints.get(id)) : unavailable,
  updatePanel, undefined, cfg.scope.max, event => {
    const trace = event.track?.diagnosticTrace;
    if ((event.phase === 'failed' || event.phase === 'interrupted') && trace)
      reportPlaybackFailure({ trace, cause: event.cause, media: event.media, startedMs: event.startedMs });
    try { mixtapes.observe(event); }
    catch (error) { logFailure('mixtape', 'Playback event persistence failed', error, event.chatId); }
  });
const blindbeat = new Blindbeat(rooms, emoji);
const menus = new MenuSessions();
const dmStarts = new DmStartLogger(tg, cfg.scope.logDmStarts ? cfg.scope.loggerId : undefined, emoji, shutdown.signal, emojiFor);
const mediaStatus = () => ({
  mediaConfigured: !!cfg.mediaBase,
  localYoutube: !!localYoutube,
  fallbackYoutube: !!fallbackYoutube,
  fastYoutubeSearch: localYoutube?.fastSearch ? 'local' as const : fallbackYoutube?.fastSearch ? 'fallback' as const : undefined,
  mediaTools: inspectMediaTools(cfg.stateDir, cfg.ffmpeg, !!(localYoutube ?? fallbackYoutube)?.wpc),
  autoMediaStage,
});
function menuContext(chat: Chat | User, actor: User): MenuContext {
  const inGroup = group(chat);
  const privateStatus = mayReadPrivateStatus(chat, actor, cfg.ownerId);
  return { inGroup, privateStatus, owner: actor.id === cfg.ownerId, botUsername: me.username ?? undefined, assistantOnline: !!authorized,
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
const progress = setInterval(() => {
  for (const [chat, panel] of panels) {
    const current = rooms.view(chat);
    if (current.current && !current.paused && !panel.queue && !revisions.has(chat)) updatePanel(chat, current);
  }
}, 15_000);
progress.unref();
const dispatcher = Dispatcher.for(tg);
const groupToolCommands = new Set<string>(pampaCommands);
const busy = new Set<number>();
const admissions = new PlaybackAdmissions();
const busyLimit = 16;
let blindbeatLookups = 0;
const roomBusy = (chatId: number) => busy.has(chatId) || rooms.previewing(chatId);
const blocked = (chatId: number) => roomBusy(chatId) || busy.size >= busyLimit;
let requestingUpdate = false;
const pampa = await installPampa({
  tg, dispatcher, self: me, stateDir: cfg.stateDir, owner: cfg.ownerId,
  emojiCatalog, commandArt,
  replyAlternates: (chatId, threadId, command) => replyAnchors.recent(chatId, threadId, [command]),
  recoverReply: (context, attempted) => recoverGroupReply(tg, replyAnchors, context, attempted, shutdown.signal),
  updating: async () => requestingUpdate || await updater.waiting() || requestingUpdate,
  updateStatus: async () => (await updater.status(cfg.ownerId
    ? { mode: 'dm', userId: cfg.ownerId } : undefined, revision)) ?? 'Updater status unavailable.',
}).catch(async error => {
  logFailure('startup', 'Community storage initialization failed', error);
  clearInterval(progress);
  settings.close();
  await Promise.allSettled([tg.destroy(), assistant.destroy()]);
  throw new Error('Could not initialize community storage.');
});
const occupied = () => busy.size > 0 || rooms.occupied() || blindbeat.occupied() || pampa.occupied();
const autoUpdate = cfg.autoUpdate && revision ? setInterval(() => {
  if (requestingUpdate || occupied() || shutdown.signal.aborted) return;
  requestingUpdate = true;
  void updater.autoRequest(revision, () => occupied() || shutdown.signal.aborted)
    .then(state => { if (state === 'queued') console.log('Automatic Next update queued while idle.'); })
    .catch(error => logFailure('update', 'Automatic update check failed', error))
    .finally(() => { requestingUpdate = false; });
}, 60_000) : undefined;
autoUpdate?.unref();
type Selection = { group: number; actor: number; messageId?: number; tracks: Track[]; expires: number; logPlay?: boolean; trace: PlaybackTrace; command?: CommandTraceHandle };
const selections = new Map<string, Selection>();
const expire = () => {
  for (const [key, value] of selections) if (value.expires <= Date.now()) selections.delete(key);
  if (selections.size >= 64) selections.delete(selections.keys().next().value!);
};
const trackFor = (u: User, track: Track) => ({ ...track, requestedBy: u.id, label: u.displayName.slice(0, 80) });
const add = async (chat: number, u: User, tracks: Track[], log = false, trace?: PlaybackTrace, admission?: AbortSignal, command?: CommandTraceHandle) => {
  let recorded = false;
  try {
    if (absent.has(chat)) throw new Error('The bot is no longer in that group.');
    return await rooms.enqueueMany(chat, tracks.map(t => ({ ...trackFor(u, t), diagnosticTrace: trace })), log || trace || command ? event => {
      if (event.phase === 'failed') recorded = true;
      if (command && (event.phase === 'started' || event.phase === 'failed')) {
        for (const stage of ['call-lookup', 'prepare-media', 'voice-connect', 'voice-retry'] as const) {
          const elapsed = event.timings?.[stage];
          if (elapsed !== undefined) markCapturedCommandTrace(command, stage, undefined, elapsed);
        }
        if (event.phase === 'started') markCapturedCommandTrace(command, 'audio-started');
      }
      if (log) logPlay(event);
    } : undefined, admission);
  } catch (error) {
    if (!recorded && !shutdown.signal.aborted && !(error instanceof PlaybackPreparationCancelled))
      logFailure('playback', 'Queue admission failed', error, chat);
    if (trace && !recorded && !shutdown.signal.aborted && !(error instanceof PlaybackPreparationCancelled)) {
      const message = error instanceof Error ? error.message : '';
      const reason = message === 'This would exceed the 30-track queue.' ? 'queue-full' :
        message === 'Player is busy. Try again shortly.' ? 'queue-busy' :
        message === 'A Blindbeat clip is preparing or playing. Try again in a moment.' ? 'preview-playing' :
        message === 'The bot is no longer in that group.' || message === 'The bot is leaving that group.' ? 'group-left' : 'queue-rejected';
      reportPlaybackFailure({ trace, media: { stage: 'queue', reason } });
    }
    throw error;
  }
};
function trackPresence(event: ChatPresence | undefined) {
  if (!event || !presenceSeen.accepts(event)) return;
  if (event.kind === 'added') absent.delete(event.chat.id);
  else {
    const ticket = admissions.get(event.chat.id);
    if (ticket) admissions.cancel(event.chat.id, ticket);
    keepRecent(absent, event.chat.id, event.at, 512);
    panels.delete(event.chat.id);
    hints.delete(event.chat.id);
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
  trackPresence(presenceFromMessage(message, me.id));
  replyAnchors.remember(message);
  if (!message.isOutgoing && !message.isService && group(message.chat)) {
    const parsed = readBotCommand(message.text, botHandles);
    if (parsed && (canonicalMusicCommand(parsed.word) || groupToolCommands.has(parsed.word) ||
        ['logger', 'update', 'updatestatus', 'test'].includes(parsed.word)))
      beginCommandTrace(message.raw, parsed.word, parsed.addressed, !!parsed.args);
  }
}, -4);

async function showMixtape(m: Message, actor: User, arg: string) {
  const chat = m.chat;
  const inGroup = group(chat);
  const response = commandReply(m);
  const say = (body: string) => response.reply(info('Voice Chat Mixtape', body, emoji));
  const code = parseMixCode(arg);
  if (!code && /^mix_/i.test(arg)) { await say('This share code is invalid.'); return; }
  if (!code && !inGroup) { await say('Create a mix in a group, or send /mixtape with a share code to preview it here.'); return; }
  if (!code && arg.length > 64) { await say('Keep the mixtape name to 64 characters.'); return; }
  const admin = inGroup && await isAdmin(tg, actor, chat);
  if (!code && !admin) { await say('Only a verified group admin can publish this Voice Chat’s setlist.'); return; }
  if (inGroup && absent.has(chat.id)) return;
  const mix = code ? mixtapes.get(code) : mixtapes.create(chat.id, arg);
  if (!mix) {
    await say(code ? 'The share code expired or does not exist.' : 'No recent public tracks are saved for this group. Start a YouTube track with /play, then try /mixtape. Telegram uploads and Blindbeat clips do not count.');
    return;
  }
  const ticket = admin ? mixtapes.offer(mix.code, { chatId: chat.id, actorId: actor.id }) : undefined;
  try {
    const sent = await response.reply(mixCard(mix, emoji, { botUsername: me.username ?? undefined, inGroup, ticket }));
    if (ticket) mixtapes.bind(ticket, sent.id);
    await response.finish();
  } catch (error) {
    if (ticket) mixtapes.discard(ticket);
    throw error;
  }
}

async function startBlindbeat(m: Message, chat: Chat, actor: User, args: string) {
  const response = commandReply(m);
  const say = (body: string) => response.reply(info('Blindbeat', body, emoji));
  if (!authorized) { await say('The playback assistant is offline. See /ping.'); return; }
  if (args.length > 100 || /(?:https?:|tg:|www\.)/i.test(args)) { await say('Use a short genre or song search, not a URL.'); return; }
  if (!await isAdmin(tg, actor, chat)) { await say('Only a verified group admin can start a round.'); return; }
  if (absent.has(chat.id)) return;
  if (requestingUpdate || await updater.waiting() || requestingUpdate) { await say('An update is pending. Try after restart.'); return; }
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
    try { tracks = await findBlindbeatTracks(args, (query, limit) => media.search(query, limit), shutdown.signal); }
    catch (error) { logMediaFailure('Blindbeat lookup failed', error, chat.id); await say('The YouTube provider did not answer the Blindbeat search. Try again shortly.'); return; }
    finally { blindbeatLookups--; }
    if (shutdown.signal.aborted || absent.has(chat.id) || requestingUpdate || await updater.waiting() || requestingUpdate) return;
    if (!await isAdmin(tg, actor, chat) || absent.has(chat.id) || shutdown.signal.aborted || requestingUpdate) return;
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

const previewing = new Set<number>();
async function browse(m: Message, name: 'play' | 'search' | 'playlist' | 'vplay', args: string) {
  if (!args) { await send(m, info('Track preview', 'Try /search <song> or /playlist <YouTube link>. Playback runs in a group Voice Chat.', emoji)); return; }
  if (previewing.has(m.chat.id) || previewing.size >= 8) { await send(m, info('Search busy', 'Wait for the current preview to finish.', emoji)); return; }
  previewing.add(m.chat.id);
  try {
    let tracks: Track[];
    try {
      const ownerPreview = name === 'search' && mayReadPrivateStatus(m.chat, m.sender, cfg.ownerId);
      tracks = name === 'playlist' ? await media.playlist(args) : (await media.candidates(args, ownerPreview)).tracks;
      if (name === 'vplay') tracks = tracks.filter(t => t.source === 'api' && !!t.seconds && t.seconds <= 180);
    } catch (error) {
      logMediaFailure('Preview lookup failed', error, m.chat.id);
      const reason = error instanceof Error && /^(?:Give |Use |Media API|Local YouTube:|Spotify did not|Apple Music did not|SoundCloud did not|JioSaavn did not|Resso did not)/.test(error.message) ?
        error.message : 'The source did not return usable tracks. Try another name or link.';
      await send(m, info('Preview unavailable', reason, emoji));
      return;
    }
    await send(m, browseCard(tracks, emoji));
  } finally { previewing.delete(m.chat.id); }
}
const isPreview = (cmd: string): cmd is 'play' | 'search' | 'playlist' | 'vplay' =>
  ['play', 'search', 'playlist', 'vplay'].includes(cmd);

const isControl = (op: string): op is Operation => ['pause', 'resume', 'skip', 'stop'].includes(op);
async function handle(m: Message, chat: Chat, actor: User, name: MusicCommand, args: string, reply: MusicReply) {
  const status = async (heading: string, body: string) => { await reply(info(heading, body, emoji)); };
  const report = (markup: string) => reply(markup).catch(error => {
    // An unconfirmed receipt is not a failed playback action. Never resend blindly.
    logFailure('telegram', 'Music result card was not confirmed', error instanceof CommandDeliveryError ? error.failure : error, chat.id);
  });
  if (name === 'ping') { await reply(botHealth(emoji, !!authorized, (performance.now() - boot) / 1000)); return; }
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
    const card = await currentLyrics(media, current, emoji).catch(error => {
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
    if (!member || !['member', 'admin', 'creator'].includes(member.status)) {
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
    const ticket = op === 'stop' ? admissions.get(chat.id) : undefined;
    const preparing = op === 'stop' ? rooms.preparing(chat.id) : undefined;
    if (preparing) {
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
    const existing = rooms.view(chat.id);
    const lookupOnly = ticket && !existing.current && !existing.interrupted && existing.run === undefined;
    if (!await mayControl(tg, actor, chat, existing.current?.requestedBy ?? existing.interrupted?.requestedBy ??
        (lookupOnly ? ticket.requestedBy : -1))) {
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
  if (!authorized && name !== 'search') {
    await status('Assistant offline', 'Music playback needs the authorized assistant. /ping shows its state.'); return;
  }
  if (requestingUpdate || await updater.waiting() || requestingUpdate) {
    await status('Update pending', 'Wait for the host update before queuing more music.'); return;
  }
  if (name !== 'search' && settings.mode(chat.id) === 'admins' && !await isAdmin(tg, actor, chat)) {
    await status('Admin play mode', 'Only group admins can start or queue new tracks.'); return;
  }
  if (!args && !(name === 'play' && m.replyToMessage)) {
    await status('Play music', 'Use /play <song>, /search <song>, /playlist <link>, or reply with /play to Telegram audio.'); return;
  }
  if (requestingUpdate || await updater.waiting() || requestingUpdate) {
    await status('Update pending', 'Wait for the host update before queuing more music.'); return;
  }
  if (blocked(chat.id)) { await status('One request at a time', 'A music request is already being prepared.'); return; }
  const logThisPlay = name === 'play' && /^\/play(?:@[a-z0-9_]+)?(?:\s|$)/i.test(m.text.trim());
  const trace = playbackTrace(name === 'playlist' ? '/playlist' : name === 'search' ? '/search' :
    name === 'vplay' ? '/vplay' : '/play', requestSource(args, name === 'playlist'));
  const ticket = name === 'search' ? undefined : admissions.begin(chat.id, actor.id);
  if (name !== 'search' && !ticket) return;
  busy.add(chat.id);
  try {
    const { receipt: note, result: lookup } = await lookupWithReceipt(async () => {
      markCommandTrace(m.raw, 'lookup-start');
      try {
        return await waitForAdmission(ticket, async () => name === 'playlist' ? { tracks: await media.playlist(args), playlist: true as const } :
          !args ? { tracks: [await telegramTrack(tg, m)] } :
            name === 'play' ? media.playRequest(args) : media.candidates(args));
      } finally { markCommandTrace(m.raw, 'lookup-done'); }
    }, () => reply(info('Working on your request',
      name === 'search' ? 'Searching for matching tracks…' : 'Checking the requested source…', emoji), undefined, true, true, logThisPlay))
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
      t.source === 'api' && t.seconds && t.seconds <= 180 ? [{ ...t, video: true }] : []) : result.tracks;
    if (!tracks.length) {
      markCommandTrace(m.raw, 'playback-failed');
      logMediaFailure('Playback lookup failed', new Error('No matching playable tracks.'), chat.id);
      reportPlaybackFailure({ trace, cause: 'source-failed', media: { stage: 'match', reason: 'no-match' } });
      const detail = name === 'vplay' ? 'Try a YouTube video up to three minutes long.' : 'Try a different song or playlist.';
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
        await show(info('Playback unavailable', (error instanceof Error ? error.message : 'Try again.') +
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
dispatcher.onNewMessage(m => {
  const input = readBotCommand(m.text, botHandles);
  if (m.isOutgoing || m.isService || input?.word !== 'logger' ||
      m.chat.type === 'chat' && m.chat.chatType === 'channel') return;
  const scope = ownerScope(m);
  if (!scope || scope.userId !== cfg.ownerId) { markCommandTrace(m.raw, 'owner-only'); return; }
  markCommandTrace(m.raw, 'owner');
  void playbackLogger.command({ chatId: m.chat.id, actorId: scope.userId }, input.args,
    async markup => (await send(m, markup)).id).catch(error => logFailure('logger', 'Playback logger control failed', error, m.chat.id));
  return PropagationAction.Stop;
}, -2);
dispatcher.onNewMessage(m => {
  const input = readBotCommand(m.text, botHandles);
  if (m.isOutgoing || m.isService || !input || !['update', 'updatestatus'].includes(input.word) ||
      m.chat.type === 'chat' && m.chat.chatType === 'channel') return;
  const scope = ownerScope(m);
  if (!updater.isOwner(scope)) { markCommandTrace(m.raw, 'owner-only'); return; }
  markCommandTrace(m.raw, 'owner');
  const args = input.args;
  void (async () => {
    if (input.word === 'updatestatus') {
      const state = await updater.status(scope, revision, args);
      if (state) await send(m, info('Bot update', state, emoji));
      return;
    }
    if (requestingUpdate) { await send(m, updateCard('busy', emoji)); return; }
    requestingUpdate = true;
    try {
      const state = await updater.request(scope, args, occupied);
      if (state === 'queued') pampa.updateRequested();
      if (state) await send(m, updateCard(state, emoji));
    } finally { requestingUpdate = false; }
  })().catch(error => logFailure('update', 'Update command delivery failed', error, m.chat.id));
  return PropagationAction.Stop;
}, -2);
dispatcher.onNewMessage(m => {
  if (m.chat.type === 'chat' && m.chat.id === cfg.scope.loggerId) {
    void announce(m.chat.id).catch(error => logFailure('logger', 'Startup log delivery failed', error, m.chat.id));
  }
}, -3);
let sendingTestReport = false;
dispatcher.onNewMessage(m => {
  if (!testReportRequest(m, cfg.ownerId, botHandles)) {
    if (readBotCommand(m.text, botHandles)?.word === 'test') markCommandTrace(m.raw, 'owner-only');
    return;
  }
  if (!sendingTestReport) {
    sendingTestReport = true;
    void (async () => {
      const file = await readTestReport(revision);
      if (!file) {
        await send(m, info('Test report unavailable',
          'This build has no saved test report. Update to a release built with the new reporter, then send /test again.', emoji));
        return;
      }
      const fileName = 'venommusic-tests' + (revision ? '-' + revision.slice(0, 12) : '') + '.txt';
      await tg.sendMedia(m.chat.inputPeer, { type: 'document', file, fileName, fileMime: 'text/plain' },
        { replyTo: m.id, mustReply: true, silent: true, abortSignal: AbortSignal.timeout(15_000) });
    })().catch(error => logFailure('telegram', 'Test report delivery failed', error, m.chat.id)).finally(() => { sendingTestReport = false; });
  }
  return PropagationAction.Stop;
}, -2);
dispatcher.onNewMessage(m => {
  if (m.isOutgoing || m.isService) return;
  const input = readBotCommand(m.text, botHandles);
  const name = input && canonicalMusicCommand(input.word);
  if (!input || !name) return;
  const parsed = { name, args: input.args };
  const chat = m.chat;
  const actor = chat.type === 'chat' && chat.chatType === 'channel' ? undefined : m.sender;
  const inGroup = group(chat);
  if (inGroup) markCommandTrace(m.raw, 'music');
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
    const ctx: MenuContext = { assistantOnline: !!authorized, mediaConfigured: false, owner: false, inGroup: false };
    if (parsed.name === 'help') void send(m, helpForInput(emoji, ctx, parsed.args)).catch(quiet);
    else if (parsed.name === 'ping') void send(m, botHealth(emoji, !!authorized, (performance.now() - boot) / 1000)).catch(quiet);
    else if (isPreview(parsed.name)) void browse(m, parsed.name, parsed.args).catch(quiet);
    else void send(m, info('Channel commands', 'Use /search, /playlist, /help or /ping here. Playback and group controls need a group Voice Chat.', emoji)).catch(quiet);
    return;
  }
  if (!actor || !human(actor)) return;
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
    const card = parsed.name === 'ping' ? botHealth(emoji, !!authorized, (performance.now() - boot) / 1000) :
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
  const response = commandReply(m);
  void handle(m, chat, actor, parsed.name, parsed.args, response.reply).then(response.finish).catch((error: unknown) => {
    // The send may already have reached Telegram. Don't post another card.
    if (error instanceof CommandDeliveryError) return;
    markCommandTrace(m.raw, 'handler-failed', error);
    reportDiagnostic('music-command-failed');
    logFailure('bot', 'Music command handler failed: ' + parsed.name, error, chat.id);
    return send(m, info('Request not completed', 'Check /now before retrying.', emoji)).catch(error => recordCommandDeliveryFailure(error, m.chat.id));
  });
});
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
    if (!authorized || absent.has(chat.id) || blocked(chat.id) ||
        requestingUpdate || await updater.waiting() || requestingUpdate || blocked(chat.id)) {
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
        () => resolveMixtape(claim.mix.tracks.map(track => track.id), url => media.search(url), ticket.signal));
      if (!tracks.length) { await edit(info('Mixtape unavailable', 'No tracks from this mix could be verified. Open the share code to try again.', emoji)); return; }
      if (absent.has(chat.id) || requestingUpdate || await updater.waiting() || requestingUpdate ||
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
    if (play && (!authorized || absent.has(chat.id) || blocked(chat.id) ||
        requestingUpdate || await updater.waiting() || requestingUpdate || blocked(chat.id))) {
      await answer('Playback is unavailable, busy, or updating.'); return;
    }
    if (play) busy.add(chat.id);
    try {
      const result = await blindbeat.answer(chat.id, actor.id, query.messageId, data);
      await answer(result.notice);
      if (play && result.play && !absent.has(chat.id) && !shutdown.signal.aborted && !requestingUpdate) {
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
    if (!authorized) { await answer('Playback assistant is offline. See /ping.'); return; }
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
    if (requestingUpdate || await updater.waiting() || requestingUpdate) { await answer('The host update is pending.'); return; }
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
  if (!match || retiredPanels.has(chat.id + ':' + query.messageId) || existing.run !== match[1] || !existing.current) { await answer('This player is no longer active.'); return; }
  const op = match[2]!;
  if (op === 'progress') { await answer(playerTiming(existing).notice); return; }
  if (!isControl(op)) {
    const panel = panels.get(chat.id);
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
    if (await rooms.control(chat.id, op, match[1]) && panels.get(chat.id)?.id !== query.messageId) {
      const target = await currentPanel(rooms.view(chat.id), () => rooms.view(chat.id),
        track => covers.get(chat.id, chat.inputPeer, track));
      if (target && panels.get(chat.id)?.id !== query.messageId)
        await editPanel(chat.id, chat.inputPeer, query.messageId, playerCard(target.view, emoji), target.photo, true).catch(() => {});
    }
  } catch (error) { logFailure('playback', 'Button control failed: ' + op, error, chat.id); await edit(info('Control not completed', 'Use /now to check the current stream.', emoji)).catch(() => {}); }
  finally { busy.delete(chat.id); }
})().catch(error => logFailure('telegram', 'Playback button failed', error, query.chat.id)); });
dispatcher.onError((error, update) => {
  if (update.name === 'new_message') markCommandTrace(update.data.raw, 'handler-failed', error);
  reportDiagnostic('dispatcher');
  logFailure('telegram', 'Dispatcher update failed', error, update.name === 'new_message' ? update.data.chat.id : undefined);
  return true;
});
let mediaSetupTimer: ReturnType<typeof setInterval> | undefined;
if (revision && authorized) {
  // Acknowledge this exact process only after bot/assistant authorization
  // and handler installation. An old PID cannot satisfy host verification.
  try { await markReady(cfg.stateDir, revision); }
  catch (error) {
    logFailure('startup', 'Release readiness could not be recorded', error);
    await close();
    throw new Error('Could not write managed release readiness.');
  }
}
console.log(`VenomMusic Next bot ready. Assistant: ${authorized ? 'online' : 'offline'}. Premium catalogue entries: ${emojiCount}.`);
// Both Telegram update paths reach this same managed startup. Provisioning is
// independent of readiness and never replaces a functioning backend on failure.
let mediaProvisionRunning = false;
const managedSetup = revision && process.env.VM_AUTO_MEDIA_SETUP !== '0';
const provisionMedia = async () => {
  if (!managedSetup || mediaProvisionRunning || shutdown.signal.aborted || occupied()) return;
  mediaProvisionRunning = true;
  try {
    if (!await updater.attached() || shutdown.signal.aborted || occupied()) return;
    await provisionManagedMedia(cfg.stateDir, shutdown.signal, stage => {
      autoMediaStage = stage;
      if (stage === 'preparing') return;
      try {
        const refreshed = config();
        const local = refreshed.localYoutube ?? localYoutube;
        const fallback = refreshed.fallbackYoutube ?? fallbackYoutube;
        if (local && stage !== 'verified' && !localYoutube?.wpc && local.wpc) local.wpc = undefined;
        if (fallback && stage !== 'verified' && !fallbackYoutube?.wpc && fallback.wpc) fallback.wpc = undefined;
        if (JSON.stringify([localYoutube, fallbackYoutube]) !== JSON.stringify([local, fallback])) {
          media = createMedia({ ...cfg, localYoutube: local, fallbackYoutube: fallback });
          localYoutube = local;
          fallbackYoutube = fallback;
        }
      } catch (error) { autoMediaStage = 'partial'; logFailure('media', 'Managed media refresh failed', error); }
    }, () => {
      const tools = inspectMediaTools(cfg.stateDir, cfg.ffmpeg, false);
      return tools.ytDlp && tools.ffmpeg && tools.aria2 && tools.runtimes.length === 4 && tools.wpc === 'detected';
    });
  } catch (error) {
    autoMediaStage = 'unavailable';
    logFailure('media', 'Managed YouTube setup verification failed', error);
  } finally { mediaProvisionRunning = false; }
};
mediaSetupTimer = managedSetup ? setInterval(() => { void provisionMedia(); }, 30 * 60_000) : undefined;
mediaSetupTimer?.unref();
void provisionMedia();
void announce().catch(error => logFailure('logger', 'Startup log delivery failed', error, cfg.scope.loggerId));
async function close() {
  if (shutdown.signal.aborted) return;
  shutdown.abort();
  admissions.cancelAll();
  dispatcher.unbind();
  clearInterval(progress);
  clearInterval(autoUpdate);
  clearInterval(mediaSetupTimer);
  await blindbeat.close();
  await rooms.close();
  mixtapes.close();
  settings.close();
  await Promise.allSettled([tg.destroy(), assistant.destroy()]);
  pampa.stop();
}
const terminate = () => { void close().catch(error => { logFailure('shutdown', 'Bot shutdown failed', error); process.exitCode = 1; }); };
process.once('SIGTERM', terminate);
process.once('SIGINT', terminate);
