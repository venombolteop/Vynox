import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import type { FrameData, NTgCalls, StreamDevice } from 'ntgcalls';

export type PlaybackFile = { generation: number; path: string; offset: number;
  video?: { path: string; width: number; height: number; fps: number } };
const audioBytes = 1920;
const audioPeriod = 10;
export function isPlaybackFile(value: unknown): value is PlaybackFile {
  if (!value || typeof value !== 'object') return false;
  const { generation, path, offset, video } = value as PlaybackFile;
  return Number.isSafeInteger(generation) && generation > 0 && typeof path === 'string' && isAbsolute(path) && path.length <= 4096 &&
    Number.isInteger(offset) && offset >= 0 && offset < 720 &&
    (video === undefined || !!video && typeof video.path === 'string' && isAbsolute(video.path) && video.path.length <= 4096 &&
      Number.isInteger(video.width) && video.width >= 2 && video.width <= 1920 && !(video.width % 2) &&
      Number.isInteger(video.height) && video.height >= 2 && video.height <= 1080 && !(video.height % 2) &&
      Number.isInteger(video.fps) && video.fps >= 1 && video.fps <= 30);
}
type Input = { file: FileHandle; bytes: number; pos: number; frame: Buffer; due: number };
type Track = { generation: number; audio: Input; paused: boolean; timer?: ReturnType<typeof setTimeout>; step?: Promise<void> };
const frameData = (): FrameData => ({
  absoluteCaptureTimestampMs: process.hrtime.bigint() / 1_000_000n, rotation: 0, width: 0, height: 0,
});
async function input(path: string, pos: number): Promise<Input> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 720 * 192_000 + audioBytes || pos >= stat.size || stat.size % 4)
      throw new Error('Invalid PCM capture file.');
    return { file, bytes: stat.size, pos, frame: Buffer.alloc(audioBytes), due: 0 };
  } catch (error) { await file.close(); throw error; }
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
    const audio = await input(source.path, source.offset * 192_000);
    try { await configure(); }
    catch (error) { await audio.file.close(); throw error; }
    const track = this.current = { generation: source.generation, audio, paused: false };
    audio.due = performance.now();
    this.schedule(track);
  }

  private schedule(track: Track) {
    if (this.current !== track || track.paused) return;
    const due = track.audio.due;
    track.timer = setTimeout(() => {
      track.step = this.tick(track).then(done => {
        if (done) void this.finish(track, false);
        else this.schedule(track);
      }, () => { void this.finish(track, true); });
    }, Math.max(0, Math.ceil(due - performance.now())));
  }

  private async tick(track: Track) {
    if (this.current !== track || track.paused) return false;
    const now = performance.now(), source = track.audio;
    if (now < source.due) return false;
    if (source.pos >= source.bytes) return true;
    const size = Math.min(source.frame.length, source.bytes - source.pos);
    let read = 0;
    while (read < size) {
      const result = await source.file.read(source.frame, read, size - read, source.pos + read);
      if (!result.bytesRead) throw new Error('Capture file ended unexpectedly.');
      read += result.bytesRead;
    }
    if (this.current !== track || track.paused) return false;
    for (let i = 0; i < audioBytes; i++) this.nativeBytes[i] = i < size ? source.frame[i]! : 0;
    await this.engine.sendExternalFrame(this.key, this.mic, this.nativeBytes as unknown as Buffer, frameData());
    source.pos += read;
    // Preserve the audio cadence, skipping time rather than bursting if the
    // worker was stalled for more than one full frame.
    source.due = Math.max(source.due + audioPeriod, now);
    return false;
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
    track.audio.due = performance.now();
    this.schedule(track);
    return true;
  }

  async detach() {
    const track = this.current;
    if (!track) return;
    this.current = undefined;
    clearTimeout(track.timer);
    await track.step;
    await track.audio.file.close().catch(() => {});
  }
}
