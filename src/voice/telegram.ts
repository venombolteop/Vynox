import { inLogChat, log, logFailure } from '../log.js';
import { setTimeout as delay } from 'node:timers/promises';
import { longDownloadThresholdSeconds } from '../media/limits.js';
import { getMarkedPeerId, type TelegramClient, type tl } from '@mtcute/node';
import { native, isolatedEngine, type Engine } from './engine.js';
import { floodWaitMs } from '../bot/flood-wait.js';
import { bounded } from '../bot/time.js';
import { decoderSeconds } from '../media/ffmpeg-stream.js';
import type { Media, Audio } from '../media/provider.js';
import { PreviewStartError, VoiceStartError, type Track, type VoicePhase, type VoicePort, type VoiceClip } from '../playback/rooms.js';

type Client = Pick<TelegramClient, 'getFullChat' | 'call'> & Partial<Pick<TelegramClient, 'iterDialogs'>>;
type Active = { engine: Engine; audio: Audio; track: Track; baseOffset: number; call: tl.TypeInputGroupCall;
  source: number; joinAttempted: boolean; closing: boolean; dead: boolean; video: boolean;
  reusable: boolean; generation: number; finish?: (failed: boolean) => void; preview: boolean };
type Prepared = { track: Track; cancel: AbortController; result: Promise<{ audio: Audio } | { error: unknown }> };
function sameTrack(a: Track, b: Track) {
  return a.source === b.source && a.id === b.id && a.video === b.video &&
    a.telegram?.chat === b.telegram?.chat && a.telegram?.message === b.telegram?.message;
}
const groupLookup = { exactMs: 6_000, dialogMs: 6_000, maxDialogs: 500, maxPeers: 1_024 };
const rpc = { timeout: 12_000, floodSleepThreshold: 0, maxRetryCount: 0 };
const maxJoinWaitMs = 60_000;
const knownRejection = new Set(['GROUPCALL_SSRC_DUPLICATE_MUCH', 'GROUPCALL_INVALID', 'GROUPCALL_FORBIDDEN',
  'JOIN_AS_PEER_INVALID', 'CHAT_ADMIN_REQUIRED', 'CHAT_WRITE_FORBIDDEN', 'DATA_JSON_INVALID', 'PUBLIC_KEY_INVALID']);
const rpcText = (error: unknown) => error && typeof error === 'object' && 'text' in error ? String(error.text) : '';
class JoinFailure extends VoiceStartError {
  constructor(reason: VoiceStartError['reason'], message: string, readonly retryable: boolean, readonly source: number, cause?: unknown, readonly floodWaitMs = 0) {
    super(reason, message, cause);
  }
}
function joinWaitMessage(ms: number) {
  return 'Telegram rate-limited the Voice Chat join. Wait ' + Math.max(1, Math.ceil(ms / 1000)) + ' seconds before retrying.';
}
export function sourceId(payload: string) {
  const id: unknown = (JSON.parse(payload) as { ssrc?: unknown }).ssrc;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < -2147483648 || id > 4294967295 || id === 0) {
    throw new Error('Invalid voice engine source ID.');
  }
  return id | 0;
}
export class TelegramVoice implements VoicePort {
  private groupPeers = new Map<number, tl.TypeInputPeer>();
  private groupLookups = new Map<number, Set<AbortController>>();
  private calls = new Map<number, Active>();
  private prefetch = new Map<number, Prepared>();
  private preparingCount = 0;
  // Telegram limits phone.joinGroupCall on this assistant, not on a single room.
  private joinNotBefore = 0;

  private async waitForJoin(signal?: AbortSignal) {
    const deadline = performance.now() + maxJoinWaitMs;
    for (;;) {
      signal?.throwIfAborted();
      const left = Math.ceil(this.joinNotBefore - performance.now());
      if (left <= 0) return;
      if (this.joinNotBefore > deadline)
        throw new VoiceStartError('call-rate-limited', joinWaitMessage(left));
      await delay(left, undefined, { signal });
    }
  }

  // At most two speculative audio preparations globally and one retained
  // result per room. Prepared assets have the provider's ordinary caps.
  prepareNext(chat: number, track?: Track) {
    const current = this.prefetch.get(chat);
    if (track && current && sameTrack(track, current.track)) return;
    if (current) this.discardPrepared(chat);
    // Public post permissions are checked at use, not speculatively while queued.
    if (!track || track.video || (track.seconds ?? 0) > longDownloadThresholdSeconds || track.telegram?.publicUsername || this.preparingCount >= 2 || this.prefetch.size >= 2) return;
    const cancel = new AbortController();
    this.preparingCount++;
    const result = Promise.resolve().then(() => inLogChat(chat, () => this.media.audio(track, 0, undefined, cancel.signal)))
      .then(audio => ({ audio }), error => ({ error })).finally(() => { this.preparingCount--; });
    this.prefetch.set(chat, { track, cancel, result });
  }

  private discardPrepared(chat: number) {
    const entry = this.prefetch.get(chat);
    if (!entry) return;
    this.prefetch.delete(chat);
    entry.cancel.abort();
    void entry.result.then(result => 'audio' in result ? result.audio.dispose() : undefined).catch(() => {});
  }

  private async audioFor(chat: number, track: Track, offset: number, clip: VoiceClip | undefined, signal?: AbortSignal) {
    const entry = this.prefetch.get(chat);
    if (!clip && offset === 0 && entry && sameTrack(entry.track, track)) {
      this.prefetch.delete(chat);
      const abort = () => entry.cancel.abort(signal?.reason);
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
      try {
        const result = await entry.result;
        if (signal?.aborted) {
          if ('audio' in result) await result.audio.dispose().catch(() => {});
          signal.throwIfAborted();
        }
        if ('audio' in result) return result.audio;
        throw result.error;
      } finally { signal?.removeEventListener('abort', abort); }
    }
    return inLogChat(chat, () => this.media.audio(track, offset, clip, signal));
  }
  hasSession(chat: number) {
    const active = this.calls.get(chat);
    return !!active && active.reusable && !active.dead && !active.closing;
  }
  async detachTrack(chat: number) {
    const active = this.calls.get(chat);
    if (!active) return;
    active.finish = undefined;
    if (!active.reusable || active.dead) { await this.endSession(chat); return; }
    try {
      await active.engine.detachTrack!(BigInt(chat));
      if (active.preview) await active.audio.dispose().catch(() => {});
    }
    catch {
      // Ambiguous IPC cannot safely reuse this capture session.
      await this.endSession(chat);
    }
  }

  /** Replace only capture data. A late EOF is ignored by generation. */
  private async play(active: Active, chat: number, track: Track, finish: (failed: boolean) => void,
    offset: number, clip?: VoiceClip, signal?: AbortSignal) {
    const saved = !clip && !active.preview && sameTrack(active.track, track) &&
      (active.audio.decoder ? offset < active.audio.decoder.duration : offset >= active.baseOffset &&
        offset < active.baseOffset + active.audio.seconds && (!track.video || offset === active.baseOffset));
    const audio = saved ? active.audio : await this.audioFor(chat, track, offset, clip, signal);
    let installed = false;
    try {
      signal?.throwIfAborted();
      if (!this.hasSession(chat) || this.calls.get(chat) !== active) throw new VoiceStartError('call-native-failed', 'Voice Chat connection failed: the voice engine did not become ready.');
      if (clip) {
        const check = await this.assistant.call({ _: 'phone.getGroupParticipants', call: active.call,
          ids: [], sources: [active.source], offset: '', limit: 1 }, { ...rpc, timeout: 3_000, abortSignal: clip.signal });
        const own = check.participants.find(p => p.source === active.source && !p.left && p.peer._ === 'peerUser');
        if (!own) throw new PreviewStartError('join');
        if (own.muted) throw new PreviewStartError('muted');
      }
      if (active.video !== !!audio.video) {
        await this.assistant.call({ _: 'phone.editGroupCallParticipant', call: active.call,
          participant: { _: 'inputPeerSelf' }, videoStopped: !audio.video }, signal ? { ...rpc, abortSignal: signal } : rpc);
        active.video = !!audio.video;
      }
      signal?.throwIfAborted();
      if (!this.hasSession(chat) || this.calls.get(chat) !== active) throw new VoiceStartError('call-native-failed', 'Voice Chat connection failed: the voice engine did not become ready.');
      const position = audio.decoder ? offset : saved ? offset - active.baseOffset : 0;
      // Authorize EOF only for this play. Assign after the worker acknowledges
      // the swap, so an EOF delivered before install cannot finish another track.
      const generation = ++active.generation;
      let ended = false;
      active.finish = () => { ended = true; };
      await active.engine.playFile!(BigInt(chat), { generation, path: audio.path, offset: position, video: audio.video, decoder: audio.decoder });
      if (active.dead || ended || this.calls.get(chat) !== active)
        throw new VoiceStartError('call-native-failed', 'Voice Chat connection failed: the voice engine did not become ready.');
      signal?.throwIfAborted();
      active.finish = finish;
      if (!saved) {
        const previous = active.audio;
        active.audio = audio;
        active.track = track;
        active.baseOffset = offset;
        active.preview = !!clip;
        installed = true;
        await previous.dispose().catch(() => {});
      }
      return audio.decoder ? decoderSeconds({ path: audio.path, offset: position, decoder: audio.decoder }) : audio.seconds - position;
    } catch (error) {
      active.finish = undefined;
      if (['GROUPCALL_INVALID', 'GROUPCALL_FORBIDDEN', 'GROUPCALL_JOIN_MISSING'].includes(rpcText(error))) active.dead = true;
      // Stop capture before releasing the file if the swap was sent.
      if (this.calls.get(chat) === active) await this.detachTrack(chat);
      signal?.throwIfAborted();
      if (error instanceof PreviewStartError || error instanceof VoiceStartError) throw error;
      if (clip) throw new PreviewStartError('join');
      throw Object.assign(new VoiceStartError('call-native-failed',
        'Voice Chat connection failed: the voice engine did not become ready.'), { cause: error });
    } finally { if (!saved && !installed) await audio.dispose().catch(() => {}); }
  }
  constructor(private readonly assistant: Client, private readonly media: Pick<Media, 'audio'>,
    private readonly openEngine: (chat: number) => Engine = isolatedEngine, private readonly peerHint: (chat: number) => string | undefined = () => undefined) {}
  invalidateGroup(chat: number) {
    this.groupPeers.delete(chat);
    const pending = this.groupLookups.get(chat);
    this.groupLookups.delete(chat);
    for (const controller of pending ?? []) controller.abort();
  }

  private async findGroup(chat: number, preparation?: AbortSignal) {
    const controller = new AbortController();
    const pending = this.groupLookups.get(chat) ?? new Set<AbortController>();
    pending.add(controller);
    this.groupLookups.set(chat, pending);
    const signal = preparation ? AbortSignal.any([preparation, controller.signal]) : controller.signal;
    const cached = this.groupPeers.get(chat);
    const hint = this.peerHint(chat);
    let rejectAborted: (reason: unknown) => void;
    const aborted = new Promise<never>((_resolve, reject) => { rejectAborted = reject; });
    // It is possible to leave after a lookup result but before its continuation.
    // Keep the rejection handled even when no competing read is left to await.
    void aborted.catch(() => {});
    const cancel = () => rejectAborted(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    const read = <T>(request: Promise<T>, timeout: number) =>
      bounded(Promise.race([request, aborted]), timeout, 'Voice Chat lookup timed out.');
    const exact = async (peer: Parameters<Client['getFullChat']>[0], timeout: number) => {
      signal.throwIfAborted();
      const result = await read(this.assistant.getFullChat(peer), timeout);
      if (result?.id !== chat || !result.full) throw new Error('Voice Chat lookup did not return the exact group.');
      return result;
    };
    const accept = (result: Awaited<ReturnType<typeof exact>>) => {
      signal.throwIfAborted();
      const { full, raw } = result;
      if (raw && 'left' in raw && raw.left) {
        this.groupPeers.delete(chat);
        return null;
      }
      // Cache only a server-confirmed peer, never a guessed access hash or username.
      const inputPeer = result.inputPeer;
      if ((inputPeer?._ === 'inputPeerChannel' || inputPeer?._ === 'inputPeerChat') && getMarkedPeerId(inputPeer) === chat) {
        this.groupPeers.delete(chat);
        if (this.groupPeers.size >= groupLookup.maxPeers) {
          const oldest = this.groupPeers.keys().next();
          if (!oldest.done) this.groupPeers.delete(oldest.value);
        }
        this.groupPeers.set(chat, inputPeer);
      }
      return 'call' in full && full.call?._ === 'inputGroupCall' ? result : null;
    };
    try {
      const direct = exact(cached ?? chat, groupLookup.exactMs);
      // A server-confirmed username hint is useful when ID resolution is slow,
      // but it cannot stand in for an ID match or for membership checks.
      const hintCancel = new AbortController();
      const hinted = !cached && hint
        ? delay(150, undefined, { signal: AbortSignal.any([signal, hintCancel.signal]) })
          .then(() => exact(hint, groupLookup.exactMs - 150))
        : undefined;
      let lookupCause: unknown;
      try { return accept(await (hinted ? Promise.any([direct, hinted]) : direct)); }
      catch (error) {
        signal.throwIfAborted();
        lookupCause = error instanceof AggregateError ? error.errors.find(e => rpcText(e)) ?? error.errors[0] ?? error : error;
      }
      finally { hintCancel.abort(); }
      if (cached && this.groupPeers.get(chat) === cached) this.groupPeers.delete(chat);
      try { return accept(await exact(chat, groupLookup.exactMs)); }
      catch (error) { signal.throwIfAborted(); if (rpcText(error) || !lookupCause) lookupCause = error; }
      if (!this.assistant.iterDialogs) throw lookupCause;

      // Paginate additional dialogs (including archived ones), but stop at a
      // single deadline even if an individual page RPC is stuck.
      const deadline = performance.now() + groupLookup.dialogMs;
      const dialogs = this.assistant.iterDialogs({ limit: groupLookup.maxDialogs, archived: 'keep' });
      try {
        while (performance.now() < deadline) {
          signal.throwIfAborted();
          const next = await read(dialogs.next(), Math.max(1, deadline - performance.now()));
          if (next.done) break;
          const { peer } = next.value;
          if (peer.type === 'chat' && peer.id === chat) {
            return accept(await exact(peer.inputPeer, Math.max(1, deadline - performance.now())));
          }
        }
      } finally {
        // Async generator return may itself await an outstanding page.
        void dialogs.return?.().catch(() => {});
      }
      throw lookupCause;
    } finally {
      controller.abort();
      signal.removeEventListener('abort', cancel);
      pending.delete(controller);
      if (pending.size === 0 && this.groupLookups.get(chat) === pending) this.groupLookups.delete(chat);
    }
  }
  async start(chat: number, track: Track, finish: (failed: boolean) => void, offset = 0, clip?: VoiceClip, playbackSignal?: AbortSignal, timing?: (stage: VoicePhase, duration: number) => void) {
    const preparation = clip?.signal ?? playbackSignal;
    const measure = async <T>(stage: VoicePhase, work: () => Promise<T>) => {
      const start = performance.now();
      try { return await work(); }
      finally { try { timing?.(stage, performance.now() - start); } catch { /* No observer affects playback. */ } }
    };
    preparation?.throwIfAborted();
    const existing = this.calls.get(chat);
    if (existing && this.hasSession(chat))
      return measure('voice-connect', () => this.play(existing, chat, track, finish, offset, clip, preparation));
    if (existing && !existing.dead) throw new Error('Close the current stream before opening another.');
    if (existing) await this.endSession(chat);
    let lookupError: unknown;
    const lookup = async () => {
      lookupError = undefined;
      const target = await this.findGroup(chat, preparation).catch(error => { lookupError = error; return null; });
      preparation?.throwIfAborted();
      const full = target?.full;
      if (!target || target.id !== chat || (target.raw && 'left' in target.raw && target.raw.left) || !full || !('call' in full)) return;
      return full.call?._ === 'inputGroupCall' ? full.call : undefined;
    };
    let call = await measure('call-lookup', lookup);
    if (!call) {
      const cause = lookupError ?? new Error('No active Voice Chat was verified for this group.');
      logFailure('voice', 'Voice Chat lookup failed', cause, chat);
      if (clip) throw new PreviewStartError('no-call', cause);
      throw new VoiceStartError('call-not-available', 'Open Voice Chat first. The assistant could not verify an active call in this group.', cause);
    }
    const audio = await measure('prepare-media', () => this.audioFor(chat, track, offset, clip, preparation)).catch((error: unknown) => {
      if (!preparation?.aborted) logFailure('voice', 'Media preparation failed', error, chat);
      throw clip ? new PreviewStartError('media', error) : error;
    });
    let transferred = false;
    let priorSource = 0;
    try {
      for (let attempt = 0; ; attempt++) {
        preparation?.throwIfAborted();
        try {
          const current = call;
          await measure('voice-connect', () => this.ensureSession(chat, current, audio, track, offset, finish, preparation, priorSource, clip));
          transferred = true;
          return audio.seconds;
        } catch (error) {
          preparation?.throwIfAborted();
          if (clip) throw error instanceof PreviewStartError ? error : new PreviewStartError('join', error);
          if (!(error instanceof JoinFailure)) throw error;
          if (!error.retryable || attempt > 0) {
            if (attempt > 0 && error.retryable && !error.floodWaitMs) throw new VoiceStartError('call-retry-exhausted',
              'Voice Chat connection failed after an automatic retry. Use /reconnect to try again.', error);
            throw error;
          }
          priorSource = error.source;
          const fresh = await measure('voice-retry', async () => {
            if (error.floodWaitMs) await this.waitForJoin(preparation);
            else await delay(450, undefined, { signal: preparation });
            return lookup();
          });
          // Do not jump to a replacement call after the original one ends.
          if (!fresh || fresh.id !== call.id) {
            const cause = lookupError ?? new Error('The original call ended or was replaced.');
            logFailure('voice', 'Voice Chat retry lookup failed', cause, chat);
            throw new VoiceStartError('call-not-available', 'The original Voice Chat is no longer available.', cause);
          }
          call = fresh;
        }
      }
    } finally {
      if (!transferred) await audio.dispose().catch(error => logFailure('voice', 'Audio disposal failed', error, chat));
    }
  }
  private async ensureSession(chat: number, call: tl.TypeInputGroupCall, audio: Audio, track: Track, offset: number, finish: (failed: boolean) => void,
    preparation: AbortSignal | undefined, priorSource: number, clip?: VoiceClip) {
    const key = BigInt(chat);
    let active: Active | undefined;
    let stage: 'native' | 'join' | 'answer' | 'transport' = 'native';
    let duplicate = false;
    let rejectedWait = 0;
    let transportEnded: string | undefined;
    try {
      const engine = this.openEngine(chat);
      const reusable = !!engine.playFile && !!engine.detachTrack && !!engine.onTrackEnd;
      const opened = Promise.withResolvers<boolean>();
      let running = false;
      let terminal = false;
      let finished = false;
      const done = (failed: boolean) => {
        if (!active?.closing && !finished) { finished = true; finish(failed); }
      };
      engine.onConnectionChange((id, state) => {
        if (id !== key || state.kind !== native.kindNormal || active?.closing) return;
        if (state.state === native.connected) opened.resolve(true);
        if (state.state === native.failed || state.state === native.closed || state.state === native.timedOut) {
          terminal = true; opened.resolve(false);
          const stateName = state.state === native.timedOut ? 'TIMEOUT' : state.state === native.closed ? 'CLOSED' : 'FAILED';
          transportEnded = 'Native transport state ' + stateName;
          if (running && !finished) logFailure('voice', 'Voice stream interrupted', new Error(transportEnded), chat);
          if (active) active.dead = true;
          if (running) {
            if (!reusable) done(true);
            else if (active?.finish) {
              const notify = active.finish;
              active.finish = undefined;
              notify(true);
            } else if (active && this.calls.get(chat) === active) void this.endSession(chat).catch(() => {});
          }
        }
      });
      engine.onStreamEnd((id, type, device) => {
        if (reusable || id !== key || type !== native.audio || device !== native.microphone || active?.closing) return;
        if (running) { if (!finished) log('debug', 'voice', 'Voice stream reached end of audio', chat); done(false); }
        else {
          transportEnded ??= 'Audio stream ended before playback became ready.';
          // Don't mark an already-drained source as playing; it has no later EOF to free the slot.
          terminal = true;
          opened.resolve(false);
        }
      });
      active = { engine, audio, track, baseOffset: offset, call, source: 0, joinAttempted: false, closing: false,
        dead: false, reusable, video: !!audio.video, generation: 1, preview: !!clip, finish };
      engine.onTrackEnd?.((generation, failed) => {
        if (!active || active.closing || !active.reusable || active.generation !== generation || !active.finish) return;
        if (failed) logFailure('voice', 'Voice stream interrupted', new Error('Native media stream failed.'), chat);
        else log('debug', 'voice', 'Voice stream reached end of audio', chat);
        if (!running) { terminal = true; return; }
        const notify = active.finish;
        active.finish = undefined;
        if (failed) active.dead = true;
        notify(failed);
      });
      this.calls.set(chat, active);
      const payload = await engine.createCall(key);
      active.source = sourceId(payload);
      if (active.source === priorSource) throw new Error('Voice engine did not assign a fresh source.');
      // Register the capture capabilities before starting Telegram transport,
      // without consuming any file frames until the connection is ready.
      await engine.setStreamSources(key, native.capture, {
        microphone: { mediaSource: reusable ? native.external : native.file, sampleRate: 48_000, channelCount: 2, input: reusable ? '' : audio.path, keepOpen: false },
        ...(audio.video ? { camera: { mediaSource: reusable ? native.external : native.file, width: audio.video.width, height: audio.video.height,
          fps: audio.video.fps, input: reusable ? '' : audio.video.path, keepOpen: false } } : {}),
      });
      // Joining does not create or end the group's Voice Chat.
      preparation?.throwIfAborted();
      await this.waitForJoin(preparation);
      preparation?.throwIfAborted();
      stage = 'join';
      active.joinAttempted = true;
      const result = await this.assistant.call({
        _: 'phone.joinGroupCall', call, joinAs: { _: 'inputPeerSelf' },
        params: { _: 'dataJSON', data: payload }, muted: false, videoStopped: !audio.video,
      }, preparation ? { ...rpc, abortSignal: preparation } : rpc).catch((error: unknown) => {
        const code = rpcText(error);
        rejectedWait = floodWaitMs(error);
        if (rejectedWait) this.joinNotBefore = Math.max(this.joinNotBefore, performance.now() + rejectedWait);
        if (rejectedWait || knownRejection.has(code)) {
          active!.joinAttempted = false; // Telegram explicitly rejected this join.
          duplicate = code === 'GROUPCALL_SSRC_DUPLICATE_MUCH';
        }
        throw error;
      });
      stage = 'answer';
      preparation?.throwIfAborted();
      const updates = result._ === 'updates' || result._ === 'updatesCombined' ? result.updates :
        result._ === 'updateShort' ? [result.update] : [];
      const connection = updates.find(u => u._ === 'updateGroupCallConnection' && !u.presentation);
      const selfMuted = updates.some(u => u._ === 'updateGroupCallParticipants' &&
        u.participants.some(p => p.self && !p.left && p.muted && !p.canSelfUnmute));
      if (clip) {
        const joined = updates.flatMap(u => u._ === 'updateGroupCallParticipants' ? u.participants : []);
        if (joined.some(p => p.self && p.muted && !p.left)) throw new PreviewStartError('muted');
        let own = joined.find(p => p.source === active!.source && !p.left);
        if (!own) {
          // Query only the exact source this assistant asked Telegram to join.
          const check = await this.assistant.call({
            _: 'phone.getGroupParticipants', call, ids: [], sources: [active.source], offset: '', limit: 1,
          }, { ...rpc, timeout: 3_000, abortSignal: clip.signal });
          own = check.participants.find(p => p.source === active!.source && !p.left);
        }
        if (!own || own.peer._ !== 'peerUser') throw new PreviewStartError('join');
        if (own.muted) throw new PreviewStartError('muted');
      }
      if (selfMuted) throw new VoiceStartError('call-muted', 'Telegram reports that the assistant cannot unmute itself in this Voice Chat.');
      if (connection?._ !== 'updateGroupCallConnection') throw new Error('No audio connection returned.');
      stage = 'transport';
      await engine.connect(key, connection.params.data, false);
      preparation?.throwIfAborted();
      const deadline = AbortSignal.timeout(12_000);
      const signal = preparation ? AbortSignal.any([preparation, deadline]) : deadline;
      const connected = !signal.aborted && await Promise.race([opened.promise, new Promise<boolean>(resolve =>
        signal.addEventListener('abort', () => resolve(false), { once: true }))]);
      preparation?.throwIfAborted();
      if (!connected || terminal) throw new Error(transportEnded ?? 'Voice Chat connection did not become ready.');
      if (reusable) {
        await engine.playFile!(key, { generation: active.generation, path: audio.path, offset: audio.decoder ? offset : 0, video: audio.video, decoder: audio.decoder });
        preparation?.throwIfAborted();
        if (terminal) throw new Error(transportEnded ?? 'Voice Chat connection did not become ready.');
      }
      running = true;
    } catch (error) {
      const cleaned = active ? await this.release(chat, active) : true;
      preparation?.throwIfAborted();
      logFailure('voice', 'Voice Chat ' + stage + ' failed', error, chat);
      if (error instanceof PreviewStartError || error instanceof VoiceStartError) throw error;
      const retryable = cleaned && (rejectedWait ? rejectedWait <= maxJoinWaitMs :
        duplicate || stage === 'native' || stage === 'answer' || stage === 'transport');
      const reason = rejectedWait ? 'call-rate-limited' : stage === 'join' ? (active?.joinAttempted ? 'call-join-unconfirmed' : 'call-connection-failed')
        : stage === 'answer' ? 'call-answer-missing' : 'call-native-failed';
      const message = rejectedWait ? joinWaitMessage(Math.max(0, this.joinNotBefore - performance.now())) : stage === 'join' && active?.joinAttempted
        ? 'Voice Chat connection failed: Telegram did not confirm the join.'
        : stage === 'join' ? 'Voice Chat connection failed: Telegram rejected the join.'
        : stage === 'answer' ? 'Voice Chat connection failed: no audio connection was returned.'
        : 'Voice Chat connection failed: the voice engine did not become ready.';
      throw new JoinFailure(reason, message, retryable, active?.source ?? 0, error, rejectedWait);
    }
  }
  async pause(chat: number) { return await this.calls.get(chat)?.engine.pause(BigInt(chat)) ?? false; }
  async resume(chat: number) { return await this.calls.get(chat)?.engine.resume(BigInt(chat)) ?? false; }
  async stop(chat: number) { await this.endSession(chat); }
  async endSession(chat: number) {
    this.discardPrepared(chat);
    const active = this.calls.get(chat);
    if (!active) return;
    await this.release(chat, active);
    await active.audio.dispose().catch(error => logFailure('voice', 'Audio disposal failed', error, chat));
  }
  private async release(chat: number, active: Active) {
    active.closing = true;
    if (this.calls.get(chat) === active) this.calls.delete(chat);
    const results = await Promise.allSettled([Promise.resolve().then(() => active.engine.stop(BigInt(chat))),
      ...(active.joinAttempted && active.source ? [Promise.resolve().then(() =>
        this.assistant.call({ _: 'phone.leaveGroupCall', call: active.call, source: active.source }, rpc))] : [])]);
    for (const [index, result] of results.entries()) if (result.status === 'rejected')
      logFailure('voice', index ? 'Telegram Voice Chat leave failed' : 'Native voice worker stop failed', result.reason, chat);
    return results.every(result => result.status === 'fulfilled');
  }
}
