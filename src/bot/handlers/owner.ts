import { logFailure } from '../../log.js';
import { Dispatcher, PropagationAction } from '@mtcute/dispatcher';
import { TelegramClient } from '@mtcute/node';
import { bindOwnerCommand } from '../owner-command-routing.js';
import { startupAnnouncer } from '../startup.js';
import { ownerScope, updateCard, Updater } from '../../modules/update/controller.js';
import { readTestReport, testReportRequest } from '../../modules/update/test-report.js';
import { PlaybackLogger } from '../../modules/logger/playback.js';
import { info } from '../../ui/cards.js';
import { markCommandTrace } from '../../modules/pampa/diagnostics/runtime-logs.js';
import { installPampa } from '../../modules/pampa/install.js';
import { type BotClients } from '../clients.js';
import { type BotReplies } from '../replies.js';

export function registerOwnerCommands(deps: {
  announce: ReturnType<typeof startupAnnouncer>;
  botHandles: BotClients['botHandles'];
  cfg: BotClients['cfg'];
  dispatcher: Dispatcher;
  emoji: BotClients['emoji'];
  occupied: () => boolean;
  pampa: Awaited<ReturnType<typeof installPampa>>;
  playbackLogger: PlaybackLogger;
  revision: BotClients['revision'];
  send: BotReplies['send'];
  tg: TelegramClient;
  updater: Updater;
  updates: { requesting: boolean };
}) {
  const { announce, botHandles, cfg, dispatcher, emoji, occupied, pampa, playbackLogger, revision, send, tg, updater, updates } = deps;
  bindOwnerCommand(dispatcher, botHandles, ['logger'], (m, input) => {
    const scope = ownerScope(m);
    if (!scope || scope.userId !== cfg.ownerId) { markCommandTrace(m.raw, 'owner-only'); return; }
    markCommandTrace(m.raw, 'owner');
    void playbackLogger.command({ chatId: m.chat.id, actorId: scope.userId }, input.args,
      async markup => (await send(m, markup)).id).catch(error => logFailure('logger', 'Playback logger control failed', error, m.chat.id));
    return PropagationAction.Stop;
  });
  bindOwnerCommand(dispatcher, botHandles, ['update', 'updatestatus'], (m, input) => {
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
      if (updates.requesting) { await send(m, updateCard('busy', emoji)); return; }
      updates.requesting = true;
      try {
        const state = await updater.request(scope, args, occupied);
        if (state === 'queued') pampa.updateRequested();
        if (state) await send(m, updateCard(state, emoji));
      } finally { updates.requesting = false; }
    })().catch(error => logFailure('update', 'Update command delivery failed', error, m.chat.id));
    return PropagationAction.Stop;
  });
  dispatcher.onNewMessage(m => {
    if (m.chat.type === 'chat' && m.chat.id === cfg.scope.loggerId) {
      void announce(m.chat.id).catch(error => logFailure('logger', 'Startup log delivery failed', error, m.chat.id));
    }
  }, -3);
  let sendingTestReport = false;
  bindOwnerCommand(dispatcher, botHandles, ['test'], m => {
    if (!testReportRequest(m, cfg.ownerId, botHandles)) {
      markCommandTrace(m.raw, 'owner-only');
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
  });
}
