import { execFile, spawn } from 'node:child_process';
import { dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { bounded } from '../bot/time.js';
import { previewSourceMaxSeconds } from './limits.js';

const exec = promisify(execFile);
export const decodeFormats = 'mp3,wav,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,flac,aac';
const limits = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', decodeFormats, '-max_alloc', '67108864'];
const environment = { PATH: '/usr/bin:/bin', LC_ALL: 'C' };
export type DecodeSource = { ffmpeg: string; duration: number; limit: number; clip?: true };
export type VideoProfile = { width: number; height: number; fps: number };
export const playableVideoHeight = 1080;

export function playbackVideoProfile(size?: { width?: number; height?: number }): VideoProfile {
  const { width, height } = size ?? {};
  if (typeof width !== 'number' || typeof height !== 'number' ||
    !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 2 || height < 2)
    return { width: 1920, height: playableVideoHeight, fps: 15 };
  const scale = Math.min(1, 1920 / width, playableVideoHeight / height);
  const even = (value: number) => Math.max(2, 2 * Math.floor(value / 2));
  return { width: even(width * scale), height: even(height * scale), fps: 15 };
}

export type DecodeInput = { path: string; offset: number; decoder: DecodeSource; video?: VideoProfile };

export async function probeFile(ffmpeg: string, path: string, signal?: AbortSignal) {
  const probe = isAbsolute(ffmpeg) ? join(dirname(ffmpeg), 'ffprobe') : '/usr/bin/ffprobe';
  const args = ['-v', 'error', ...limits, '-show_entries', 'format=duration:stream=codec_type,duration,width,height',
    '-of', 'json', '-i', path];
  const run = (bin: string) => exec(bin, args, { signal, env: environment, maxBuffer: 16384, timeout: 5000, killSignal: 'SIGKILL' });
  let output;
  try { output = await run(probe); }
  catch (error) {
    if (probe === '/usr/bin/ffprobe' || (error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    output = await run('/usr/bin/ffprobe');
  }
  const data: { streams?: { codec_type?: string; duration?: number | string; width?: number; height?: number }[]; format?: { duration?: number | string } } = JSON.parse(output.stdout);
  const audio = data.streams?.find(s => s.codec_type === 'audio');
  const seconds = (v: unknown) => (typeof v === 'string' || typeof v === 'number') && Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : undefined;
  const video = data.streams?.find(s => s.codec_type === 'video');
  return { audio: !!audio, video,
    duration: seconds(audio?.duration) ?? seconds(data.format?.duration) };
}

export function decoderSeconds({ offset, decoder }: DecodeInput) {
  return Math.max(0, Math.min(decoder.limit, decoder.duration - offset, (decoder.clip ? previewSourceMaxSeconds : decoder.limit) - offset));
}

export function decoderArgs(input: DecodeInput, kind: 'audio' | 'video') {
  const length = decoderSeconds(input);
  if (!isAbsolute(input.path) || !length || !Number.isInteger(input.offset) || input.offset < 0) throw new Error('Invalid decoder input.');
  const common = ['-nostdin', '-loglevel', 'error', ...limits, '-threads', '1', '-filter_threads', '1',
    ...(input.offset ? ['-ss', String(input.offset)] : []), '-i', input.path, '-t', String(length)];
  if (kind === 'audio') return [...common, '-map', '0:a:0', '-vn', '-sn', '-dn', '-ar', '48000', '-ac', '2', '-f', 's16le', 'pipe:1'];
  if (!input.video) throw new Error('Video profile is missing.');
  const { width, height, fps } = input.video;
  const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`;
  return [...common, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf', vf, '-pix_fmt', 'yuv420p', '-threads', '1', '-f', 'rawvideo', 'pipe:1'];
}

/** Pull from bounded OS/Node streams. Do not collect stdout or allow shell interpolation. */
export function openDecoder(input: DecodeInput, kind: 'audio' | 'video') {
  if (!isAbsolute(input.decoder.ffmpeg)) throw new Error('Invalid FFmpeg executable.');
  const process = spawn(input.decoder.ffmpeg, decoderArgs(input, kind), { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  // Never forward FFmpeg's potentially sensitive input metadata or paths.
  process.stderr.resume();
  let failed = false, closed = false, buffered: Buffer = Buffer.alloc(0);
  process.once('error', () => { failed = true; });
  const exited = new Promise<boolean>(resolve => process.once('close', code => resolve(code === 0 && !failed)));
  const iterator = process.stdout[Symbol.asyncIterator]();
  const stop = () => {
    if (!closed) {
      closed = true;
      process.stdout.destroy();
      process.kill('SIGKILL');
    }
  };
  async function close() { stop(); await bounded(exited, 2000).catch(() => {}); }
  async function read(max: number, timeout = 5000): Promise<Buffer> {
    if (!Number.isSafeInteger(max) || max <= 0 || max > 4 * 1024 * 1024) throw new Error('Invalid decoder read size.');
    const out = Buffer.allocUnsafe(max);
    const deadline = performance.now() + timeout;
    let filled = 0;
    try {
      while (filled < max && !closed) {
        if (!buffered.length) {
          const remaining = deadline - performance.now();
          if (remaining <= 0) throw new Error('FFmpeg stopped producing frames.');
          const next = await bounded(iterator.next(), remaining, 'FFmpeg stopped producing frames.');
          if (closed) return Buffer.alloc(0);
          if (next.done) {
            if (!await bounded(exited, 2000)) throw new Error('FFmpeg could not decode this source.');
            break;
          }
          buffered = next.value;
        }
        const take = Math.min(max - filled, buffered.length);
        buffered.copy(out, filled, 0, take);
        buffered = buffered.subarray(take);
        filled += take;
      }
    } catch (error) { if (!closed) throw error; return Buffer.alloc(0); }
    return out.subarray(0, filled);
  }
  return { read, close, stop };
}
