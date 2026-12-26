import { logFailure } from '../log.js';
import { Dispatcher } from '@mtcute/dispatcher';
import { TelegramClient } from '@mtcute/node';
import { config } from '../config/env.js';
import { inspectMediaTools } from '../config/media-status.js';
import { provisionManagedMedia } from '../modules/update/media-setup.js';
import { Blindbeat } from '../modules/blindbeat/game.js';
import { Mixtapes } from '../modules/mixtape/mixtape.js';
import { startupAnnouncer } from './startup.js';
import { PlaybackAdmissions } from '../playback/admission.js';
import { Rooms } from '../playback/rooms.js';
import { markReady, Updater } from '../modules/update/controller.js';
import { Settings } from '../modules/settings/store.js';
import { markCommandTrace, reportDiagnostic } from '../modules/pampa/diagnostics/runtime-logs.js';
import { installPampa } from '../modules/pampa/install.js';
import { type BotClients } from './clients.js';
import { type PlayerPanels } from './panels.js';
import type { installLab } from '../modules/lab/install.js';
import { startContainerHealth } from '../tools/container-health.js';

export async function startBotLifecycle(deps: {
  admissions: PlaybackAdmissions;
  lab: ReturnType<typeof installLab>;
  announce: ReturnType<typeof startupAnnouncer>;
  assistant: BotClients['assistant'];
  autoUpdate: ReturnType<typeof setInterval> | undefined;
  blindbeat: Blindbeat;
  cfg: BotClients['cfg'];
  createMedia: BotClients['createMedia'];
  stopPanelEdits: PlayerPanels['stopPanelEdits'];
  dispatcher: Dispatcher;
  emojiCount: number;
  mediaState: BotClients['mediaState'];
  mixtapes: Mixtapes;
  occupied: () => boolean;
  pampa: Awaited<ReturnType<typeof installPampa>>;
  progress: ReturnType<PlayerPanels['startProgress']>;
  recovery: BotClients['recovery'];
  revision: BotClients['revision'];
  rooms: Rooms;
  settings: Settings;
  shutdown: AbortController;
  tg: TelegramClient;
  updater: Updater;
}) {
  const { admissions, lab, announce, assistant, autoUpdate, blindbeat, cfg, createMedia, stopPanelEdits, dispatcher, emojiCount, mediaState, mixtapes, occupied, pampa, progress, recovery, revision, rooms, settings, shutdown, tg, updater } = deps;
  dispatcher.onError((error, update) => {
    if (update.name === 'new_message') markCommandTrace(update.data.raw, 'handler-failed', error);
    reportDiagnostic('dispatcher');
    logFailure('telegram', 'Dispatcher update failed', error, update.name === 'new_message' ? update.data.chat.id : undefined);
    return true;
  });
  let stopContainerHealth: (() => void) | undefined;
  let mediaSetupTimer: ReturnType<typeof setInterval> | undefined;
  if (revision && assistant.account) {
    // Acknowledge this exact process only after bot/assistant authorization
    // and handler installation. An old PID cannot satisfy host verification.
    try { await markReady(cfg.stateDir, revision); }
    catch (error) {
      logFailure('startup', 'Release readiness could not be recorded', error);
      await close();
      throw new Error('Could not write managed release readiness.');
    }
  } else if (revision) {
    // Keep the deployer's authorization gate without requiring a process
    // restart after a transient initial login failure.
    recovery.onOnline = () => {
      recovery.onOnline = undefined;
      if (shutdown.signal.aborted) return;
      void markReady(cfg.stateDir, revision).catch(async error => {
        logFailure('startup', 'Could not write managed release readiness after assistant recovery.', error);
        await close().catch(() => { process.exitCode = 1; });
      });
    };
  }
  stopContainerHealth = startContainerHealth();
  console.log(`VenomMusic Next bot ready. Assistant: ${assistant.online ? 'online' : 'offline'}. Premium catalogue entries: ${emojiCount}.`);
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
        mediaState.stage = stage;
        if (stage === 'preparing') return;
        try {
          const refreshed = config();
          const local = refreshed.localYoutube ?? mediaState.localYoutube;
          const fallback = refreshed.fallbackYoutube ?? mediaState.fallbackYoutube;
          if (local && stage !== 'verified' && !mediaState.localYoutube?.wpc && local.wpc) local.wpc = undefined;
          if (fallback && stage !== 'verified' && !mediaState.fallbackYoutube?.wpc && fallback.wpc) fallback.wpc = undefined;
          if (JSON.stringify([mediaState.localYoutube, mediaState.fallbackYoutube]) !== JSON.stringify([local, fallback])) {
            mediaState.current = createMedia({ ...cfg, localYoutube: local, fallbackYoutube: fallback });
            mediaState.localYoutube = local;
            mediaState.fallbackYoutube = fallback;
          }
        } catch (error) { mediaState.stage = 'partial'; logFailure('media', 'Managed media refresh failed', error); }
      }, () => {
        const tools = inspectMediaTools(cfg.stateDir, cfg.ffmpeg, false);
        return tools.ytDlp && tools.ffmpeg && tools.aria2 && tools.runtimes.length === 4 && tools.wpc === 'detected';
      });
    } catch (error) {
      mediaState.stage = 'unavailable';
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
    stopContainerHealth?.();
    assistant.stopAttempts();
    admissions.cancelAll();
    dispatcher.unbind();
    clearInterval(progress);
    stopPanelEdits();
    clearInterval(autoUpdate);
    clearInterval(mediaSetupTimer);
    await lab.close();
    await blindbeat.close();
    await rooms.close();
    mixtapes.close();
    settings.close();
    await Promise.allSettled([tg.destroy(), assistant.close()]);
    pampa.stop();
  }
  const terminate = () => { void close().catch(error => { logFailure('shutdown', 'Bot shutdown failed', error); process.exitCode = 1; }); };
  process.once('SIGTERM', terminate);
  process.once('SIGINT', terminate);
}
