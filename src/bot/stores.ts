import { logFailure } from '../log.js';
import { join } from 'node:path';
import { TelegramClient } from '@mtcute/node';
import { inspectMediaTools } from '../config/media-status.js';
import { Blindbeat } from '../modules/blindbeat/game.js';
import { Mixtapes } from '../modules/mixtape/mixtape.js';
import { Rooms, type RoomEvent } from '../playback/rooms.js';
import { DmStartLogger } from '../modules/logger/dm-start.js';
import { PlaybackLogger } from '../modules/logger/playback.js';
import { Settings } from '../modules/settings/store.js';
import { TrackCovers } from '../ui/track-cover.js';
import { MenuSessions } from '../modules/menu/sessions.js';
import { reportPlaybackFailure } from '../modules/pampa/diagnostics/runtime-logs.js';
import { type BotClients } from './clients.js';
import { type PlayerPanels } from './panels.js';

export function createBotStores(deps: {
  assistant: BotClients['assistant'];
  cfg: BotClients['cfg'];
  covers: TrackCovers;
  emoji: BotClients['emoji'];
  emojiFor: BotClients['emojiFor'];
  mediaState: BotClients['mediaState'];
  shutdown: AbortController;
  tg: TelegramClient;
  updatePanel: PlayerPanels['updatePanel'];
}) {
  const { assistant, cfg, covers, emoji, emojiFor, mediaState, shutdown, tg, updatePanel } = deps;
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
  const mixtapes = (() => {
    try { return new Mixtapes(join(cfg.stateDir, 'mixtapes.sqlite')); }
    catch (error) { logFailure('mixtape', 'Persistent mixtape storage unavailable', error); return new Mixtapes(); }
  })();
  const rooms = new Rooms(assistant.port,
    updatePanel, undefined, cfg.scope.max, event => {
      const trace = event.track?.diagnosticTrace;
      if ((event.phase === 'failed' || event.phase === 'interrupted') && trace)
        reportPlaybackFailure({ trace, cause: event.cause, media: event.media, startedMs: event.startedMs });
      try { mixtapes.observe(event); }
      catch (error) { logFailure('mixtape', 'Playback event persistence failed', error, event.chatId); }
    }, cfg.idleLeaveMs);
  const blindbeat = new Blindbeat(rooms, emoji);
  const menus = new MenuSessions();
  const dmStarts = new DmStartLogger(tg, cfg.scope.logDmStarts ? cfg.scope.loggerId : undefined, emoji, shutdown.signal, emojiFor);
  const mediaStatus = () => ({
    mediaConfigured: !!cfg.mediaBase,
    localYoutube: !!mediaState.localYoutube,
    fallbackYoutube: !!mediaState.fallbackYoutube,
    fastYoutubeSearch: mediaState.localYoutube?.fastSearch ? 'local' as const : mediaState.fallbackYoutube?.fastSearch ? 'fallback' as const : undefined,
    mediaTools: inspectMediaTools(cfg.stateDir, cfg.ffmpeg, !!(mediaState.localYoutube ?? mediaState.fallbackYoutube)?.wpc),
    autoMediaStage: mediaState.stage,
  });
  return { settings, playbackLogger, logPlay, mixtapes, rooms, blindbeat, menus, dmStarts, mediaStatus };
}

export type BotStores = ReturnType<typeof createBotStores>;
