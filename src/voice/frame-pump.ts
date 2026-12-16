import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { openDecoder, type DecodeSource } from '../media/ffmpeg-stream.js';
import { isAbsolute } from 'node:path';
import { playbackMaxSeconds, previewSourceMaxSeconds } from '../media/limits.js';
import type { FrameData, NTgCalls, StreamDevice } from 'ntgcalls';

export type PlaybackFile = { generation: number; path: string; offset: number; decoder?: DecodeSource;
  video?: { path: string; width: number; height: number; fps: number } };
const audioBytes = 1920;
const audioPeriod = 10;
export function isPlaybackFile(value: unknown): value is PlaybackFile {
  if (!value || typeof value !== 'object') return false;
  const { generation, path, offset, video, decoder } = value as PlaybackFile;
  return Number.isSafeInteger(generation) && generation > 0 && typeof path === 'string' && isAbsolute(path) && path.length <= 4096 &&
    Number.isInteger(offset) && offset >= 0 && offset < (decoder ? playbackMaxSeconds : previewSourceMaxSeconds) &&
    (decoder === undefined || !!decoder && typeof decoder.ffmpeg === 'string' && isAbsolute(decoder.ffmpeg) &&
      decoder.ffmpeg.length <= 4096 && Number.isFinite(decoder.duration) && decoder.duration > offset && decoder.duration <= (decoder.clip ? previewSourceMaxSeconds : playbackMaxSeconds) &&
      Number.isInteger(decoder.limit) && decoder.limit >= 1 && decoder.limit <= playbackMaxSeconds &&
      (decoder.clip === undefined || decoder.clip === true && decoder.limit === 7 && !video)) &&
    (video === undefined || !!video && typeof video.path === 'string' && isAbsolute(video.path) && video.path.length <= 4096 &&
      Number.isInteger(video.width) && video.width >= 2 && video.width <= 1920 && !(video.width % 2) &&
      Number.isInteger(video.height) && video.height >= 2 && video.height <= 1080 && !(video.height % 2) &&
      Number.isInteger(video.fps) && video.fps >= 1 && video.fps <= 30);
}
type Input = { read(): Promise<Buffer>; stop?(): void; close(): Promise<void> };
type Track = { generation: number; audio: Input; initial?: Buffer; due: number; paused: boolean; timer?: ReturnType<typeof setTimeout>; step?: Promise<void> };
const frameData = (): FrameData => ({
  absoluteCaptureTimestampMs: process.hrtime.bigint() / 1_000_000n, rotation: 0, width: 0, height: 0,
});
async function pcmInput(path: string, pos: number): Promise<Input> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > previewSourceMaxSeconds * 192_000 + audioBytes || pos >= stat.size || stat.size % 4)
      throw new Error('Invalid PCM capture file.');
    return { async read() {
      const size = Math.min(audioBytes, stat.size - pos);
      const frame = Buffer.allocUnsafe(size);
      let read = 0;
      while (read < size) {
        const result = await file.read(frame, read, size - read, pos + read);
        if (!result.bytesRead) throw new Error('Capture file ended unexpectedly.');
        read += result.bytesRead;
      }
      pos += read;
      return frame;
    }, close: () => file.close() };
  } catch (error) { await file.close(); throw error; }
}

async function audioInput(source: PlaybackFile) {
  if (!source.decoder) return pcmInput(source.path, source.offset * 192_000);
  const decoder = openDecoder({ path: source.path, offset: source.offset, decoder: source.decoder }, 'audio');
  return { read: () => decoder.read(audioBytes, 4000), close: decoder.close, stop: decoder.stop };
}
/**
 * The native EOF event contains only chat/device, and a queued native EOF can
 * remove a replacement File reader. Keep NTgCalls in External mode; this worker
 * owns PCM input and emits EOF with the originating track generation. The
 * native camera, if present, is not a queue/end-of-track clock.
 */
export class FramePump {
  private current?: Track;
  // The published 3.0.7 declaration says Buffer, but the N-API binary
  // rejects Buffer/Uint8Array and requires a plain byte array. Only audio uses
  // this bridge; copying full HD I420 frames through it misses the frame budget.
  private readonly nativeBytes = new Array<number>(audioBytes).fill(0);
  constructor(private readonly engine: Pick<NTgCalls, 'sendExternalFrame'>, private readonly key: bigint,
    private readonly mic: StreamDevice, private readonly ended: (generation: number, failed: boolean) => void) {}

  async play(source: PlaybackFile, configure: () => Promise<void>) {
    await this.detach();
    const audio = await audioInput(source);
    let initial: Buffer;
    try {
      initial = await audio.read();
      if (!initial.length) throw new Error('FFmpeg returned no audio frames.');
      await configure();
    } catch (error) { await audio.close(); throw error; }
    const track = this.current = { generation: source.generation, audio, initial, due: performance.now(), paused: false };
    this.schedule(track);
  }

  private schedule(track: Track) {
    if (this.current !== track || track.paused) return;
    const due = track.due;
    track.timer = setTimeout(() => {
      track.step = this.tick(track).then(done => {
        if (done) void this.finish(track, false);
        else this.schedule(track);
      }, () => { void this.finish(track, true); });
    }, Math.max(0, Math.ceil(due - performance.now())));
  }

  private async tick(track: Track) {
    if (this.current !== track || track.paused) return false;
    const now = performance.now();
    if (now < track.due) return false;
    const frame = track.initial ?? await track.audio.read();
    track.initial = undefined;
    if (this.current !== track) return false;
    if (track.paused) { track.initial = frame; return false; }
    if (!frame.length) return true;
    if (frame.length % 4) throw new Error('Invalid PCM frame.');
    for (let i = 0; i < audioBytes; i++) this.nativeBytes[i] = i < frame.length ? frame[i]! : 0;
    await this.engine.sendExternalFrame(this.key, this.mic, this.nativeBytes as unknown as Buffer, frameData());
    track.due = Math.max(track.due + audioPeriod, now);
    return false;
  }

  fail(generation: number) {
    const track = this.current;
    if (track?.generation === generation) void this.finish(track, true);
  }

  private async finish(track: Track, failed: boolean) {
    if (this.current !== track) return;
    await this.detach();
    this.ended(track.generation, failed);
  }

  async pause() {
    const track = this.current;
    if (!track || track.paused) return false;
    track.paused = true;
    clearTimeout(track.timer);
    await track.step;
    return true;
  }
  resume() {
    const track = this.current;
    if (!track?.paused) return false;
    track.paused = false;
    track.due = performance.now();
    this.schedule(track);
    return true;
  }

  async detach() {
    const track = this.current;
    if (!track) return;
    this.current = undefined;
    clearTimeout(track.timer);
    track.audio.stop?.();
    await track.step;
    await track.audio.close().catch(() => {});
  }
}
