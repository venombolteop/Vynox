import { log, logFailure } from '../log.js';
import { Long, TelegramClient, type Chat, type Message, type TextWithEntities, type User } from '@mtcute/node';
import { bounded } from './time.js';
import { ReplyAnchors, replyScope } from './reply-anchors.js';
import { explicitSameChatTarget, recoverGroupReply, replyThreadId } from './recover-reply.js';
import { richReceiptIssue } from './rich-receipts.js';
import { temporaryPlayReply } from './play-reply-anchor.js';
import { canCleanCommand, commandReplyAnchor, cleanHandledCommand } from './command-cleanup.js';
import { type PlayView } from '../playback/rooms.js';
import { ReplyTargetMissing, rpcError, stableReply, renderPlayerUi, renderUi as render } from '../ui/telegram-rich.js';
import { premiumIcon, standard } from '../ui/emoji.js';
import { CommandArt } from '../ui/command-art.js';
import { type TrackPhoto } from '../ui/track-cover.js';
import { playerCard as renderPlayerCard } from '../ui/cards.js';
import { markCommandTrace, reportDiagnostic } from '../modules/pampa/diagnostics/runtime-logs.js';
import { type BotClients, group } from './clients.js';

export class CommandDeliveryError extends Error {
  constructor(readonly failure: unknown) { super('Telegram command delivery did not complete.'); }
}
export function recordCommandDeliveryFailure(error: unknown, chatId?: number) {
  logFailure('telegram', 'Music command delivery failed', error, chatId);
  if (error instanceof ReplyTargetMissing) reportDiagnostic('music-no-reply-target');
  else {
    const code = rpcError(error);
    if (/^FLOOD_(?:PREMIUM_)?WAIT(?:_|$)|^SLOWMODE_WAIT(?:_|$)/.test(code)) reportDiagnostic('flood-wait');
    else reportDiagnostic(code ? 'music-reply-rejected' : 'music-reply-unconfirmed');
  }
}

export function createBotReplies(deps: {
  cfg: BotClients['cfg'];
  commandArt: CommandArt;
  emoji: BotClients['emoji'];
  emojiCount: number;
  emojiFor: BotClients['emojiFor'];
  group: typeof group;
  me: User;
  shutdown: AbortController;
  tg: TelegramClient;
}) {
  const { cfg, commandArt, emoji, emojiCount, emojiFor, group, me, shutdown, tg } = deps;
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
  const sendCardReply = async (m: Message, markup: string, photo?: TrackPhoto, original?: number, _quick = false, strict = false, temporary = false, usageFallback?: string, recoverMissing = false) => {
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
    let attemptedTemporary = false;
    const tryTemporary = async (recovering = false) => {
      if (attemptedTemporary || (recovering ? !recoverMissing : !temporary) ||
          !canCleanCommand(m, recovering || cfg.scope.cleanCommands) || scope === undefined || shutdown.signal.aborted) return;
      attemptedTemporary = true;
      const match = /^<tg-emoji emoji-id="(\d+)">([^<]+)<\/tg-emoji>$/.exec(premiumIcon('MUSIC', emoji));
      const documentId = match?.[1], glyph = match?.[2] ?? standard.MUSIC;
      const icon: TextWithEntities = { text: glyph, ...(documentId ? { entities: [{
        _: 'messageEntityCustomEmoji', offset: 0, length: glyph.length, documentId: Long.fromString(documentId),
      }] } : {}) };
      const sendIcon = (text: TextWithEntities) => bounded(rpcReceipt(tg.sendText(peer, text,
        { silent: true, ...(scope > 1 ? { threadId: scope } : {}),
          abortSignal: AbortSignal.any([AbortSignal.timeout(6500), shutdown.signal]) })), 8000);
      let quote: TextWithEntities | undefined;

      const result = await temporaryPlayReply({
        command: m.id,
        cleanCommand: !recovering,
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
      } else if (!result && !recovering) markCommandTrace(m.raw, 'temporary-play-fallback');
      return result;
    };
    const result = await (async () => {
      try {
        return await tryTemporary() ?? await stableReply(m.id, original, sendTo,
          group(m.chat) || strict ? replyAnchors.recent(m.chat.id, scope, [m.id, ...(original ? [original] : [])]) :
            replyAnchors.before(m.chat.id, scope, m.id), group(m.chat) && scope !== undefined
          ? attempted => recoverGroupReply(tg, replyAnchors, { chatId: m.chat.id, peer, scope, command: m.id,
            explicit: explicitSameChatTarget(m) }, attempted, shutdown.signal) : undefined);
      } catch (error) {
        // Only definite missing targets are safe to recover. Keep player cards
        // as native rich replies, and never send outside a verified topic.
        if (!(error instanceof ReplyTargetMissing) || !group(m.chat) ||
            scope === undefined || shutdown.signal.aborted) throw error;
        if (usageFallback) {
          const sent = await bounded(rpcReceipt(tg.sendText(peer, usageFallback, {
            ...(scope > 1 ? { threadId: scope } : {}), silent: true,
            abortSignal: AbortSignal.any([AbortSignal.timeout(6500), shutdown.signal]),
          })), 8000);
          return { sent, replyTo: undefined };
        }
        const recovered = await tryTemporary(true);
        if (recovered) return recovered;
        throw error;
      }
    })().catch((error: unknown) => {
        markCommandTrace(m.raw, 'reply-failed', error);
        logFailure('telegram', 'Command reply failed', error, m.chat.id);
        throw error;
      });
    markCommandTrace(m.raw, 'reply-sent');
    replyAnchors.add(m.chat.id, scope, result.sent.id);
    if (result.replyTo !== undefined) checkRichReceipt(result.sent, markup, group(m.chat));
    return result;
  };
  const send = async (m: Message, markup: string) => (await sendCardReply(m, markup)).sent;
  const commandReply = (m: Message, recoverMissing = false) => {
    const anchor = commandReplyAnchor(m, cfg.scope.cleanCommands,
      () => replyAnchors.cleanupBefore(m.chat.id, replyScope(m), m.id));
    let keepCommand = anchor.original === undefined;
    let confirmed: number | undefined;
    return {
      reply: async (markup: string, cover?: TrackPhoto, quick = false, strict = false, temporary = false, usageFallback?: string) => {
        // When cleanup is enabled, only erase the command if every outgoing card
        // retained an independent native reply target in this same chat.
        const result = await sendCardReply(m, markup, cover, anchor.original, quick, strict, temporary, usageFallback, recoverMissing).catch((error: unknown) => {
          if (!group(m.chat)) throw error;
          recordCommandDeliveryFailure(error, m.chat.id);
          throw new CommandDeliveryError(error);
        });
        const actualReply = result.sent.replyToMessage;
        if (result.replyTo === undefined || temporaryPlayCards.has(result.sent) || result.sent.chat.id !== m.chat.id || result.replyTo !== anchor.original || actualReply?.origin !== 'same_chat' ||
            actualReply.id !== anchor.original) keepCommand = true;
        confirmed = result.sent.id;
        return result.sent;
      },
      finish: () => !keepCommand ? cleanHandledCommand(anchor.command, confirmed,
        id => bounded(tg.deleteMessagesById(m.chat.inputPeer, [id]), 4500)) : Promise.resolve(),
    };
  };
  const editPanel = (chatId: number, peer: Chat['inputPeer'], id: number, markup: string, photo?: TrackPhoto, strict = true, managed = false) => {
    const artwork = managed ? photo : photo ?? commandArt.peek(chatId);
    // Let the scheduler see FLOOD_WAIT rather than replay stale markup after an mtcute retry.
    const signal = managed ? AbortSignal.any([shutdown.signal, AbortSignal.timeout(12_500)]) : undefined;
    const editor = signal ? tg.withParams({ floodSleepThreshold: 0, maxRetryCount: 0, abortSignal: signal }) : tg;
    const emit = (richMessage: Parameters<Parameters<typeof renderPlayerUi<Message>>[1]>[0]) =>
      editor.editMessage({ chatId: peer, message: id, richMessage });
    return bounded(strict ? renderPlayerUi(markup, emit, artwork, emoji) :
      render(markup, emit, text => editor.editMessage({ chatId: peer, message: id, text }), artwork, emoji), 14000)
      .then(sent => { checkRichReceipt(sent, markup, false); return sent; }, error => {
        if (rpcError(error) !== 'MESSAGE_NOT_MODIFIED') logFailure('telegram', 'Player card edit failed', error, chatId);
        throw error;
      });
  };
  return { replyAnchors, playerCard, temporaryPlayCards, checkRichReceipt, send, commandReply, editPanel };
}

export type BotReplies = ReturnType<typeof createBotReplies>;
export type MusicReply = ReturnType<BotReplies['commandReply']>['reply'];
