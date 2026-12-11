import { logFailure } from '../log.js';
import { type User } from '@mtcute/node';
import { type PlaybackTrace } from '../media/failure.js';
import { PlaybackPreparationCancelled } from '../playback/admission.js';
import { Rooms, type Track } from '../playback/rooms.js';
import { markCapturedCommandTrace, reportPlaybackFailure, type CommandTraceHandle } from '../modules/pampa/diagnostics/runtime-logs.js';
import { type BotStores } from './stores.js';

export type Selection = { group: number; actor: number; messageId?: number; tracks: Track[]; expires: number; logPlay?: boolean; trace: PlaybackTrace; command?: CommandTraceHandle };

export function createQueueActions(deps: {
  absent: Map<number, number>;
  logPlay: BotStores['logPlay'];
  rooms: Rooms;
  shutdown: AbortController;
}) {
  const { absent, logPlay, rooms, shutdown } = deps;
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
  return { selections, expire, add };
}

export type QueueActions = ReturnType<typeof createQueueActions>;
