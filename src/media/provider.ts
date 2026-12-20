import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { LocalYoutube, type LocalYoutubeConfig } from './platforms/youtube.js';
import { LookupCache } from './lookup-cache.js';
import { LocalYoutubeError, logMediaFailure, MediaFailure, type ApiIncident, type MediaDiagnostic, type MediaStage } from './failure.js';
import { mediaTimeouts } from './timeouts.js';
import { playbackMaxSeconds, playbackDurationLabel, previewSourceMaxSeconds, audioDownloadMaxBytes, videoDownloadMaxBytes, longDownloadThresholdSeconds, longVideoHeight } from './limits.js';
import { mediaApiFailureFields, retryableMediaApiFailure } from './api-failure.js';
import { boundedJson } from './json-response.js';
import { catalogQueries, catalogTrack, rankCatalogTracks, type CatalogTrack } from './platforms/catalogs.js';
import { playbackVideoProfile, playableVideoHeight, probeFile, type DecodeSource } from './ffmpeg-stream.js';
import type { Track, VoiceClip } from '../playback/rooms.js';

const sampleBytes = 64 * 1024 * 1024;
const videoId = /^[a-zA-Z0-9_-]{11}$/;
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' ? v as Record<string, unknown> : {};
const text = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const duration = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : undefined;
const trackOf = (item: unknown): Track | undefined => {
  const row = object(item);
  if (typeof row.id !== 'string' || !videoId.test(row.id) || row.available === false || row.is_live === true) return;
  const seconds = duration(row.duration);
  if (seconds && seconds > playbackMaxSeconds) return;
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

type Endpoint = Exclude<MediaStage, 'metadata' | 'match' | 'decode' | 'input' | 'queue'>;
class MediaApiUnavailable extends MediaFailure {
  constructor(readonly incident: ApiIncident, cause?: unknown) { super('Media API could not answer. Try again shortly.', { stage: incident.stage, api: incident }, cause); }
}

type MediaSelection = { tracks: Track[]; catalog?: CatalogTrack; playlist?: true };
const youtubePlaylistHosts = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'];

export type Audio = { path: string; seconds: number; decoder?: DecodeSource; video?: { path: string; width: number; height: number; fps: number };
  dispose(): Promise<void> };
function parseMediaUrl(input: string, hint: string): URL {
  try { return new URL(input); }
  catch { throw new Error(hint); }
}

export class Media {
  private base?: URL;
  private local?: LocalYoutube;
  private fallback?: LocalYoutube;
  private readonly apiUnavailableUntil = new Map<Endpoint, { until: number; incident: ApiIncident }>();
  private tracks = new LookupCache<Track[]>();
  private lyricReads = new LookupCache<string | undefined>();
  private localTracks = new LookupCache<Track[]>();
  private async lookupTracks(stage: MediaStage, key: string, api: () => Promise<Track[]>, local: (provider: LocalYoutube) => Promise<Track[]>) {
    // The local downloader may pick up newly edited cookies or proxy settings
    // on every invocation, so only coalesce concurrent local reads.
    const locally = (provider: LocalYoutube) => this.localTracks.get(key, 0, () => local(provider), () => false);
    const tracks = this.local ? await this.localWithDiagnostics(stage, () => locally(this.local!)) : await this.youtubeRoute(
      () => this.tracks.get(key, 30_000, api, values => values.length > 0), async provider => (await locally(provider)).map(track => ({ ...track, youtubeBackend: 'local' as const })));
    return tracks.map(track => ({ ...track }));
  }
  private async localWithDiagnostics<T>(stage: MediaStage, local: () => Promise<T>) {
    const start = performance.now();
    try { return await local(); }
    catch (error) {
      this.shutdown?.throwIfAborted();
      if (!(error instanceof LocalYoutubeError)) throw error;
      throw new MediaFailure(error.message, { stage, local: error.reason, webSearch: error.webSearch, elapsedMs: performance.now() - start }, error);
    }
  }
  private async youtubeRoute<T>(api: () => Promise<T>, local: (provider: LocalYoutube) => Promise<T>, signal?: AbortSignal) {
    const start = performance.now();
    try { return await api(); }
    catch (error) {
      this.shutdown?.throwIfAborted();
      signal?.throwIfAborted();
      if (error instanceof MediaFailure && error.diagnostic.api &&
          (!(error instanceof MediaApiUnavailable) || !this.fallback)) {
        throw new MediaFailure(error.message, { ...error.diagnostic, elapsedMs: performance.now() - start,
          fallback: this.fallback ? 'rejection' : 'disabled' }, error);
      }
      if (!(error instanceof MediaApiUnavailable) || !this.fallback) throw error;
      try { return await local(this.fallback); }
      catch (localError) {
        this.shutdown?.throwIfAborted();
        signal?.throwIfAborted();
        throw new MediaFailure('Media API unavailable and local yt-dlp could not read this source.', {
          stage: error.incident.stage, api: error.incident, fallback: 'attempted',
          local: localError instanceof LocalYoutubeError ? localError.reason : 'unknown',
          webSearch: localError instanceof LocalYoutubeError ? localError.webSearch : undefined,
          elapsedMs: performance.now() - start,
        }, localError);
      }
    }
  }
  constructor(private readonly options: { mediaBase?: string; mediaKey?: string; ffmpeg: string; sample?: string; localYoutube?: LocalYoutubeConfig; fallbackYoutube?: LocalYoutubeConfig },
    private readonly fetcher = fetch, private readonly telegram?: (track: Track, signal?: AbortSignal) => AsyncIterable<Uint8Array>, private readonly shutdown?: AbortSignal) {
    if (options.localYoutube) this.local = new LocalYoutube(options.localYoutube, shutdown, fetcher);
    if (!options.mediaBase) return;
    const url = parseMediaUrl(options.mediaBase, 'VM_MEDIA_URL must be an HTTPS origin or loopback HTTP origin.');
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) {
      throw new Error('VM_MEDIA_URL must be an HTTPS origin or loopback HTTP origin.');
    }
    this.base = url;
    if (!this.local && options.fallbackYoutube) this.fallback = new LocalYoutube(options.fallbackYoutube, shutdown, fetcher);
  }
  private async request(endpoint: Endpoint, body: object, timeout: number, cancelled?: AbortSignal, allowLowerVideo = true): Promise<Response> {
    if (!this.base) throw new Error('Media API is not configured. An operator can set VM_MEDIA_URL.');
    const canFallback = !!this.fallback && endpoint !== 'lyrics';
    const backoff = canFallback ? this.apiUnavailableUntil.get(endpoint) : undefined;
    if (backoff && backoff.until > Date.now()) throw new MediaApiUnavailable({ ...backoff.incident, backoff: true });
    const fail = (incident: ApiIncident, cause?: unknown): never => {
      if (canFallback) this.apiUnavailableUntil.set(endpoint, { until: Date.now() + 15_000, incident });
      throw new MediaApiUnavailable(incident, cause);
    };
    const headers = { 'content-type': 'application/json', ...(this.options.mediaKey ? { 'x-api-key': this.options.mediaKey } : {}) };
    const started = performance.now();
    const deadline = AbortSignal.timeout(timeout);
    let response: Response;
    try {
      response = await this.fetcher(new URL('/v1/' + endpoint, this.base), { method: 'POST', redirect: 'error',
        signal: AbortSignal.any([deadline, ...(this.shutdown ? [this.shutdown] : []), ...(cancelled ? [cancelled] : [])]),
        headers, body: JSON.stringify(body) });
    } catch (error) {
      this.shutdown?.throwIfAborted();
      cancelled?.throwIfAborted();
      return fail({ stage: endpoint, reason: deadline.aborted || (error instanceof Error && error.name === 'TimeoutError') ? 'timeout' : 'network' }, error);
    }
    if (response.ok) return response;
    const status = response.status;
    const { videoPlan, ...fields } = await mediaApiFailureFields(response);
    this.shutdown?.throwIfAborted();
    cancelled?.throwIfAborted();
    const remaining = Math.floor(timeout - (performance.now() - started));
    if (allowLowerVideo && endpoint === 'download' && status === 403 && videoPlan && remaining > 0 &&
      'type' in body && body.type === 'video' && 'height' in body && body.height === videoPlan.requested &&
      videoPlan.max >= 144 && videoPlan.max < videoPlan.requested)
      return this.request(endpoint, { ...body, height: videoPlan.max }, remaining, cancelled, false);
    const incident: ApiIncident = { stage: endpoint, reason: 'http', status, ...fields };
    if (retryableMediaApiFailure(status, fields.serverCode)) {
      // A track-specific 400 must not sideline healthy requests for other tracks.
      if (status === 400) throw new MediaApiUnavailable(incident);
      return fail(incident);
    }
    if (status === 404 && !fields.serverCode && endpoint !== 'download') return response;
    throw new MediaFailure(endpoint === 'download' ? fields.serverCode === 'too_long'
      ? 'The Media API has a lower duration limit. Set VENOM_MAX_SECONDS=10800 on the media server.'
      : 'Audio could not be prepared. The Media API rejected the download.' :
      'Media API rejected this request.', { stage: endpoint, api: incident });
  }
  private async json(endpoint: 'search' | 'resolve' | 'lyrics' | 'playlist/info', body: object, timeout: number) {
    try {
      const response = await this.request(endpoint, body, timeout);
      if (response.status === 404) return;
      try { return await boundedJson(response); }
      catch (error) { throw new MediaApiUnavailable({ stage: endpoint, reason: 'response' }, error); }
    } catch (error) {
      this.shutdown?.throwIfAborted();
      if (error instanceof Error) throw error;
      throw new MediaApiUnavailable({ stage: endpoint, reason: 'response' });
    }
  }
  async playRequest(input: string): Promise<MediaSelection> {
    if (/^https?:\/\//i.test(input)) {
      const url = parseMediaUrl(input, 'Use a YouTube track or playlist link, or a song name.');
      if (youtubePlaylistHosts.includes(url.hostname) && url.pathname === '/playlist')
        return { tracks: await this.playlist(input), playlist: true };
    }
    return this.candidates(input);
  }
  async videoCandidates(query: string): Promise<MediaSelection> {
    // Check more than the default five results; the most popular versions
    // can all exceed the video limit. Direct links still resolve one track.
    return this.candidates(query, false, 15);
  }
  async candidates(query: string, ownerPreview = false, limit = 5): Promise<MediaSelection> {
    const catalog = await catalogTrack(query, this.fetcher, this.shutdown);
    if (!catalog) return { tracks: await this.search(query, limit, ownerPreview) };
    for (const words of catalogQueries(catalog)) {
      const matches = rankCatalogTracks(catalog, await this.search(words, limit));
      if (matches.length) return { catalog, tracks: matches };
    }
    return { catalog, tracks: [] };
  }
  async search(query: string, requestedLimit = 5, ownerPreview = false): Promise<Track[]> {
    if (query === 'sample' && this.options.sample) return [{ source: 'sample', id: 'sample', title: 'Local test audio' }];
    if (query.length < 2 || query.length > 200) throw new Error('Give a song name of 2–200 characters.');
    if (/^https?:\/\//i.test(query)) {
      const u = parseMediaUrl(query, 'Use a YouTube track link or a song name.');
      const youtubeHost = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(u.hostname);
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : !youtubeHost ? null :
        u.pathname === '/watch' ? u.searchParams.get('v') :
          /^\/(?:shorts|embed)\/([A-Za-z0-9_-]{11})$/.exec(u.pathname)?.[1];
      if (!id || !videoId.test(id) || u.username || u.password || u.port) throw new Error('Use a YouTube track link or a song name.');
      return this.lookupTracks('resolve', 'watch:' + id, async () => {
        const track = trackOf(await this.json('resolve', { url: 'https://www.youtube.com/watch?v=' + id }, mediaTimeouts.apiResolve));
        return track ? [track] : [];
      }, async provider => {
        const track = localTrackOf(await provider.resolve(id));
        return track ? [track] : [];
      });
    }
    const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(25, requestedLimit)) : 5;
    const key = (ownerPreview ? 'owner-preview:' : 'search:') + limit + ':' + createHash('sha256').update(query).digest('hex');
    return this.lookupTracks('search', key, async () => {
      const result = object(await this.json('search', { q: query, limit }, mediaTimeouts.apiSearch)).results;
      const tracks = Array.isArray(result) ? result.slice(0, limit).flatMap(item => trackOf(item) ?? []) : [];
      // A normal empty search can enter the opt-in-compatible local chain, but not API-only mode.
      if (!tracks.length && this.fallback && await this.fallback.canUsePublicSearch())
        throw new MediaApiUnavailable({ stage: 'search', reason: 'empty' });
      return tracks;
    }, async provider => (await provider.search(query, limit, item => !!localTrackOf(item), ownerPreview)).flatMap(item => localTrackOf(item) ?? []));
  }
  async playlist(input: string): Promise<Track[]> {
    let id = input;
    if (/^https?:\/\//i.test(input)) {
      const url = parseMediaUrl(input, 'Use a YouTube playlist link or ID.');
      if (!youtubePlaylistHosts.includes(url.hostname) ||
          url.username || url.password || url.port) throw new Error('Use a YouTube playlist link.');
      id = url.searchParams.get('list') ?? '';
    }
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new Error('Use a YouTube playlist link or ID.');
    const key = id;
    return this.lookupTracks('playlist/info', 'playlist:' + id, async () => {
      const response = object(await this.json('playlist/info', { id: key, limit: 15 }, mediaTimeouts.apiPlaylist));
      const items = response.videos ?? response.items;
      return Array.isArray(items) ? items.slice(0, 15).flatMap(t => trackOf(t) ?? []) : [];
    }, async provider => (await provider.playlist(key)).flatMap(item => localTrackOf(item) ?? []));
  }
  async lyrics(track: Track) {
    if (track.source !== 'api' || !this.base) return;
    const key = createHash('sha256').update(JSON.stringify([track.id, track.title, track.artist, track.seconds])).digest('hex');
    return this.lyricReads.get(key, 45_000, async () => {
      const result = object(await this.json('lyrics', { title: track.title, artist: track.artist, duration: track.seconds }, mediaTimeouts.apiLyrics));
      if (Array.isArray(result.lines)) {
        return result.lines.slice(0, 150).map(line => text(object(line).text, 200)).filter(Boolean).join('\n').slice(0, 3200) || undefined;
      }
      return text(result.syncedLyrics ?? result.synced_lyrics ?? result.plainLyrics ?? result.plain_lyrics ?? result.lyrics, 3200) || undefined;
    }, Boolean);
  }
  private async apiDownload(track: Track, path: string, clip: boolean, signal?: AbortSignal) {
    if (!videoId.test(track.id)) throw new Error('Invalid track ID.');
    const long = (track.seconds ?? 0) > longDownloadThresholdSeconds;
    const maxBytes = track.video ? videoDownloadMaxBytes : audioDownloadMaxBytes;
    const response = await this.request('download', { url: 'https://www.youtube.com/watch?v=' + track.id,
      type: track.video ? 'video' : 'audio', ...(track.video ? { height: long ? longVideoHeight : playableVideoHeight, convert: 'mp4' } : {}) },
      clip ? (this.fallback ? mediaTimeouts.apiClipBeforeFallback : mediaTimeouts.apiClip) :
        long ? mediaTimeouts.longDownload : this.fallback ? mediaTimeouts.apiDownloadBeforeFallback : mediaTimeouts.apiDownload, signal);
    const size = Number(response.headers.get('content-length'));
    const type = response.headers.get('content-type') ?? '';
    if (size > maxBytes || !response.body || /^(?:text\/|application\/(?:json|problem\+json)\b)/i.test(type)) {
      void response.body?.cancel().catch(() => {});
      if (size <= maxBytes) throw new MediaApiUnavailable({ stage: 'download', reason: 'response' });
      throw new MediaFailure('Download exceeds the configured media size limit.', { stage: 'download', api: { stage: 'download', reason: 'response' } });
    }
    let received = 0;
    const cap = new Transform({ transform(chunk: Buffer, _encoding, next) {
      received += chunk.length;
      next(received > maxBytes ? new Error('Media too large') : null, chunk);
    } });
    try { await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), cap, createWriteStream(path, { mode: 0o600 }), { signal }); }
    catch (error) {
      this.shutdown?.throwIfAborted();
      signal?.throwIfAborted();
      const code = (error as NodeJS.ErrnoException)?.code ?? '';
      if (error instanceof TypeError || error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name) ||
          code === 'ERR_STREAM_PREMATURE_CLOSE' || code.startsWith('UND_ERR_'))
        throw new MediaApiUnavailable({ stage: 'download', reason: 'network' }, error);
      throw error;
    }
    if (!received) throw new MediaApiUnavailable({ stage: 'download', reason: 'response' });
    return path;
  }
  async audio(track: Track, offset = 0, clip?: VoiceClip, playbackSignal?: AbortSignal): Promise<Audio> {
    if (clip && (clip.seconds !== 7 || track.video || track.source !== 'api' || offset > previewSourceMaxSeconds - clip.seconds))
      throw new Error('Invalid audio preview.');
    const signals = [this.shutdown, playbackSignal, clip?.signal, clip && AbortSignal.timeout(mediaTimeouts.clipPreparation)]
      .filter((value): value is AbortSignal => !!value);
    const signal = signals.length ? AbortSignal.any(signals) : undefined;
    signal?.throwIfAborted();
    if (!Number.isInteger(offset) || offset < 0 || offset >= playbackMaxSeconds) throw new Error('Invalid playback position.');
    if ((track.seconds ?? 0) > playbackMaxSeconds) throw new Error('Playback is limited to ' + playbackDurationLabel + '.');
    if (track.video && (track.source !== 'api' && !(track.source === 'telegram' && track.telegram?.publicUsername) || !track.seconds || offset >= track.seconds)) {
      throw new Error('Video playback requires an available video of up to ' + playbackDurationLabel + '.');
    }
    const dir = await mkdtemp(join(tmpdir(), 'venommusic-next-')).catch(error => {
      logMediaFailure('download workspace failed', error);
      throw error;
    });
    const prepareStarted = performance.now();
    let decoderInput: MediaDiagnostic['decoderInput'];
    let playedLocally = false;
    let disposal: Promise<void> | undefined;
    const dispose = () => disposal ??= rm(dir, { recursive: true, force: true });
    try {
      let input: string;
      if (track.source === 'sample') {
        if (!this.options.sample) throw new Error('No local test audio is configured.');
        input = await realpath(this.options.sample);
        const meta = await stat(input);
        if (!meta.isFile() || meta.size < 1 || meta.size > sampleBytes) throw new Error('Test file must be 1 byte to 64 MiB.');
      } else if (track.source === 'telegram') {
        if (!this.telegram) throw new Error('Telegram media is not configured.');
        input = join(dir, 'telegram-media');
        await pipeline(this.telegram(track, signal), createWriteStream(input, { mode: 0o600 }), { signal });
      } else {
        const partial = join(dir, 'source');
        const local = async (provider: LocalYoutube) => {
          playedLocally = true;
          await rm(partial, { force: true });
          return provider.download(track.id, !!track.video, dir, !!clip, signal, track.seconds);
        };
        const preferred = this.local ?? (track.youtubeBackend === 'local' ? this.fallback : undefined);
        input = preferred ? await this.localWithDiagnostics('download', () => local(preferred)) : await this.youtubeRoute(
          () => this.apiDownload(track, partial, !!clip, signal), local, signal);
      }
      decoderInput = track.source === 'sample' ? 'Local sample' : track.source === 'telegram' ? 'Telegram' :
        playedLocally ? 'Local yt-dlp' : 'Media API';
      const measured = await probeFile(this.options.ffmpeg, input, signal);
      if (!measured.audio || track.video && !measured.video) throw new MediaFailure('Audio could not be prepared.',
        { stage: 'decode', reason: 'invalid-output', decoderInput });
      const max = clip ? previewSourceMaxSeconds : playbackMaxSeconds;
      const duration = Math.min(max, measured.duration ?? track.seconds ?? max);
      const seconds = Math.min(duration - offset, clip?.seconds ?? max);
      if (!(seconds > 0) || clip && seconds < 6.9) throw new MediaFailure('Audio could not be prepared.',
        { stage: 'decode', reason: 'invalid-output', decoderInput });
      const decoder: DecodeSource = { ffmpeg: this.options.ffmpeg, duration, limit: clip?.seconds ?? max, ...(clip ? { clip: true } : {}) };
      return { path: input, seconds, decoder, ...(track.video ? { video: {
        path: input, ...playbackVideoProfile(measured.video),
      } } : {}), dispose };
    } catch (error) {
      await dispose().catch(error => logMediaFailure('temporary media cleanup failed', error));
      if (signal?.aborted && !this.shutdown?.aborted && !playbackSignal?.aborted && !clip?.signal.aborted) {
        logMediaFailure(decoderInput ? 'decode timed out' : 'download timed out', signal.reason);
      }
      signal?.throwIfAborted();
      logMediaFailure(decoderInput ? 'decode failed' : 'download failed', error);
      if (error instanceof MediaFailure) throw error;
      throw new MediaFailure(playedLocally && track.source === 'api' ?
        'Audio could not be prepared. Check local yt-dlp and FFmpeg.' :
        'Audio could not be prepared. Check the source, media API and FFmpeg.', {
        stage: decoderInput ? 'decode' : 'input', decoderInput, elapsedMs: performance.now() - prepareStarted,
        reason: error instanceof Error && (error.name === 'TimeoutError' || (error as { killed?: boolean }).killed) ? 'timeout' :
          decoderInput ? 'decode' : 'media-input',
      }, error);
    }
  }
}
