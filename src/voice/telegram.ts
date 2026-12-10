import type { TelegramClient, tl } from '@mtcute/node';
import { native, isolatedEngine, type Engine } from './engine.js';
import { bounded } from '../bot/time.js';
import type { Media, Audio } from '../media/provider.js';
import { PreviewStartError, type Track, type VoicePort, type VoiceClip } from '../playback/rooms.js';

type Client = Pick<TelegramClient, 'getFullChat' | 'call'> & Partial<Pick<TelegramClient, 'iterDialogs'>>;
type Active = { engine: Engine; audio: Audio; call: tl.TypeInputGroupCall; source: number; joinAttempted: boolean; closing: boolean };
const rpc = { timeout: 12_000, floodSleepThreshold: 0, maxRetryCount: 0 };
export function sourceId(payload: string) {
  const id: unknown = (JSON.parse(payload) as { ssrc?: unknown }).ssrc;
  if (typeof id !== 'number' || !Number.isInteger(id) || id < -2147483648 || id > 4294967295 || id === 0) {
    throw new Error('Invalid voice engine source ID.');
  }
  return id | 0;
}
export class TelegramVoice implements VoicePort {
  private calls = new Map<number, Active>();
  constructor(private readonly assistant: Client, private readonly media: Pick<Media, 'audio'>,
    private readonly openEngine: (chat: number) => Engine = isolatedEngine, private readonly peerHint: (chat: number) => string | undefined = () => undefined) {}
  private async findGroup(chat: number) {
    const hint = this.peerHint(chat);
    const exact = async (peer: Parameters<Client['getFullChat']>[0], timeout: number) => {
      const result = await bounded(this.assistant.getFullChat(peer), timeout);
      const full = result?.full;
      if (result?.id !== chat || (result.raw && 'left' in result.raw && result.raw.left) ||
          !full || !('call' in full) || !full.call) throw new Error('Voice Chat lookup did not return the exact active group.');
      return result;
    };
    const direct = exact(chat, 3200);
    // A slow exact-ID lookup should not make a known public hint wait its full
    // timeout. The hint is still only usable if Telegram returns the exact ID.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const delayed = hint ? new Promise<Awaited<typeof direct>>((resolve, reject) => {
      timer = setTimeout(() => { void exact(hint, 2700).then(resolve, reject); }, 150);
    }) : undefined;
    try { return await (delayed ? Promise.any([direct, delayed]) : direct); }
    catch { /* fall back to bounded dialog scan */ }
    finally { clearTimeout(timer); }
    if (!this.assistant.iterDialogs) return null;
    // Only read enough dialog references to locate this exact group. Do not
    // auto-join any chat or use its username if it resolved to another ID.
    const deadline = Date.now() + 8000;
    for await (const dialog of this.assistant.iterDialogs({ limit: 80 })) {
      if (Date.now() >= deadline) break;
      if (dialog.peer.type === 'chat' && dialog.peer.id === chat) return this.assistant.getFullChat(dialog.peer.inputPeer);
    }
    return null;
  }
  async start(chat: number, track: Track, finish: (failed: boolean) => void, offset = 0, clip?: VoiceClip, playbackSignal?: AbortSignal) {
    const preparation = clip?.signal ?? playbackSignal;
    if (this.calls.has(chat)) throw new Error('Close the current stream before opening another.');
    preparation?.throwIfAborted();
    const target = await bounded(this.findGroup(chat), 12000).catch(() => null);
    preparation?.throwIfAborted();
    const full = target?.full;
    if (!target || target.id !== chat || (target.raw && 'left' in target.raw && target.raw.left) || !full || !('call' in full) || !full.call) {
      if (clip) throw new PreviewStartError('no-call');
      throw new Error('Open Voice Chat and add the playback assistant to this group. Its account must already know the group.');
    }
    preparation?.throwIfAborted();
    const call = full.call;
    const audio = await this.media.audio(track, offset, clip, playbackSignal).catch((error: unknown) => {
      throw clip ? new PreviewStartError('media') : error;
    });
    const key = BigInt(chat);
    let active: Active | undefined;
    try {
      preparation?.throwIfAborted();
      const engine = this.openEngine(chat);
      const opened = Promise.withResolvers<boolean>();
      let running = false;
      let finished = false;
      const done = (failed: boolean) => {
        if (!active?.closing && !finished) { finished = true; finish(failed); }
      };
      engine.onConnectionChange((id, state) => {
        if (id !== key || state.kind !== native.kindNormal) return;
        if (state.state === native.connected) { running = true; opened.resolve(true); }
        if (state.state === native.failed || state.state === native.closed || state.state === native.timedOut) {
          opened.resolve(false);
          if (running) done(true);
        }
      });
      engine.onStreamEnd((id, type, device) => {
        if (running && id === key && type === native.audio && device === native.microphone) done(false);
      });
      active = { engine, audio, call, source: 0, joinAttempted: false, closing: false };
      this.calls.set(chat, active);
      const payload = await engine.createCall(key);
      active.source = sourceId(payload);
      // Match the native library's file-backed flow: configure all capture
      // sources before handing the join payload to the Telegram server.
      await engine.setStreamSources(key, native.capture, {
        microphone: { mediaSource: native.file, sampleRate: 48_000, channelCount: 2, input: audio.path, keepOpen: false },
        ...(audio.video ? { camera: { mediaSource: native.file, width: audio.video.width, height: audio.video.height,
          fps: audio.video.fps, input: audio.video.path, keepOpen: false } } : {}),
      });
      // Joining does not create or end the group's Voice Chat.
      preparation?.throwIfAborted();
      active.joinAttempted = true;
      const result = await this.assistant.call({
        _: 'phone.joinGroupCall', call, joinAs: { _: 'inputPeerSelf' },
        params: { _: 'dataJSON', data: payload }, muted: false, videoStopped: !audio.video,
      }, preparation ? { ...rpc, abortSignal: preparation } : rpc);
      preparation?.throwIfAborted();
      const updates = result._ === 'updates' || result._ === 'updatesCombined' ? result.updates :
        result._ === 'updateShort' ? [result.update] : [];
      const connection = updates.find(u => u._ === 'updateGroupCallConnection' && !u.presentation);
      const selfMuted = updates.some(u => u._ === 'updateGroupCallParticipants' &&
        u.participants.some(p => p.self && p.muted && !p.canSelfUnmute));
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
      if (selfMuted) throw new Error('The assistant is muted by the group.');
      if (connection?._ !== 'updateGroupCallConnection') throw new Error('No audio connection returned.');
      await engine.connect(key, connection.params.data, false);
      preparation?.throwIfAborted();
      const deadline = AbortSignal.timeout(12_000);
      const signal = preparation ? AbortSignal.any([preparation, deadline]) : deadline;
      const connected = await Promise.race([opened.promise, new Promise<boolean>(resolve =>
        signal.addEventListener('abort', () => resolve(false), { once: true }))]);
      preparation?.throwIfAborted();
      if (!connected) throw new Error('Voice Chat connection did not become ready.');
      return audio.seconds;
    } catch (error) {
      if (active) await this.stop(chat);
      else await audio.dispose().catch(() => {});
      preparation?.throwIfAborted();
      if (clip) throw error instanceof PreviewStartError ? error : new PreviewStartError('join');
      throw new Error('Voice Chat connection failed. Check that the assistant can speak in this group.');
    }
  }
  async pause(chat: number) { return await this.calls.get(chat)?.engine.pause(BigInt(chat)) ?? false; }
  async resume(chat: number) { return await this.calls.get(chat)?.engine.resume(BigInt(chat)) ?? false; }
  async stop(chat: number) {
    const active = this.calls.get(chat);
    if (!active) return;
    active.closing = true; this.calls.delete(chat);
    await Promise.allSettled([active.engine.stop(BigInt(chat)), ...(active.joinAttempted && active.source ? [
      this.assistant.call({ _: 'phone.leaveGroupCall', call: active.call, source: active.source }, rpc),
    ] : [])]);
    await active.audio.dispose().catch(() => {});
  }
}
