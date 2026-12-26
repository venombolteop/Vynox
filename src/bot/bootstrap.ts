import { logFailure } from '../log.js';
import { Dispatcher } from '@mtcute/dispatcher';
import { recoverGroupReply } from './recover-reply.js';
import { startupAnnouncer } from './startup.js';
import { PlaybackAdmissions } from '../playback/admission.js';
import { installPampa, pampaCommands } from '../modules/pampa/install.js';
import { group, human, createBotClients } from './clients.js';
import { createBotReplies } from './replies.js';
import { createPlayerPanels } from './panels.js';
import { createBotStores } from './stores.js';
import { createQueueActions } from './queue-actions.js';
import { createBotMenus } from './menus.js';
import { createMusicHandler } from './handlers/music.js';
import { createBrowseHandler } from './handlers/browse.js';
import { createMixtapeHandler } from './handlers/mixtape.js';
import { createBlindbeatHandler } from './handlers/blindbeat.js';
import { createPresenceState } from './presence-state.js';
import { registerPresence } from './presence.js';
import { registerOwnerCommands } from './handlers/owner.js';
import { registerMusicCommands } from './commands.js';
import { registerCallbacks } from './callbacks.js';
import { installLab } from '../modules/lab/install.js';
import { startBotLifecycle } from './lifecycle.js';

export async function runBot() {
  const { hints, know, presenceSeen, absent } = createPresenceState();

  const {
    cfg, emojiCatalog, emoji, emojiCount, emojiFor, updater, revision, tg, shutdown, covers, commandArt,
    createMedia, mediaState, recovery, assistant, boot, startedAt, me, botHandles,
  } = await createBotClients({
    hints,
  });

  const { replyAnchors, playerCard, temporaryPlayCards, checkRichReceipt, send, commandReply, editPanel } = createBotReplies({
    cfg, commandArt, emoji, emojiCount, emojiFor, group, me, shutdown, tg,
  });

  const announce = startupAnnouncer(tg, cfg.scope.loggerId, me, assistant.account, emoji, {
    ownerId: cfg.ownerId, emojiCount, emojiFor, revision, startedAt,
  });

  const { mountPanel, updatePanel, startProgress, getPanel, isRetired, forgetPanel, stopPanelEdits } = createPlayerPanels({
    absent, checkRichReceipt, commandArt, covers, editPanel, emoji, playerCard, replyAnchors, shutdown,
    temporaryPlayCards, tg, viewRoom: chatId => rooms.view(chatId),
  });

  // The view is read only when a panel is mounted, after Rooms is constructed.
  const { settings, playbackLogger, logPlay, mixtapes, rooms, blindbeat, menus, dmStarts, mediaStatus } = createBotStores({
    assistant, cfg, covers, emoji, emojiFor, mediaState, shutdown, tg, updatePanel,
  });

  const progress = startProgress();

  const dispatcher = Dispatcher.for(tg);
  const groupToolCommands = new Set<string>(pampaCommands);
  const busy = new Set<number>();
  const admissions = new PlaybackAdmissions();
  const busyLimit = 16;
  const roomBusy = (chatId: number) => busy.has(chatId) || rooms.previewing(chatId);
  const blocked = (chatId: number) => roomBusy(chatId) || busy.size >= busyLimit;
  const updates = { requesting: false };

  const pampa = await installPampa({
    tg, dispatcher, self: me, stateDir: cfg.stateDir, owner: cfg.ownerId,
    emojiCatalog, commandArt,
    replyAlternates: (chatId, threadId, command) => replyAnchors.recent(chatId, threadId, [command]),
    recoverReply: (context, attempted) => recoverGroupReply(tg, replyAnchors, context, attempted, shutdown.signal),
    updating: async () => updates.requesting || await updater.waiting() || updates.requesting,
    updateStatus: async () => (await updater.status(cfg.ownerId
      ? { mode: 'dm', userId: cfg.ownerId } : undefined, revision)) ?? 'Updater status unavailable.',
  }).catch(async error => {
    logFailure('startup', 'Community storage initialization failed', error);
    clearInterval(progress);
    settings.close();
    await Promise.allSettled([tg.destroy(), assistant.close()]);
    throw new Error('Could not initialize community storage.');
  });
  const lab = installLab({ tg, dispatcher, stateDir: cfg.stateDir, ffmpeg: cfg.ffmpeg, botHandles, botToken: cfg.botToken, shutdown,
    updating: async () => updates.requesting || await updater.waiting() || updates.requesting });
  const occupied = () => lab.occupied() || busy.size > 0 || rooms.occupied() || blindbeat.occupied() || pampa.occupied();
  const autoUpdate = cfg.autoUpdate && revision ? setInterval(() => {
    if (updates.requesting || occupied() || shutdown.signal.aborted) return;
    updates.requesting = true;
    void updater.autoRequest(revision, () => occupied() || shutdown.signal.aborted)
      .then(state => { if (state === 'queued') console.log('Automatic Next update queued while idle.'); })
      .catch(error => logFailure('update', 'Automatic update check failed', error))
      .finally(() => { updates.requesting = false; });
  }, 60_000) : undefined;
  autoUpdate?.unref();

  const { selections, expire, add } = createQueueActions({
    absent, logPlay, rooms, shutdown,
  });

  // Preserve dispatcher registration order and priorities.
  registerPresence({
    absent, admissions, assistant, blindbeat, botHandles, dispatcher, forgetPanel, group,
    groupToolCommands, hints, me, mixtapes, presenceSeen, replyAnchors, rooms, selections,
  });

  const { menuContext, sendMenu } = createBotMenus({
    assistant, cfg, commandReply, emoji, group, me, mediaStatus, menus, pampa,
  });

  const showMixtape = createMixtapeHandler({
    absent, commandReply, emoji, group, me, mixtapes, tg,
  });

  const startBlindbeat = createBlindbeatHandler({
    absent, assistant, blindbeat, blocked, busy, commandReply, editPanel, emoji, know, mediaState, rooms,
    shutdown, tg, updater, updates,
  });

  const browse = createBrowseHandler({
    cfg, emoji, mediaState, send,
  });

  const handle = createMusicHandler({
    add, admissions, assistant, blocked, boot, busy, busyLimit, editPanel, emoji, expire, logPlay,
    mediaState, mountPanel, playbackLogger, playerCard, roomBusy, rooms, selections, settings, shutdown,
    tg, updatePanel, updater, updates,
  });

  registerOwnerCommands({
    announce, botHandles, cfg, dispatcher, emoji, occupied, pampa, playbackLogger, revision, send, tg,
    updater, updates,
  });

  registerMusicCommands({
    absent, assistant, boot, botHandles, browse, cfg, commandReply, dispatcher, dmStarts, emoji, group,
    handle, human, know, send, sendMenu, showMixtape, startBlindbeat,
  });

  registerCallbacks({
    absent, add, admissions, assistant, blindbeat, blocked, busy, cfg, commandArt, covers, dispatcher,
    editPanel, emoji, group, human, know, mediaState, menuContext, menus, mixtapes, mountPanel, pampa,
    getPanel, playbackLogger, playerCard, isRetired, roomBusy, rooms, selections, settings, shutdown, tg,
    updatePanel, updater, updates,
  });

  await startBotLifecycle({
    admissions, announce, assistant, autoUpdate, blindbeat, cfg, createMedia, stopPanelEdits, dispatcher,
    emojiCount, mediaState, mixtapes, occupied, pampa, progress, recovery, revision, rooms, settings, lab,
    shutdown, tg, updater,
  });
}
