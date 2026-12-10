import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, stat, statfs } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { LocalYoutube, type LocalYoutubeConfig } from './platforms/youtube.js';
import { LookupCache } from './lookup-cache.js';
import { boundedJson } from './json-response.js';
import { catalogQueries, catalogTrack, rankCatalogTracks, type CatalogTrack } from './platforms/catalogs.js';
import type { Track, VoiceClip } from '../playback/rooms.js';

const exec = promisify(execFile);
const limitSeconds = 12 * 60;
const videoSeconds = 180;
const videoProfile = { width: 320, height: 180, fps: 15 } as const;
const hdProfile = { width: 1920, height: 1080, fps: 15 } as const;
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

// Keep the existing YouTube track kind so cards, queues and games work with either backend.
const localTrackOf = (value: unknown): Track | undefined => {
  const row = object(value);
  if (row.was_live === true || ['is_live', 'is_upcoming', 'post_live', 'was_live'].includes(String(row.live_status)) ||
    (typeof row.availability === 'string' && row.availability !== 'public') ||
    /^(?:\[?private video\]?|\[?deleted video\]?)$/i.test(String(row.title))) return;
  return trackOf({ ...row, duration: typeof row.duration === 'number' ? Math.ceil(row.duration) : row.duration });
};

export type Audio = { path: string; seconds: number; video?: { path: string; width: number; height: number; fps: number };
  dispose(): Promise<void> };
export class Media {
  private base?: URL;
  private local?: LocalYoutube;
  private hdReservation = 0;
  private tracks = new LookupCache<Track[]>();
  private lyricReads = new LookupCache<string | undefined>();
  private async lookupTracks(key: string, load: () => Promise<Track[]>) {
    // The local downloader may pick up newly edited cookies or proxy settings
    // on every invocation, so only coalesce concurrent local reads.
    const tracks = await this.tracks.get(key, this.local ? 0 : 30_000, load, values => values.length > 0);
    return tracks.map(track => ({ ...track }));
  }
  constructor(private readonly options: { mediaBase?: string; mediaKey?: string; ffmpeg: string; sample?: string; localYoutube?: LocalYoutubeConfig },
    private readonly fetcher = fetch, private readonly telegram?: (track: Track) => AsyncIterable<Uint8Array>, private readonly shutdown?: AbortSignal) {
    if (options.localYoutube) this.local = new LocalYoutube(options.localYoutube, shutdown);
    if (!options.mediaBase) return;
    const url = new URL(options.mediaBase);
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) {
      throw new Error('VM_MEDIA_URL must be an HTTPS origin or loopback HTTP origin.');
    }
    this.base = url;
  }
  private async request(endpoint: 'search' | 'download' | 'resolve' | 'lyrics' | 'playlist/info', body: object, timeout: number, cancelled?: AbortSignal) {
    if (!this.base) throw new Error('Media API is not configured. An operator can set VM_MEDIA_URL.');
    const headers = { 'content-type': 'application/json', ...(this.options.mediaKey ? { 'x-api-key': this.options.mediaKey } : {}) };
    return this.fetcher(new URL('/v1/' + endpoint, this.base), { method: 'POST', redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(timeout), ...(this.shutdown ? [this.shutdown] : []), ...(cancelled ? [cancelled] : [])]),
      headers, body: JSON.stringify(body) });
  }
  private async json(endpoint: 'search' | 'resolve' | 'lyrics' | 'playlist/info', body: object, timeout = 8_000) {
    try {
      const response = await this.request(endpoint, body, timeout);
      if (response.status === 404) { await response.body?.cancel(); return; }
      return await boundedJson(response);
    } catch { throw new Error('Media API could not answer. Try again shortly.'); }
  }
  async candidates(query: string): Promise<{ tracks: Track[]; catalog?: CatalogTrack }> {
    const catalog = await catalogTrack(query, this.fetcher, this.shutdown);
    if (!catalog) return { tracks: await this.search(query) };
    for (const words of catalogQueries(catalog)) {
      const matches = rankCatalogTracks(catalog, await this.search(words));
      if (matches.length) return { catalog, tracks: matches };
    }
    return { catalog, tracks: [] };
  }
  async search(query: string, requestedLimit = 5): Promise<Track[]> {
    if (query === 'sample' && this.options.sample) return [{ source: 'sample', id: 'sample', title: 'Local test audio' }];
    if (query.length < 2 || query.length > 200) throw new Error('Give a song name of 2–200 characters.');
    if (/^https?:\/\//i.test(query)) {
      const u = new URL(query);
      const youtubeHost = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname);
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : !youtubeHost ? null :
        u.pathname === '/watch' ? u.searchParams.get('v') :
          /^\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})$/.exec(u.pathname)?.[1];
      if (!id || !videoId.test(id) || u.username || u.password || u.port) throw new Error('Use a YouTube track link or a song name.');
      return this.lookupTracks('watch:' + id, async () => {
        const track = this.local ? localTrackOf(await this.local.resolve(id)) :
          trackOf(await this.json('resolve', { url: 'https://www.youtube.com/watch?v=' + id }));
        return track ? [track] : [];
      });
    }
    const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(25, requestedLimit)) : 5;
    const key = 'search:' + limit + ':' + createHash('sha256').update(query).digest('hex');
    return this.lookupTracks(key, async () => {
      if (this.local) return (await this.local.search(query, limit)).flatMap(item => localTrackOf(item) ?? []);
      const result = object(await this.json('search', { q: query, limit })).results;
      return Array.isArray(result) ? result.slice(0, limit).flatMap(item => trackOf(item) ?? []) : [];
    });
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
    const key = id;
    return this.lookupTracks('playlist:' + id, async () => {
      if (this.local) return (await this.local.playlist(key)).flatMap(item => localTrackOf(item) ?? []);
      const response = object(await this.json('playlist/info', { id: key, limit: 15 }, 15_000));
      const items = response.videos ?? response.items;
      return Array.isArray(items) ? items.slice(0, 15).flatMap(t => trackOf(t) ?? []) : [];
    });
  }
  async lyrics(track: Track) {
    if (track.source !== 'api' || !this.base) return;
    const key = createHash('sha256').update(JSON.stringify([track.id, track.title, track.artist, track.seconds])).digest('hex');
    return this.lyricReads.get(key, 45_000, async () => {
      const result = object(await this.json('lyrics', { title: track.title, artist: track.artist, duration: track.seconds }, 23_000));
      if (Array.isArray(result.lines)) {
        return result.lines.slice(0, 150).map(line => text(object(line).text, 200)).filter(Boolean).join('\n').slice(0, 3200) || undefined;
      }
      return text(result.syncedLyrics ?? result.synced_lyrics ?? result.plainLyrics ?? result.plain_lyrics ?? result.lyrics, 3200) || undefined;
    }, Boolean);
  }
  async audio(track: Track, offset = 0, clip?: VoiceClip, playbackSignal?: AbortSignal): Promise<Audio> {
    if (clip && (clip.seconds !== 7 || track.video || track.source !== 'api' || offset > limitSeconds - clip.seconds))
      throw new Error('Invalid audio preview.');
    const signals = [this.shutdown, playbackSignal, clip?.signal, clip && AbortSignal.timeout(28_000)]
      .filter((value): value is AbortSignal => !!value);
    const signal = signals.length ? AbortSignal.any(signals) : undefined;
    signal?.throwIfAborted();
    if (!Number.isInteger(offset) || offset < 0 || offset >= limitSeconds) throw new Error('Invalid playback position.');
    if (track.video && (track.source !== 'api' || !track.seconds || track.seconds > videoSeconds || offset >= track.seconds)) {
      throw new Error('Video playback requires an available clip of up to three minutes.');
    }
    const dir = await mkdtemp(join(tmpdir(), 'venommusic-next-'));
    let reserved = 0;
    let disposal: Promise<void> | undefined;
    const dispose = () => disposal ??= rm(dir, { recursive: true, force: true }).finally(() => {
      this.hdReservation -= reserved;
    });
    try {
      let input: string;
      if (track.source === 'sample') {
        if (!this.options.sample) throw new Error('No local test audio is configured.');
        input = this.options.sample;
        const meta = await stat(input);
        if (!meta.isFile() || meta.size < 1 || meta.size > sampleBytes) throw new Error('Test file must be 1 byte to 64 MiB.');
      } else if (track.source === 'telegram') {
        if (!this.telegram) throw new Error('Telegram audio is not configured.');
        input = join(dir, 'telegram-audio');
        await pipeline(this.telegram(track), createWriteStream(input, { mode: 0o600 }), { signal });
      } else if (this.local) {
        input = await this.local.download(track.id, !!track.video, dir, !!clip, signal);
      } else {
        if (!videoId.test(track.id)) throw new Error('Invalid track ID.');
        const response = await this.request('download', { url: 'https://www.youtube.com/watch?v=' + track.id, type: track.video ? 'video' : 'audio', ...(track.video ? { height: 360, convert: 'mp4' } : {}) }, clip ? 24_000 : 90_000, signal);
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
        await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), cap, createWriteStream(input, { mode: 0o600 }), { signal });
      }
      const path = join(dir, 'audio.pcm');
      const clipLength = clip?.seconds ?? (track.video ? videoSeconds - offset : limitSeconds);
      const ffmpegInput = ['-nostdin', '-loglevel', 'error',
        '-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mp3,wav,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,ogg,flac,aac',
        '-max_alloc', '67108864', '-threads', '1', '-filter_threads', '1', ...(offset ? ['-ss', String(offset)] : []),
        '-i', input];
      const prepare = (args: string[]) => exec(this.options.ffmpeg, [...ffmpegInput, ...args],
        { timeout: clip ? 12_000 : 45_000, killSignal: 'SIGKILL', maxBuffer: 16_384,
        env: { PATH: process.env.PATH, LC_ALL: 'C' }, signal });
      await prepare(['-map', '0:a:0', '-vn', '-sn', '-dn', '-t', String(clipLength), '-ar', '48000', '-ac', '2', '-f', 's16le', path]);
      const { size } = await stat(path);
      if (!size || size > clipLength * 192_000 + 192_000) throw new Error('Audio could not be prepared.');
      const seconds = size / 192_000;
      if (clip && seconds < 6.9) throw new Error('Preview audio was too short.');
      if (!track.video) return { path, seconds, dispose };
      const hd = !!this.local && track.source === 'api';
      const profile = hd ? hdProfile : videoProfile;
      const { width, height, fps } = profile;
      const videoArgs = ['-map', '0:v:0', '-an', '-sn', '-dn', '-vf',
        `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps}`,
        '-pix_fmt', 'yuv420p', '-threads', '1', '-f', 'rawvideo'];
      const videoLength = Math.min(clipLength, seconds);
      const frame = width * height * 3 / 2;
      if (hd) {
        const estimate = frame * (Math.ceil(videoLength * fps) + 2);
        const disk = await statfs(dir);
        if (this.hdReservation + estimate > 10 * 1024 ** 3 ||
          disk.bavail * disk.bsize < this.hdReservation + estimate + 256 * 1024 ** 2) {
          throw new Error('HD playback needs more temporary disk space or a shorter video.');
        }
        this.hdReservation += estimate;
        reserved = estimate;
      }
      const video = { ...profile, path: join(dir, 'video.i420') };
      const render = [...videoArgs, '-t', String(videoLength), '-fs', String(frame * (Math.ceil(videoLength * fps) + 2)), video.path];
      if (hd) {
        await exec(this.options.ffmpeg, [...ffmpegInput, ...render], { timeout: 90_000, killSignal: 'SIGKILL',
          maxBuffer: 16_384, env: { PATH: process.env.PATH, LC_ALL: 'C' }, signal });
      } else await prepare(render);
      const visual = await stat(video.path);
      if (visual.size < frame || visual.size > frame * (fps * clipLength + 1) || visual.size % frame) throw new Error('Invalid video frames.');
      return { path, seconds, video, dispose };
    } catch (error) {
      await dispose().catch(() => {});
      signal?.throwIfAborted();
      if (error instanceof Error && error.message === 'HD playback needs more temporary disk space or a shorter video.') throw error;
      throw new Error(this.local && track.source === 'api' ?
        'Audio could not be prepared. Check local yt-dlp and FFmpeg.' :
        'Audio could not be prepared. Check the source, media API and FFmpeg.');
    }
  }
}
