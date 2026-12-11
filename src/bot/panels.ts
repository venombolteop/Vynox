import { logFailure } from '../log.js';
import { TelegramClient, type Chat, type Message } from '@mtcute/node';
import { bounded } from './time.js';
import { replyScope } from './reply-anchors.js';
import { maintainPlayerReply } from './player-reply.js';
import { floodWaitMs, PanelEdits } from './panel-edits.js';
import { richReceiptIssue } from './rich-receipts.js';
import { Rooms, type PlayView } from '../playback/rooms.js';
import { renderPlayerUi } from '../ui/telegram-rich.js';
import { CommandArt } from '../ui/command-art.js';
import { TrackCovers, type TrackPhoto } from '../ui/track-cover.js';
import { type BotClients } from './clients.js';
import { type BotReplies } from './replies.js';
import { keepRecent } from './recent.js';

export function createPlayerPanels(deps: {
  absent: Map<number, number>;
  checkRichReceipt: BotReplies['checkRichReceipt'];
  commandArt: CommandArt;
  covers: TrackCovers;
  editPanel: BotReplies['editPanel'];
  emoji: BotClients['emoji'];
  playerCard: BotReplies['playerCard'];
  replyAnchors: BotReplies['replyAnchors'];
  shutdown: AbortController;
  temporaryPlayCards: WeakSet<Message>;
  tg: TelegramClient;
  viewRoom: Rooms['view'];
}) {
  const { absent, checkRichReceipt, commandArt, covers, editPanel, emoji, playerCard, replyAnchors, shutdown, temporaryPlayCards, tg, viewRoom } = deps;
  type Panel = { peer: Chat['inputPeer']; id: number; queue?: boolean; scope?: number; anchor?: number;
    richRecoveryUsed?: boolean; uncertain?: boolean; editOnly?: boolean };
  const panels = new Map<number, Panel>();
  const revisions = new Map<number, Promise<unknown>>();
  const panelEdits = new PanelEdits();
  const deferredPanelEdits = new Map<number, ReturnType<typeof setTimeout>>();
  const retiredPanels = new Map<string, true>();
  const sameReply = (m: Message | null | undefined) => m?.replyToMessage?.origin === 'same_chat' ? (m.replyToMessage.id ?? undefined) : undefined;
  function mountPanel(chat: Chat, message: Message | number, scope?: number) {
    keepRecent(panels, chat.id, typeof message === 'number'
      ? { peer: chat.inputPeer, id: message, scope: chat.isForum ? scope : 0 }
      : { peer: chat.inputPeer, id: message.id, scope: scope ?? replyScope(message), anchor: sameReply(message), editOnly: temporaryPlayCards.has(message) });
  }
  async function refreshReplyPanel(chatId: number, panel: Panel, markup: string, photo: TrackPhoto | undefined, stillCurrent: () => boolean, edit: () => Promise<Message>) {
    if (panel.uncertain || !stillCurrent()) return;
    if (panel.editOnly) {
      await edit();
      return;
    }
    await maintainPlayerReply({
      canRecoverRich: !panel.richRecoveryUsed,
      stillCurrent,
      // Telegram edits the bot's message by ID, not the message it quotes.
      // A removed reply header alone is not evidence that rich markup was lost.
      edit,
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
  function updatePanel(chatId: number, v: PlayView, periodicActive?: number) {
    const panel = panels.get(chatId);
    if (!panel || shutdown.signal.aborted || absent.has(chatId)) return;
    const defer = (ms: number) => {
      if (!ms) return false;
      if (periodicActive === undefined && !deferredPanelEdits.has(chatId)) {
        const timer = setTimeout(() => {
          deferredPanelEdits.delete(chatId);
          updatePanel(chatId, viewRoom(chatId));
        }, Math.min(ms, 2 ** 31 - 1));
        timer.unref();
        deferredPanelEdits.set(chatId, timer);
      }
      return true;
    };
    if (defer(panelEdits.delay(chatId, periodicActive))) return;
    const task = (revisions.get(chatId) ?? Promise.resolve()).catch(() => {}).then(async () => {
      if (panels.get(chatId) !== panel) return;
      const newest = viewRoom(chatId);
      // An older track-end notification must never overwrite a newer song.
      if (v.run !== newest.run || v.paused !== newest.paused) return;
      const cover = panel.queue ? undefined : await covers.get(chatId, panel.peer, newest.current);
      const photo = commandArt.take(chatId, panel.peer, cover);
      if (panels.get(chatId) !== panel) return;
      const latest = viewRoom(chatId);
      if (latest.run !== newest.run || latest.paused !== newest.paused) return;
      const stillCurrent = () => panels.get(chatId) === panel && !absent.has(chatId) &&
        viewRoom(chatId).run === latest.run && viewRoom(chatId).paused === latest.paused;
      if (!stillCurrent() || defer(panelEdits.delay(chatId, periodicActive))) return;
      const markup = playerCard(latest, emoji, panel.queue);
      const key = (photo?.id.toString() ?? '') + '\n' + markup;
      if (panelEdits.unchanged(chatId, panel.id, key)) return;
      panelEdits.attempt(chatId);
      const edit = () => editPanel(chatId, panel.peer, panel.id, markup, photo, true, true).then(sent => {
        panelEdits.sent(chatId, panel.id, key);
        return sent;
      }, (error: unknown) => {
        if (panelEdits.rejected(error)) panelEdits.sent(chatId, panel.id, key);
        else if (floodWaitMs(error) && stillCurrent()) defer(panelEdits.delay(chatId));
        throw error;
      });
      if (latest.current) await refreshReplyPanel(chatId, panel, markup, photo, stillCurrent, edit);
      else await edit().catch(() => {});
    });
    revisions.set(chatId, task);
    void task.catch(error => logFailure('telegram', 'Background player card refresh failed', error, chatId))
      .finally(() => { if (revisions.get(chatId) === task) revisions.delete(chatId); });
  }
  function startProgress() {
    const progress = setInterval(() => {
      const active: Array<[number, PlayView]> = [];
      for (const [chat, panel] of panels) {
        const current = viewRoom(chat);
        if (current.current && !current.paused && !panel.queue && !panel.uncertain && !absent.has(chat)) active.push([chat, current]);
      }
      for (const [chat, current] of active) {
        if (!revisions.has(chat) && !deferredPanelEdits.has(chat)) updatePanel(chat, current, active.length);
      }
    }, 2500);
    progress.unref();
    return progress;
  }
  const forgetPanel = (chatId: number) => {
    panels.delete(chatId);
    clearTimeout(deferredPanelEdits.get(chatId));
    deferredPanelEdits.delete(chatId);
  };
  const stopPanelEdits = () => {
    for (const timer of deferredPanelEdits.values()) clearTimeout(timer);
    deferredPanelEdits.clear();
  };
  return {
    mountPanel, updatePanel, startProgress, forgetPanel, stopPanelEdits,
    getPanel: (chatId: number) => panels.get(chatId),
    isRetired: (chatId: number, messageId: number) => retiredPanels.has(chatId + ':' + messageId),
  };
}

export type PlayerPanels = ReturnType<typeof createPlayerPanels>;
