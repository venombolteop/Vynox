import { logFailure } from '../log.js';
import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { PlaybackPreparationCancelled } from './admission.js';
import { mediaDiagnostic, type MediaDiagnostic, type PlaybackTrace } from '../media/failure.js';

export type Track = { source: 'sample' | 'api' | 'telegram'; id: string; title: string; artist?: string; seconds?: number; telegram?: { chat: number; message: number; publicUsername?: string }; video?: true; youtubeBackend?: 'local' };
type Request = Track & { requestedBy: number; label: string; diagnosticTrace?: PlaybackTrace };
export type Loop = 'off' | 'track' | 'queue';
export type PlayView = { current?: Request; interrupted?: Request; interruption?: string; pending: Request[]; paused: boolean; run?: string;
  elapsed: number; failed?: boolean; loop: Loop; votes: number };
export type VoicePhase = 'call-lookup' | 'prepare-media' | 'voice-connect' | 'voice-retry';
export type RoomEvent = {
  phase: 'started' | 'queued' | 'paused' | 'resumed' | 'skipped' | 'ended' | 'finished' | 'interrupted' | 'failed' | 'seeked' | 'reconnected';
  chatId: number; track?: Request; queue?: number; elapsed?: number; startedMs?: number; added?: number;
  media?: MediaDiagnostic; timings?: Readonly<Partial<Record<VoicePhase, number>>>;
  previousPosition?: number; cleared?: number; votes?: number; loop?: Loop;
  cause?: 'slots-full' | 'start-failed' | 'voice-interrupted' | 'source-failed' |
    'call-not-available' | 'call-connection-failed' | 'call-rate-limited' | 'call-join-unconfirmed' | 'call-answer-missing' |
    'call-native-failed' | 'call-muted' | 'call-retry-exhausted' | 'media-prepare-failed';
};
type RoomObserver = (event: RoomEvent) => void;
const maxAdvanceFailures = 3;
const advanceRetryMs = 300;
class SkipPreparation extends PlaybackPreparationCancelled {}
class SlotsFull extends Error {}

function unavailableTrack(error: unknown) {
  const failure = mediaDiagnostic(error);
  const apiCode = failure?.api?.serverCode;
  return failure?.stage === 'download' &&
    (failure.local === 'private' || !!apiCode && ['private', 'unavailable', 'not_found', 'too_long'].includes(apiCode));
}

function cannotAdvance(error: unknown) {
  // TelegramVoice alone decides whether the call can be rejoined safely.
  // In particular, an unconfirmed join must not lead to another join.
  return error instanceof PlaybackPreparationCancelled || error instanceof SlotsFull ||
    startFailure(error).startsWith('call-');
}
export class VoiceStartError extends Error {
  constructor(readonly reason: Extract<NonNullable<RoomEvent['cause']>, `call-${string}`>, message: string, cause?: unknown) { super(message, { cause }); }
}
function startFailure(error: unknown): NonNullable<RoomEvent['cause']> {
  if (error instanceof VoiceStartError) return error.reason;
  if (mediaDiagnostic(error)) return 'media-prepare-failed';
  if (error instanceof Error) {
    switch (error.message) {
      case 'Open Voice Chat and add the playback assistant to this group. Its account must already know the group.':
        return 'call-not-available';
      case 'Audio could not be prepared. Check the source, media API and FFmpeg.':
      case 'Audio could not be prepared. Check local yt-dlp and FFmpeg.':
      case 'HD playback needs more temporary disk space or a shorter video.':
        return 'media-prepare-failed';
    }
  }
  return 'start-failed';
}
export type VoiceClip = { seconds: 7; signal: AbortSignal };
export type PreviewOutcome = 'completed' | 'busy' | 'cancelled' | 'no-call' | 'media' | 'join' | 'muted' | 'stream-ended-early' | 'stream-failed' | 'stream-timeout';
export class PreviewStartError extends Error {
  constructor(readonly stage: 'no-call' | 'media' | 'join' | 'muted', cause?: unknown) { super(stage, { cause }); }
}
type Preview = { abort: AbortController; settle: (outcome: PreviewOutcome) => void;
  timer?: ReturnType<typeof setTimeout>; detach?: () => void };
export interface VoicePort {
  start(chat: number, track: Track, finish: (failed: boolean) => void, offset?: number, clip?: VoiceClip, signal?: AbortSignal, timing?: (stage: VoicePhase, duration: number) => void): Promise<number | void>;
  pause(chat: number): Promise<boolean>;
  resume(chat: number): Promise<boolean>;
  stop(chat: number): Promise<void>;
  /** Session-capable transports detach a track without leaving the voice call. */
  detachTrack?(chat: number): Promise<void>;
  endSession?(chat: number): Promise<void>;
  hasSession?(chat: number): boolean;
  prepareNext?(chat: number, track?: Track): void;
}
type Interrupted = { token: string; track: Request; offset: number; paused: boolean; unstarted?: true };
type Session = { current?: Request; interrupted?: Interrupted; pending: Request[]; paused: boolean; run?: string;
  since: number; elapsed: number; failed?: boolean; loop: Loop; voters: Set<number> };
export type Operation = 'pause' | 'resume' | 'skip' | 'stop';
export type Change = { type: 'loop'; mode: Loop } | { type: 'shuffle' | 'clear' } | { type: 'remove'; index: number };
export class Rooms {
  private readonly rooms = new Map<number, Session>();
  private readonly work = new Map<number, Promise<unknown>>();
  private readonly slots = new Set<number>();
  private readonly idle = new Map<number, ReturnType<typeof setTimeout>>();
  private readonly previews = new Map<number, Preview>();
  private readonly starting = new Map<number, { controller: AbortController; run: string; requestedBy: number }>();
  private readonly cancelling = new Map<number, string>();
  private readonly departing = new Map<number, Promise<void>>();
  private closing = false;
  constructor(private readonly voice: VoicePort, private readonly changed: (id: number, view: PlayView) => void = () => {},
    private readonly now = () => performance.now(), private readonly maxGroups: number = 16, private readonly onEvent: (event: RoomEvent) => void = () => {},
    private readonly idleLeaveMs = 60_000) {}

  private clearIdle(id: number) {
    const timer = this.idle.get(id);
    if (timer) clearTimeout(timer);
    this.idle.delete(id);
  }
  private async endSession(id: number) {
    this.clearIdle(id);
    try {
      if (this.voice.endSession) await this.voice.endSession(id);
      else await this.voice.stop(id);
    } finally { this.slots.delete(id); }
  }
  private async idleSession(id: number) {
    this.clearIdle(id);
    this.voice.prepareNext?.(id);
    if (this.closing || this.departing.has(id) || !this.voice.hasSession?.(id)) {
      this.slots.delete(id);
      return;
    }
    if (this.idleLeaveMs <= 0) { await this.endSession(id); return; }
    const timer = setTimeout(() => {
      void this.serial(id, async () => {
        if (this.idle.get(id) !== timer || this.rooms.get(id)?.current || this.starting.has(id) || this.previews.has(id)) return;
        await this.endSession(id);
      }).catch(() => {});
    }, this.idleLeaveMs);
    timer.unref?.();
    this.idle.set(id, timer);
  }
  private reapDeadIdle() {
    for (const id of this.idle.keys()) if (!this.voice.hasSession?.(id)) {
      this.clearIdle(id);
      this.slots.delete(id);
    }
  }
  private room(id: number) {
    let r = this.rooms.get(id);
    if (!r) {
      r = { pending: [], paused: false, since: 0, elapsed: 0, loop: 'off', voters: new Set() };
      this.rooms.set(id, r);
    }
    return r;
  }
  private serial<T>(id: number, run: () => Promise<T>): Promise<T> {
    const task = (this.work.get(id) ?? Promise.resolve()).catch(() => {}).then(run);
    this.work.set(id, task);
    return task.finally(() => { if (this.work.get(id) === task) this.work.delete(id); });
  }
  private position(r: Session) {
    return Math.floor((r.elapsed + (!r.paused ? Math.max(0, this.now() - r.since) : 0)) / 1000);
  }
  view(id: number): PlayView {
    const r = this.rooms.get(id);
    if (!r) return { pending: [], paused: false, elapsed: 0, loop: 'off', votes: 0 };
    return { current: r.current && { ...r.current }, interrupted: r.interrupted && { ...r.interrupted.track },
      interruption: r.interrupted?.token, pending: r.pending.map(t => ({ ...t })), paused: r.paused,
      elapsed: r.current ? this.position(r) : r.interrupted?.offset ?? 0, run: r.run, failed: r.failed,
      loop: r.loop, votes: r.voters.size };
  }
  private event(chatId: number, event: Omit<RoomEvent, 'chatId'>, onRequest?: RoomObserver) {
    try { this.onEvent({ ...event, chatId }); } catch { /* Observers never change playback. */ }
    try { onRequest?.({ ...event, chatId }); } catch { /* Request logging is best effort. */ }
  }
  enqueue(id: number, track: Request) { return this.enqueueMany(id, [track]); }
  enqueueMany(id: number, tracks: readonly Request[], onRequest?: RoomObserver, admission?: AbortSignal) {
    return this.serial(id, async () => {
      admission?.throwIfAborted();
      if (this.cancelling.has(id)) throw new PlaybackPreparationCancelled();
      if (this.closing) throw new Error('Player is shutting down.');
      if (this.departing.has(id)) throw new Error('The bot is leaving that group.');
      if (this.previews.has(id)) throw new Error('A Blindbeat clip is preparing or playing. Try again in a moment.');
      if (!this.rooms.has(id) && this.rooms.size >= 128) {
        for (const key of this.rooms.keys()) {
          const old = this.rooms.get(key)!;
          if (!this.slots.has(key) && !this.work.has(key) && !old.current && !old.interrupted && !old.pending.length) {
            this.rooms.delete(key); break;
          }
        }
        if (this.rooms.size >= 128) throw new Error('Player is busy. Try again shortly.');
      }
      const r = this.room(id);
      if (!tracks.length || r.pending.length + tracks.length > 30) throw new Error('This would exceed the 30-track queue.');
      // A fresh play request can replace a track that never started; it must
      // not discard a previously playing track or an explicit reconnect.
      const replaces = !r.current && r.interrupted?.unstarted === true;
      const willStart = !r.current && (!r.interrupted || replaces);
      if (replaces) r.pending.unshift(...tracks);
      else r.pending.push(...tracks);
      if (tracks.length > (willStart ? 1 : 0)) this.event(id, {
        phase: 'queued', track: tracks[willStart ? 1 : 0],
        queue: r.pending.length - (willStart ? 1 : 0), added: tracks.length - (willStart ? 1 : 0),
      }, onRequest);
      if (willStart) await this.next(id, r, true, undefined, onRequest);
      this.warmNext(id, r);
      return this.view(id);
    });
  }
  preparing(id: number) {
    const task = this.starting.get(id);
    return task && !task.controller.signal.aborted ? { run: task.run, requestedBy: task.requestedBy } : undefined;
  }
  cancelPreparation(id: number, run: string, onAccepted?: () => void): Promise<boolean> {
    const task = this.starting.get(id);
    const room = this.rooms.get(id);
    if (this.closing || this.departing.has(id) || !room || room.run !== run ||
        !task || task.run !== run || task.controller.signal.aborted) return Promise.resolve(false);
    // Abort the exact current operation now, not behind its download/join.
    const interruption = room.interrupted;
    this.cancelling.set(id, run);
    task.controller.abort(new PlaybackPreparationCancelled());
    try { onAccepted?.(); } catch { /* Observer cannot interrupt serialized cleanup. */ }
    return this.serial(id, async () => {
      // A queued request may already have replaced this attempt. Never
      // clear a newer active/reconnecting run after authorization raced it.
      if (this.rooms.get(id) === room && !room.run && !room.current && room.interrupted === interruption) {
        const cleared = room.pending.length;
        this.rooms.delete(id);
        this.event(id, { phase: 'ended', queue: 0, cleared });
        this.emit(id);
      }
      return true;
    }).finally(() => {
      if (this.cancelling.get(id) === run) this.cancelling.delete(id);
    });
  }
  skipPreparation(id: number, run: string): Promise<boolean> {
    const task = this.starting.get(id);
    if (this.closing || this.departing.has(id) || this.rooms.get(id)?.run !== run ||
        !task || task.run !== run || task.controller.signal.aborted) return Promise.resolve(false);
    // The owning serial operation advances the queue after disposing this run;
    // do not enqueue another action that could skip its successor.
    task.controller.abort(new SkipPreparation());
    return Promise.resolve(true);
  }
  private reportPreparationSkip(id: number, r: Session, track: Request, elapsed = 0) {
    this.event(id, { phase: 'skipped', track, elapsed, queue: r.pending.length });
  }
  control(id: number, op: Operation, expectedRun?: string | null, interruption?: string) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      if (this.closing || this.previews.has(id) || !r || (expectedRun !== undefined && r.run !== (expectedRun ?? undefined)) ||
          (expectedRun === null && r.interrupted?.token !== interruption) ||
          (!r.current && op !== 'stop' && op !== 'skip')) return false;
      const track = r.current ?? r.interrupted?.track;
      const elapsed = r.current ? this.position(r) : r.interrupted?.offset;
      if (op === 'stop') {
        const cleared = r.pending.length;
        r.run = undefined; this.rooms.delete(id);
        await this.endSession(id);
        this.event(id, { phase: 'ended', track, elapsed, queue: 0, cleared });
      } else if (op === 'skip') {
        if (!r.current && !r.interrupted && !r.pending.length) return false;
        this.event(id, { phase: 'skipped', track, elapsed, queue: r.pending.length });
        r.interrupted = undefined;
        await this.next(id, r, false);
      } else if (op === 'pause' && !r.paused) {
        if (!await this.voice.pause(id)) return false;
        r.elapsed += Math.max(0, this.now() - r.since);
        r.paused = true;
        this.event(id, { phase: 'paused', track, elapsed: this.position(r), queue: r.pending.length });
      } else if (op === 'resume' && r.paused) {
        if (!await this.voice.resume(id)) return false;
        r.since = this.now();
        r.paused = false;
        this.event(id, { phase: 'resumed', track, elapsed: this.position(r), queue: r.pending.length });
      } else return false;
      this.emit(id);
      return true;
    });
  }
  change(id: number, change: Change, expectedRun?: string | null) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      if (this.closing || this.previews.has(id) || !r || (expectedRun !== undefined && r.run !== (expectedRun ?? undefined))) return false;
      if (change.type === 'loop') {
        r.loop = change.mode;
      }
      else if (change.type === 'clear') r.pending.length = 0;
      else if (change.type === 'shuffle') {
        for (let i = r.pending.length - 1; i > 0; i--) {
          const j = randomInt(i + 1);
          [r.pending[i], r.pending[j]] = [r.pending[j]!, r.pending[i]!];
        }
      } else if (change.type === 'remove') {
        if (!Number.isInteger(change.index) || change.index < 1 || change.index > r.pending.length) return false;
        r.pending.splice(change.index - 1, 1);
      }
      this.emit(id);
      return true;
    });
  }
  vote(id: number, actor: number, expectedRun: string) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      if (this.closing || !r?.current || r.run !== expectedRun || !Number.isSafeInteger(actor) || actor < 1) return null;
      r.voters.add(actor);
      const count = r.voters.size;
      if (count >= 3) {
        this.event(id, { phase: 'skipped', track: r.current, elapsed: this.position(r), queue: r.pending.length, votes: count });
        await this.next(id, r, false);
      }
      this.emit(id);
      return { count, skipped: count >= 3 };
    });
  }
  seek(id: number, seconds: number, run: string) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      if (this.closing || !r?.current || r.run !== run || !r.current.seconds ||
          !Number.isInteger(seconds) || seconds < 0 || seconds >= r.current.seconds) return false;
      const track = r.current, paused = r.paused, previousPosition = this.position(r);
      await this.retire(id, r);
      try { await this.begin(id, r, track, seconds, paused, 'seeked', previousPosition); }
      catch (error) {
        if (!(error instanceof SkipPreparation)) throw error;
        this.reportPreparationSkip(id, r, track, previousPosition);
        await this.next(id, r, false);
        return false;
      }
      finally { this.emit(id); }
      return true;
    });
  }
  reconnect(id: number, token: string) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      const saved = r?.interrupted;
      if (this.closing || !r || r.current || !saved || saved.token !== token) return false;
      try { await this.begin(id, r, saved.track, saved.offset, saved.paused, 'reconnected'); }
      catch (error) {
        if (!(error instanceof SkipPreparation)) throw error;
        this.reportPreparationSkip(id, r, saved.track, saved.offset);
        await this.next(id, r, false);
        return false;
      }
      finally { this.emit(id); }
      return true;
    });
  }
  private warmNext(id: number, room: Session) {
    if (room.current && this.voice.hasSession?.(id))
      this.voice.prepareNext?.(id, room.loop === 'track' ? undefined : room.pending[0]);
  }
  private emit(id: number) {
    // UI delivery must never turn an already-applied control into a failure.
    const room = this.rooms.get(id);
    if (room) this.warmNext(id, room);
    try { this.changed(id, this.view(id)); }
    catch (error) { logFailure('playback', 'Playback status observer failed.', error, id); }
  }
  private async retire(id: number, r: Session) {
    const playing = !!r.current;
    r.run = undefined; r.current = undefined; r.paused = false; r.elapsed = 0; r.voters.clear();
    if (playing) {
      if (this.voice.detachTrack) await this.voice.detachTrack(id);
      else await this.endSession(id);
    }
  }
  private async next(id: number, r: Session, initial: boolean, fromLoop?: Request, onRequest?: RoomObserver, requeue?: Request) {
    await this.retire(id, r);
    r.interrupted = undefined;
    r.failed = false;
    let failures = 0;
    while (failures < maxAdvanceFailures) {
      if (this.closing || this.departing.has(id)) return;
      const nextTrack = fromLoop ?? r.pending.shift();
      const track = nextTrack ?? requeue;
      fromLoop = undefined;
      if (requeue && nextTrack && r.pending.length < 30) r.pending.push(requeue);
      requeue = undefined;
      if (!track) { await this.idleSession(id); return; }
      try {
        const retryable = (error: unknown) => !initial && !cannotAdvance(error) && !unavailableTrack(error);
        try { await this.begin(id, r, track, 0, false, 'started', undefined, onRequest, retryable); }
        catch (error) {
          if (this.closing || this.departing.has(id) || !retryable(error)) throw error;
          await this.begin(id, r, track, 0, false, 'started', undefined, onRequest, undefined, advanceRetryMs);
        }
        return;
      } catch (error) {
        if (error instanceof SkipPreparation) {
          this.reportPreparationSkip(id, r, track);
          initial = false;
          continue;
        }
        if (this.closing || this.departing.has(id) || cannotAdvance(error)) {
          if (initial) throw error;
          return;
        }
        failures++;
        const unplayable = unavailableTrack(error);
        if (unplayable && r.pending.length > 0) {
          r.pending = r.pending.filter(next => next.id !== track.id || next.source !== track.source || next.video !== track.video);
        }
        if (failures < maxAdvanceFailures && r.pending.length && (!initial || unplayable)) {
          r.interrupted = undefined;
          continue;
        }
        if (initial) throw error;
        return;
      }
    }
  }
  private async begin(id: number, r: Session, track: Request, offset: number, paused: boolean,
    phase: 'started' | 'seeked' | 'reconnected' = 'started', previousPosition?: number, onRequest?: RoomObserver,
    suppressFailure?: (error: unknown) => boolean, retryDelayMs = 0) {
    if (this.closing || this.departing.has(id)) throw new Error('Playback preparation was cancelled.');
    const startedAt = this.now();
    this.clearIdle(id);
    this.reapDeadIdle();
    if (!this.slots.has(id) && Number.isFinite(this.maxGroups) && this.slots.size >= this.maxGroups) {
      r.interrupted = { token: randomUUID(), track, offset, paused, ...(phase === 'started' ? { unstarted: true } : {}) };
      this.event(id, { phase: 'failed', track, elapsed: offset, queue: r.pending.length, cause: 'slots-full' }, onRequest);
      throw new SlotsFull('All playback slots are busy. Use /reconnect when a group finishes.');
    }
    this.slots.add(id);
    const key = randomUUID().replaceAll('-', '').slice(0, 16);
    r.run = key;
    const controller = new AbortController();
    this.starting.set(id, { controller, run: key, requestedBy: track.requestedBy });
    const timings: Partial<Record<VoicePhase, number>> = {};
    const record = (stage: VoicePhase, duration: number) => {
      if (Number.isFinite(duration) && duration >= 0 && duration <= 600_000)
        timings[stage] = (timings[stage] ?? 0) + duration;
    };
    try {
      if (retryDelayMs) await delay(retryDelayMs, undefined, { signal: controller.signal });
      const seconds = await this.voice.start(id, track, failed => {
        void this.serial(id, async () => {
          if (this.closing || this.rooms.get(id) !== r || r.run !== key || !r.current) return;
          const current = r.current;
          if (failed) {
            const position = this.position(r);
            this.event(id, { phase: 'interrupted', track: current, elapsed: position, queue: r.pending.length, cause: 'voice-interrupted' });
            r.interrupted = { token: randomUUID(), track: current, offset: current.seconds ? Math.min(position, current.seconds - 1) : 0, paused: r.paused };
            r.failed = true;
            try { await this.retire(id, r); }
            finally { if (this.voice.detachTrack) await this.endSession(id); }
          } else {
            this.event(id, { phase: 'finished', track: current, elapsed: this.position(r), queue: r.pending.length, loop: r.loop });
            await this.next(id, r, false, r.loop === 'track' ? current : undefined,
              undefined, r.loop === 'queue' ? current : undefined);
          }
          this.emit(id);
        }).catch(error => logFailure('playback', 'Stream-end transition failed', error, id));
      }, offset, undefined, controller.signal, record);
      controller.signal.throwIfAborted();
      // A paused seek/reconnect must not silently resume audio if the engine refuses pause.
      if (paused && !await this.voice.pause(id)) throw new Error('Could not restore the paused playback state.');
      controller.signal.throwIfAborted();
      r.current = typeof seconds === 'number' && seconds > 0 ? { ...track, seconds: offset + Math.ceil(seconds) } : track;
      r.since = this.now(); r.elapsed = offset * 1000; r.paused = paused; r.failed = false; r.interrupted = undefined;
      this.event(id, { phase, track: r.current, elapsed: offset, queue: r.pending.length, startedMs: this.now() - startedAt, timings, loop: r.loop, previousPosition }, onRequest);
    } catch (error) {
      r.run = undefined; r.current = undefined; r.paused = false;
      if (!controller.signal.aborted && !suppressFailure?.(error)) {
        logFailure('playback', 'Playback startup failed: ' + startFailure(error), error, id);
        this.event(id, { phase: 'failed', track, elapsed: offset, queue: r.pending.length, startedMs: this.now() - startedAt, timings, cause: startFailure(error), ...(mediaDiagnostic(error) ? { media: mediaDiagnostic(error) } : {}) }, onRequest);
        r.interrupted = { token: randomUUID(), track, offset, paused, ...(phase === 'started' ? { unstarted: true } : {}) };
        r.failed = true;
      }
      try {
        const keepSession = !controller.signal.aborted || controller.signal.reason instanceof SkipPreparation;
        if (keepSession && !this.closing && !this.departing.has(id) && this.voice.hasSession?.(id)) {
          await this.voice.detachTrack?.(id);
          await this.idleSession(id);
        } else await this.endSession(id);
      } catch (cleanupError) { logFailure('playback', 'Voice cleanup after startup failed', cleanupError, id); }
      throw controller.signal.aborted ? controller.signal.reason : error;
    } finally {
      if (this.starting.get(id)?.controller === controller) this.starting.delete(id);
    }
  }
  /** Blindbeat is not a queue item: nothing is visible via /now, track history, or the playback logger. */
  preview(id: number, track: Track, offset: number, signal?: AbortSignal): Promise<PreviewOutcome> {
    if (this.closing || this.departing.has(id) || signal?.aborted) return Promise.resolve('cancelled');
    if (!Number.isSafeInteger(id) || id >= 0 || track.source !== 'api' || track.video ||
        !Number.isInteger(offset) || offset < 0 || offset > 713) return Promise.resolve('media');
    this.reapDeadIdle();
    const room = this.rooms.get(id);
    if (this.previews.has(id) || this.work.has(id) || room?.current || room?.interrupted || room?.pending.length ||
        !this.slots.has(id) && Number.isFinite(this.maxGroups) && this.slots.size >= this.maxGroups) return Promise.resolve('busy');
    const { promise, resolve } = Promise.withResolvers<PreviewOutcome>();
    const preview: Preview = { abort: new AbortController(), settle: resolve };
    const stopSignal = signal ? AbortSignal.any([signal, preview.abort.signal]) : preview.abort.signal;
    this.previews.set(id, preview);
    this.clearIdle(id);
    this.slots.add(id);
    void this.serial(id, async () => {
      let readyAt: number | undefined;
      const stop = (outcome: PreviewOutcome) => void this.serial(id, () => this.finishPreview(id, preview, outcome))
        .catch(error => logFailure('playback', 'Preview stream-end transition failed', error, id));
      try {
        stopSignal.throwIfAborted();
        const duration = await this.voice.start(id, track, failed => {
          // An engine "connected" state alone is not audio. Even a nominal
          // stream-end callback can arrive before any meaningful playback.
          const elapsed = readyAt === undefined ? 0 : this.now() - readyAt;
          stop(failed ? 'stream-failed' : elapsed < 6_400 ? 'stream-ended-early' : 'completed');
        }, offset, { seconds: 7, signal: stopSignal });
        stopSignal.throwIfAborted();
        if (typeof duration !== 'number' || !Number.isFinite(duration) || duration < 6.9 || duration > 7.1) {
          await this.finishPreview(id, preview, 'media');
          return;
        }
        readyAt = this.now();
        preview.timer = setTimeout(() => stop('stream-timeout'), 9_000);
        preview.timer.unref?.();
        const cancel = () => stop('cancelled');
        stopSignal.addEventListener('abort', cancel, { once: true });
        preview.detach = () => stopSignal.removeEventListener('abort', cancel);
      } catch (error) {
        if (!stopSignal.aborted) logFailure('playback', 'Preview startup failed', error, id);
        await this.finishPreview(id, preview, stopSignal.aborted ? 'cancelled' :
          error instanceof PreviewStartError ? error.stage : 'join');
      }
    }).catch(error => { logFailure('playback', 'Preview worker failed', error, id); preview.settle('join'); });
    return promise;
  }
  previewing(id: number) { return this.previews.has(id); }
  private async finishPreview(id: number, preview: Preview, outcome: PreviewOutcome = 'cancelled') {
    if (this.previews.get(id) !== preview) return;
    if (preview.timer) clearTimeout(preview.timer);
    preview.detach?.();
    try {
      if (this.voice.hasSession?.(id) && !this.departing.has(id) && !this.closing &&
          outcome !== 'stream-failed' && outcome !== 'stream-timeout') {
        await this.voice.detachTrack?.(id);
        await this.idleSession(id);
      } else await this.endSession(id);
    } catch (error) { logFailure('playback', 'Preview voice cleanup failed', error, id); if (outcome === 'completed') outcome = 'stream-failed'; }
    finally { this.previews.delete(id); preview.settle(outcome); }
  }
  occupied() {
    this.reapDeadIdle();
    return this.slots.size > 0 || this.previews.size > 0 || this.work.size > 0 || [...this.rooms.values()].some(r => !!r.current || (!!r.interrupted && !r.interrupted.unstarted) || r.pending.length > 0);
  }
  /** Release just this chat when Telegram confirms bot membership was lost. */
  leave(id: number) {
    const existing = this.departing.get(id);
    if (existing) return existing;
    this.previews.get(id)?.abort.abort();
    this.starting.get(id)?.controller.abort(new Error('Playback preparation was cancelled.'));
    const departure = this.serial(id, async () => {
      const preview = this.previews.get(id);
      if (preview) await this.finishPreview(id, preview);
      const r = this.rooms.get(id);
      if (r) r.run = undefined;
      this.rooms.delete(id);
      if (this.slots.has(id) || r && !this.voice.endSession) await this.endSession(id);
    }).finally(() => this.departing.delete(id));
    this.departing.set(id, departure);
    return departure;
  }
  async close() {
    this.closing = true;
    for (const { controller } of this.starting.values()) controller.abort(new Error('Player is shutting down.'));
    for (const preview of this.previews.values()) preview.abort.abort();
    const previews = [...this.previews].map(([id, preview]) => this.serial(id, () => this.finishPreview(id, preview)));
    const ids = new Set([...this.rooms.keys(), ...this.slots]);
    await Promise.allSettled([...previews, ...[...ids].map(id => this.serial(id, async () => {
      const room = this.rooms.get(id);
      if (room) room.run = undefined;
      this.rooms.delete(id);
      if (this.slots.has(id) || room && !this.voice.endSession) await this.endSession(id);
    }))]);
  }
}
