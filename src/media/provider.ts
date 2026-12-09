import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { Track } from '../playback/rooms.js';

const exec = promisify(execFile);
const limitSeconds = 12 * 60;
const sampleBytes = 64 * 1024 * 1024;
const videoId = /^[a-zA-Z0-9_-]{11}$/;
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const duration = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined;
const trackOf = (item: unknown): Track | undefined => {
  const row = object(item);
  if (typeof row.id !== 'string' || !videoId.test(row.id) || row.available === false || row.is_live === true) return;
  const seconds = duration(row.duration);
  if (seconds && seconds > limitSeconds) return;
  return { source: 'api', id: row.id, title: text(row.title, 160) || row.id, artist: text(row.channel ?? row.uploader, 100), seconds };
};

export type Audio = { path: string; seconds: number; dispose(): Promise<void> };
export class Media {
  private base?: URL;
  constructor(private readonly options: { mediaBase?: string; mediaKey?: string; ffmpeg: string; sample?: string },
    private readonly fetcher = fetch) {
    if (!options.mediaBase) return;
    const url = new URL(options.mediaBase);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) {
      throw new Error('VM_MEDIA_URL must be an HTTPS origin or loopback HTTP origin.');
    }
    this.base = url;
  }
  private async request(endpoint: 'search' | 'download' | 'resolve' | 'lyrics' | 'playlist/info', body: object, timeout: number) {
    if (!this.base) throw new Error('Media API is not configured. An operator can set VM_MEDIA_URL.');
    const headers = { 'content-type': 'application/json', ...(this.options.mediaKey ? { 'x-api-key': this.options.mediaKey } : {}) };
    return this.fetcher(new URL('/v1/' + endpoint, this.base), { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(timeout),
      headers, body: JSON.stringify(body) });
  }
  private async json(endpoint: 'search' | 'resolve' | 'lyrics' | 'playlist/info', body: object, timeout = 8_000) {
    try {
      const response = await this.request(endpoint, body, timeout);
      if (response.status === 404) { await response.body?.cancel(); return; }
      if (!response.ok || !response.body) { await response.body?.cancel(); throw new Error('response'); }
      const reader = response.body.getReader();
      const chunks: Buffer[] = [];
      let bytes = 0;
      try {
        for (;;) {
          const result = await reader.read();
          if (result.done) break;
          bytes += result.value.length;
          if (bytes > 512 * 1024) throw new Error('response');
          chunks.push(Buffer.from(result.value));
        }
      } finally { await reader.cancel().catch(() => {}); }
      return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
    } catch { throw new Error('Media API could not answer. Try again shortly.'); }
  }
  async search(query: string): Promise<Track[]> {
    if (query === 'sample' && this.options.sample) return [{ source: 'sample', id: 'sample', title: 'Local test audio' }];
    if (query.length < 2 || query.length > 200) throw new Error('Give a song name of 2–200 characters.');
    if (/^https?:\/\//i.test(query)) {
      const u = new URL(query);
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) :
        ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname) && u.pathname === '/watch'
          ? u.searchParams.get('v') : null;
      if (!id || !videoId.test(id) || u.username || u.password || u.port) throw new Error('Use a YouTube track link or a song name.');
      const track = trackOf(await this.json('resolve', { url: 'https://www.youtube.com/watch?v=' + id }));
      return track ? [track] : [];
    }
    const result = object(await this.json('search', { q: query, limit: 5 })).results;
    return Array.isArray(result) ? result.slice(0, 5).flatMap(item => trackOf(item) ?? []) : [];
  }
  async playlist(input: string): Promise<Track[]> {
    let id = input;
    if (/^https?:\/\//i.test(input)) {
      const url = new URL(input);
      if (!['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(url.hostname) ||
          url.username || url.password || url.port) throw new Error('Use a YouTube playlist link.');
      id = url.searchParams.get('list') ?? '';
    }
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new Error('Use a YouTube playlist link or ID.');
    const response = object(await this.json('playlist/info', { id, limit: 15 }, 15_000));
    const items = response.videos ?? response.items;
    return Array.isArray(items) ? items.slice(0, 15).flatMap(t => trackOf(t) ?? []) : [];
  }
  async lyrics(track: Track) {
    if (track.source !== 'api') return;
    const result = object(await this.json('lyrics', { title: track.title, artist: track.artist, duration: track.seconds }, 23_000));
    if (Array.isArray(result.lines)) {
      return result.lines.slice(0, 150).map(line => text(object(line).text, 200)).filter(Boolean).join('\n').slice(0, 3200) || undefined;
    }
    return text(result.syncedLyrics ?? result.synced_lyrics ?? result.plainLyrics ?? result.plain_lyrics ?? result.lyrics, 3200) || undefined;
  }
  async audio(track: Track): Promise<Audio> {
    const dir = await mkdtemp(join(tmpdir(), 'venommusic-next-'));
    const dispose = () => rm(dir, { recursive: true, force: true });
    try {
      let input: string;
      if (track.source === 'sample') {
        if (!this.options.sample) throw new Error('No local test audio is configured.');
        input = this.options.sample;
        const meta = await stat(input);
        if (!meta.isFile() || meta.size < 1 || meta.size > sampleBytes) throw new Error('Test file must be 1 byte to 64 MiB.');
      } else {
        if (!videoId.test(track.id)) throw new Error('Invalid track ID.');
        const response = await this.request('download', { url: 'https://www.youtube.com/watch?v=' + track.id, type: 'audio', convert: 'mp3' }, 90_000);
        const size = Number(response.headers.get('content-length'));
        if (!response.ok || !response.body || size > sampleBytes) {
          await response.body?.cancel(); throw new Error('Media API did not return playable audio.');
        }
        let received = 0;
        input = join(dir, 'source');
        const cap = new Transform({ transform(chunk: Buffer, _encoding, next) {
          received += chunk.length;
          next(received > sampleBytes ? new Error('Media too large') : null, chunk);
        } });
        await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), cap, createWriteStream(input, { mode: 0o600 }));
      }
      const path = join(dir, 'audio.pcm');
      await exec(this.options.ffmpeg, ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file,pipe',
        '-format_whitelist', 'mp3,wav,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,flac,aac',
        '-max_alloc', '67108864', '-threads', '1', '-i', input, '-map', '0:a:0', '-vn', '-sn', '-dn',
        '-t', String(limitSeconds), '-ar', '48000', '-ac', '2', '-f', 's16le', path],
        { timeout: 45_000, killSignal: 'SIGKILL', maxBuffer: 16_384, env: { PATH: process.env.PATH, LC_ALL: 'C' } });
      const { size } = await stat(path);
      if (!size || size > limitSeconds * 192_000 + 192_000) throw new Error('Audio could not be prepared.');
      return { path, seconds: size / 192_000, dispose };
    } catch {
      await dispose().catch(() => {});
      throw new Error('Audio could not be prepared. Check the source, media API and FFmpeg.');
    }
  }
}
