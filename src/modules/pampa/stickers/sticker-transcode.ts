// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-stickers');

export type StickerMediaKind = 'image' | 'static' | 'gif' | 'video' | 'tgs' | 'webm';
export type StickerOperation = 'kang' | 'convert' | 'rotate';
type AssetBytes = { data: Buffer; filename: string; mime: string };
export type StickerAsset = AssetBytes & (
  | { kind: 'staticSticker'; width: number; height: number }
  | { kind: 'videoSticker'; width: number; height: number; duration?: number }
  | { kind: 'photo' | 'gif' | 'video' }
);

const run = promisify(execFile);
const MAX_INPUT = 12 * 1024 * 1024;
// Still decode handles only one frame; retain the lower cap for multi-frame inputs.
const MAX_STILL_PIXELS = 24_000_000;
const MAX_MOTION_PIXELS = 9_437_184;
const MAX_CONVERSION = 6 * 1024 * 1024;
const MAX_ACTIVE = 2;
const MAX_TGS_JSON = 512 * 1024;
const DURATION = 3;
const FRAME_SIZE = 256;
const TGS_FPS = 15;
let active = 0;

export class StickerTranscodeError extends Error {}

// TDLib's get_max_sticker_file_size distinguishes custom emoji from regular stickers:
// https://github.com/tdlib/td/blob/master/td/telegram/StickerFormat.cpp
export function stickerByteLimit(video: boolean, customEmoji: boolean): number {
  return (customEmoji ? (video ? 64 : 128) : (video ? 256 : 512)) * 1024;
}

/** Allow exact local media containers; never pass playlist/document formats or user path/URL input to FFmpeg. */
function formatFor(bytes: Buffer, kind: StickerMediaKind): string | undefined {
  if (bytes.length < 12) return;
  const gif = /^(GIF87a|GIF89a)$/.test(bytes.toString('ascii', 0, 6));
  const png = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  const webm = bytes.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex'));
  const mp4 = ['ftyp', 'moov', 'mdat', 'wide', 'free'].includes(bytes.toString('ascii', 4, 8));
  if ((kind === 'image' || kind === 'static') && (png || jpeg || webp)) return png ? 'png_pipe' : jpeg ? 'jpeg_pipe' : 'webp_pipe';
  if ((kind === 'gif' || kind === 'video') && gif) return 'gif';
  if ((kind === 'video' || kind === 'gif' || kind === 'webm') && webm) return 'matroska,webm';
  if ((kind === 'video' || kind === 'gif') && mp4) return 'mov,mp4,m4a,3gp,3g2,mj2';
}

const tgsRenderScript = String.raw`
import { readFileSync, openSync, closeSync, writeFileSync } from 'node:fs';
const [modulePath, input, output, count] = process.argv.slice(1);
const { createCanvas, LottieAnimation } = await import(modulePath);
const a = LottieAnimation.loadFromData(readFileSync(input));
if (![100, 512].includes(a.width) || a.height !== a.width || !Number.isFinite(a.duration) || a.duration <= 0 || a.duration > 3.001 ||
    !Number.isFinite(a.fps) || a.fps < 1 || a.fps > 60 || !Number.isFinite(a.frames) || a.frames < 0.999 || a.frames > 180.001)
  throw new Error('Invalid TGS animation.');
const ctx = createCanvas(256, 256).getContext('2d');
const size = Number(count);
const fd = openSync(output, 'wx', 0o600);
try {
  for (let i = 0; i < size; i++) {
    ctx.clearRect(0, 0, 256, 256);
    a.seekFrame(Math.min(Math.round(a.frames) - 1, Math.floor(i * a.fps / 15)));
    a.render(ctx, { x: 0, y: 0, width: 256, height: 256 });
    writeFileSync(fd, ctx.getImageData(0, 0, 256, 256).data);
  }
} finally { closeSync(fd); }
`;

function tgsData(bytes: Buffer) {
  if (bytes.length > 64 * 1024 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) throw new Error('Invalid TGS.');
  const data = gunzipSync(bytes, { maxOutputLength: MAX_TGS_JSON }).toString('utf8');
  const root: unknown = JSON.parse(data);
  if (!root || typeof root !== 'object' || Array.isArray(root)) throw new Error('Invalid TGS.');
  const { w, h, fr, ip, op, fonts, chars, layers } = root as Record<string, unknown>;
  if ((w !== 512 && w !== 100) || h !== w || typeof fr !== 'number' || fr < 1 || fr > 60 ||
      typeof ip !== 'number' || typeof op !== 'number' || ip < 0 || op <= ip || op > 180 ||
      (op - ip) / fr > 3 || fonts || chars || !Array.isArray(layers) || !layers.length) throw new Error('Invalid TGS.');
  let nodes = 0, layerCount = 0;
  const scan = (value: unknown, depth: number) => {
    if (++nodes > 35_000 || depth > 40) throw new Error('TGS exceeds complexity limit.');
    if (Array.isArray(value)) {
      for (const item of value) scan(item, depth + 1);
    } else if (value && typeof value === 'object') {
      const node = value as Record<string, unknown>;
      if (node.ty === 2 || node.ty === 5 || node.ty === 6 || typeof node.p === 'string' ||
          typeof node.u === 'string' || typeof node.x === 'string') throw new Error('TGS uses unsupported resources.');
      if (Array.isArray(node.layers)) {
        layerCount += node.layers.length;
        if (layerCount > 128) throw new Error('TGS has too many layers.');
      }
      for (const item of Object.values(node)) scan(item, depth + 1);
    }
  };
  scan(root, 0);
  const frames = Math.max(1, Math.floor((op - ip) * TGS_FPS / fr));
  return { data, frames };
}

const rotateFilter = (angle: number) => angle % 360 === 0 ? ''
  : `,rotate=${angle}*PI/180:ow=ceil(rotw(${angle}*PI/180)/2)*2:oh=ceil(roth(${angle}*PI/180)/2)*2:c=none`;

async function output(path: string, limit: number) {
  const file = await stat(path).catch(error => {
    log.debug('Sticker output stat failed', error);
    return null;
  });
  if (!file?.isFile() || file.size < 1 || file.size > limit) return;
  return readFile(path);
}

function isMissing(error: unknown) {
  return error !== null && typeof error === 'object' && 'code' in error && error.code === 'ENOENT';
}

export async function transcodeSticker(bytes: Buffer, kind: StickerMediaKind, operation: StickerOperation,
  degrees = 0, settings: { customEmoji?: boolean } = {}): Promise<StickerAsset> {
  if (!Buffer.isBuffer(bytes) || !bytes.length || bytes.length > MAX_INPUT) {
    throw new StickerTranscodeError('Use an image or clip up to 12 MB.');
  }
  if (operation === 'rotate' && (!Number.isFinite(degrees) || degrees < 0 || degrees > 360)) {
    throw new StickerTranscodeError('Choose a rotation from 0 to 360 degrees.');
  }
  if (!['kang', 'convert', 'rotate'].includes(operation)) throw new StickerTranscodeError('Unknown media operation.');
  const format = kind === 'tgs' ? undefined : formatFor(bytes, kind);
  if (!format && kind !== 'tgs') throw new StickerTranscodeError('Telegram did not provide a supported image, sticker, GIF or video.');
  if (active >= MAX_ACTIVE) throw new StickerTranscodeError('Media conversion is busy. Try again in a moment.');

  const executable = process.env.VM_FFMPEG || 'ffmpeg';
  if (executable !== 'ffmpeg' && !isAbsolute(executable)) throw new StickerTranscodeError('PAMPA_FFMPEG must be an absolute path.');
  const moving = kind !== 'image' && kind !== 'static';
  active++;
  let scratch: string | undefined;
  const deadline = Date.now() + 25_000;
  const timeout = () => Math.max(1, deadline - Date.now());
  try {
    scratch = await mkdtemp(join(tmpdir(), 'pampa-sticker-'));
    const input = join(scratch, 'input');
    // Neither media worker needs bot credentials or deploy configuration.
    const env = { PATH: process.env.PATH, HOME: scratch, TMPDIR: scratch, LC_ALL: 'C' };
    let options: string[];
    if (kind === 'tgs') {
      const { data, frames } = tgsData(bytes);
      const raw = join(scratch, 'frames');
      await writeFile(input, data, { mode: 0o600 });
      await run(process.execPath,
        ['--max-old-space-size=64', '--input-type=module', '-e', tgsRenderScript,
          import.meta.resolve('@napi-rs/canvas'), input, raw, String(frames)],
        { cwd: scratch, env, timeout: Math.min(timeout(), 7_000), maxBuffer: 64 * 1024, killSignal: 'SIGKILL' });
      if ((await stat(raw)).size !== frames * FRAME_SIZE * FRAME_SIZE * 4) throw new Error('TGS frames incomplete.');
      options = ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', `${FRAME_SIZE}x${FRAME_SIZE}`,
        '-framerate', String(TGS_FPS), '-i', raw];
    } else {
      await writeFile(input, bytes, { mode: 0o600 });
      options = ['-format_whitelist', format!, '-max_pixels', String(moving ? MAX_MOTION_PIXELS : MAX_STILL_PIXELS), '-threads', '1',
        ...(format?.startsWith('mov,') ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
        ...(kind === 'webm' ? ['-c:v', 'libvpx-vp9'] : []), '-i', input];
    }

    const ffmpeg = async (name: string, args: string[]) => {
      const path = join(scratch!, name);
      try {
        await run(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-max_alloc', '100663296',
          '-protocol_whitelist', 'file,pipe', '-filter_threads', '1', '-filter_complex_threads', '1', ...options,
          '-map', '0:v:0', '-an', '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-threads', '1',
          ...args, '-fs', String(8 * 1024 * 1024), path],
        { cwd: scratch, env, timeout: timeout(), maxBuffer: 48 * 1024, killSignal: 'SIGKILL' });
      } catch (error) {
        if (isMissing(error)) {
          log.debug('FFmpeg is not installed on this host', error);
          throw new StickerTranscodeError('This host needs FFmpeg for sticker conversions.');
        }
        throw error;
      }
      return path;
    };
    const customEmoji = settings.customEmoji === true && operation !== 'convert';
    const side = customEmoji ? 100 : 512;
    const fit = `scale=${side}:${side}:force_original_aspect_ratio=decrease:flags=lanczos`;
    const base = fit + ',setsar=1,format=rgba';
    const rotation = operation === 'rotate' ? rotateFilter(degrees) : '';
    const transform = base + rotation + (rotation ? ',' + fit : '');
    const square = transform + `,pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=0x00000000,setsar=1`;
    if (operation === 'convert') {
      if (!moving) {
        const filename = 'sticker.png';
        const data = await output(await ffmpeg(filename, ['-vf', base, '-frames:v', '1', '-c:v', 'png', '-f', 'image2']), MAX_CONVERSION);
        if (data) return { data, filename, kind: 'photo', mime: 'image/png' };
      } else if (kind === 'webm' || kind === 'video') {
        const filename = 'sticker.mp4';
        const data = await output(await ffmpeg(filename, ['-vf', base + ',pad=ceil(iw/2)*2:ceil(ih/2)*2,fps=24,format=yuv420p',
          '-t', String(DURATION), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '25', '-movflags', '+faststart']), MAX_CONVERSION);
        if (data) return { data, filename, kind: 'video', mime: 'video/mp4' };
      } else {
        const filename = 'sticker.gif';
        const data = await output(await ffmpeg(filename, ['-vf',
          'fps=15,scale=320:320:force_original_aspect_ratio=decrease:flags=lanczos,split[img][pal];[pal]palettegen[palette];[img][palette]paletteuse',
          '-t', String(DURATION), '-loop', '0']), MAX_CONVERSION);
        if (data) return { data, filename, kind: 'gif', mime: 'image/gif' };
      }
    } else if (!moving) {
      const filename = 'sticker.webp';
      for (const quality of [null, 88, 72, 52]) {
        const data = await output(await ffmpeg(filename, ['-vf', square, '-frames:v', '1', '-c:v', 'libwebp',
          ...(quality === null ? ['-lossless', '1'] : ['-quality', String(quality)]), '-compression_level', '4']), stickerByteLimit(false, customEmoji));
        if (data) return { data, filename, kind: 'staticSticker', mime: 'image/webp', width: side, height: side };
      }
    } else {
      const filename = 'sticker.webm';
      const profiles = [
        ...[35, 44, 53, 60].map(crf => ({ crf, fps: 24, bitrate: '0' })),
        // Preserve duration and alpha. Reduce frame rate only if quality-only
        // retries still exceed the emoji budget; never truncate an output file.
        ...(customEmoji ? [{ crf: 60, fps: 18, bitrate: '100k' }, { crf: 63, fps: 12, bitrate: '72k' }] : []),
      ];
      for (const { crf, fps, bitrate } of profiles) {
        if (Date.now() >= deadline) break;
        const data = await output(await ffmpeg(filename, ['-vf', square + `,fps=${fps},format=yuva420p`, '-t', String(DURATION),
          '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', bitrate, '-crf', String(crf), '-deadline', 'realtime',
          // Older FFmpeg/libvpx can drop buffered tail frames at the -t cutoff,
          // making a shortened encode look like it met the byte budget.
          '-cpu-used', '5', '-row-mt', '1', '-auto-alt-ref', '0', '-lag-in-frames', '0']), stickerByteLimit(true, customEmoji));
        if (data) return { data, filename, kind: 'videoSticker', mime: 'video/webm', width: side, height: side };
      }
      if (customEmoji) throw new StickerTranscodeError('The video could not fit Telegram’s 64 KiB custom emoji limit. Try a simpler clip.');
    }
    throw new StickerTranscodeError('Output is too large for Telegram. Try a simpler image or clip.');
  } catch (error) {
    if (error instanceof StickerTranscodeError) throw error;
    log.warn('Sticker transcode failed unexpectedly', error);
    throw new StickerTranscodeError(kind === 'tgs' ? 'This animated sticker could not be rendered. It may use unsupported effects.' :
      'This media could not be converted safely. Try a different image or clip.');
  } finally {
    active--;
    if (scratch) await rm(scratch, { recursive: true, force: true }).catch(error => log.debug('Sticker temp directory cleanup failed', error));
  }
}
