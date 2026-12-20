import { playableVideoHeight } from '../ffmpeg-stream.js';
import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, lstat, mkdtemp, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { youtubeSearchCookieHeader } from './youtube-search-cookies.js';
import { PublicYoutubeSearch } from './youtube-public-search.js';
import { mediaTimeouts } from '../timeouts.js';
import { playbackMaxSeconds, previewSourceMaxSeconds, audioDownloadMaxBytes, videoDownloadMaxBytes, longDownloadThresholdSeconds, longVideoHeight } from '../limits.js';
import { classifyYoutubeFailure, LocalYoutubeError, type LocalReason } from '../failure.js';

export type LocalYoutubeConfig = { bin: string; cookies?: string; proxy?: string; cookieFile?: string; proxyFile?: string;
  migrateCredentials?: boolean; fastSearch?: boolean; fastSearchCookies?: boolean; ffmpeg: string; fragments?: number; aria2c?: string; maxHeight?: number;
  runtimes?: Partial<Record<'deno' | 'quickjs' | 'bun', string>>; playerClients?: string[];
  wpc?: { bin: string; browser: string; plugins: string; display: string } };
const cap = 64 * 1024 * 1024;
const playlistId = /^[A-Za-z0-9_-]{8,64}$/;
const videoId = /^[A-Za-z0-9_-]{11}$/;
const watch = (id: string) => 'https://www.youtube.com/watch?v=' + id;
const error = (message: string, reason: LocalReason = 'unknown', cause?: unknown) => new LocalYoutubeError(message, reason, undefined, cause);
const executable = (file: string) => access(file, constants.X_OK).then(() => true, () => false);
class SolverFailure extends Error {}

const queueWaitMs = 2_000;
const maxPendingPerLane = 8;

class YtDlpLane {
  private active = 0;
  private readonly pending = new Set<() => void>();

  async run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
    signal.throwIfAborted();
    if (this.active < 2) {
      this.active++;
    } else {
      if (this.pending.size >= maxPendingPerLane) throw error('queue is full. Try again shortly.', 'busy');
      await new Promise<void>((resolve, reject) => {
        const clear = () => {
          this.pending.delete(grant);
          signal.removeEventListener('abort', cancel);
          clearTimeout(timer);
        };
        const grant = () => { clear(); resolve(); }; // Takes ownership of the just-released slot.
        const cancel = () => { clear(); reject(signal.reason); };
        const timer = setTimeout(() => { clear(); reject(error('queue wait timed out. Try again shortly.', 'busy')); }, queueWaitMs);
        this.pending.add(grant);
        signal.addEventListener('abort', cancel, { once: true });
      });
    }

    try {
      signal.throwIfAborted();
      return await work();
    } finally {
      const next = this.pending.values().next().value;
      if (next) next();
      else this.active--;
    }
  }
}

async function privateText(path: string, max: number, label: string, optional: boolean) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((e: NodeJS.ErrnoException) => {
    if (optional && e.code === 'ENOENT') return undefined;
    throw error(label + ' cannot be opened.', 'credentials', e);
  });
  if (!fd) return '';
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size > max || (info.mode & 0o077))
      throw error(label + ' must be a private regular file (chmod 600).', 'credentials');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw error(label + ' changed during read. Try again.', 'credentials');
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally { await fd.close(); }
}

function validateProxy(value: string) {
  if (!value) return;
  let url: URL;
  try { url = new URL(value); } catch { throw error('invalid proxy.txt URL.', 'credentials'); }
  if (!['http:', 'https:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(url.protocol) ||
    !url.hostname || (url.pathname && url.pathname !== '/') || url.search || url.hash ||
    /[\s"'\\#]/u.test(value)) throw error('invalid proxy.txt URL.', 'credentials');
}

export class LocalYoutube {
  private readonly metadataLane = new YtDlpLane();
  private readonly downloadLane = new YtDlpLane();
  private wpcActive = false;
  private readonly publicSearch?: PublicYoutubeSearch;
  constructor(private readonly config: LocalYoutubeConfig, private readonly shutdown?: AbortSignal, fetcher: typeof fetch = fetch) {
    if (config.fastSearch) this.publicSearch = new PublicYoutubeSearch(fetcher, shutdown);
  }

  async canUsePublicSearch(): Promise<boolean> {
    if (!this.publicSearch || this.config.migrateCredentials || this.config.proxy) return false;
    const safeFile = async (path: string | undefined, empty: boolean) => {
      if (!path) return true;
      try { const file = await lstat(path); return file.isFile() && (!empty || file.size === 0) && !(file.mode & 0o077); }
      catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT'; }
    };
    // A cookie file does not stop guest lookup; a proxy still must never be bypassed.
    return await safeFile(this.config.proxyFile, true) &&
      await safeFile(this.config.cookieFile ?? this.config.cookies, false);
  }

  private async privateSearchCookie() {
    const path = this.config.cookieFile ?? this.config.cookies;
    if (!this.config.fastSearchCookies || !path) return;
    try { return youtubeSearchCookieHeader(await privateText(path, 1024 * 1024, 'cookies.txt', !!this.config.cookieFile)); }
    catch { return; }
  }

  private async run(args: string[], input: string, timeout: number, outer?: AbortSignal, outputDir?: string, fileCap = cap) {
    const signal = AbortSignal.any([AbortSignal.timeout(timeout), ...(this.shutdown ? [this.shutdown] : []), ...(outer ? [outer] : [])]);
    return (outputDir ? this.downloadLane : this.metadataLane).run(signal,
      () => this.runWithSolvers(args, input, signal, outputDir, fileCap));
  }

  private async runWithSolvers(args: string[], input: string, signal: AbortSignal, outputDir: string | undefined, fileCap: number) {
    const runtimes = new Map<string, string>([['node', process.execPath]]);
    for (const [name, path] of Object.entries(this.config.runtimes ?? {}))
      if (path && await executable(path)) runtimes.set(name, path);
    try {
      return await this.attempt(args, input, signal, runtimes, outputDir, fileCap);
    } catch (cause) {
      // Retry a diagnosed JS failure once with the next solver, within the original deadline.
      // A network denial, private media, empty playlist or partial file must not trigger a retry.
      if (!(cause instanceof SolverFailure)) throw cause;
      const first = ['deno', 'node', 'quickjs', 'bun'].find(x => runtimes.has(x));
      if (!first || runtimes.size < 2 || signal.aborted || (outputDir && (await readdir(outputDir)).length))
        throw error('signature solver failed. Check installed JavaScript runtimes.', 'solver');
      runtimes.delete(first);
      try { return await this.attempt(args, input, signal, runtimes, outputDir, fileCap); }
      catch (e) { if (e instanceof SolverFailure) throw error('signature solver failed on both attempts.', 'solver'); throw e; }
    }
  }

  private async attempt(args: string[], input: string, signal: AbortSignal, runtimes: ReadonlyMap<string, string>, outputDir?: string, fileCap = cap) {
    signal.throwIfAborted();
    let scratch: string | undefined;
    let claimedWpc = false;
    try {
      scratch = await mkdtemp(join(tmpdir(), 'venommusic-ytdlp-'));
      const opts = ['--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-remote-components', '--no-js-runtimes',
        ...[...runtimes].flatMap(([name, path]) => ['--js-runtimes', name + ':' + path]),
        '--socket-timeout', String(mediaTimeouts.socketSeconds), '--retries', '1',
        '--extractor-retries', '1', '--fragment-retries', '1', '--no-progress', '--no-color',
        '--ffmpeg-location', this.config.ffmpeg, '--proxy', ''];
      if (this.config.migrateCredentials) throw error('move old cookie/proxy settings to their files and remove the old environment entries.', 'credentials');
      const cookiePath = this.config.cookieFile ?? this.config.cookies;
      const cookie = cookiePath ? await privateText(cookiePath, 1024 * 1024, 'cookies.txt', !!this.config.cookieFile) : '';
      const proxy = this.config.proxyFile ? (await privateText(this.config.proxyFile, 4096, 'proxy.txt', true)).trim() : this.config.proxy;
      if (proxy) {
        validateProxy(proxy);
        const cfg = join(scratch, 'proxy.conf');
        await writeFile(cfg, '--proxy ' + JSON.stringify(proxy) + '\n', { mode: 0o600 });
        opts.splice(opts.length - 2, 2, '--config-locations', cfg);
      }
      if (cookie.trim()) {
        if (!/^# (?:Netscape HTTP|HTTP) Cookie File\r?(?:\n|$)/.test(cookie))
          throw error('invalid Netscape cookie file.', 'credentials');
        const file = join(scratch, 'cookies.txt');
        await writeFile(file, cookie, { mode: 0o600 });
        opts.push('--cookies', file);
      }
      const isWatch = input.startsWith('https://www.youtube.com/watch?v=');
      if (isWatch && this.config.playerClients?.length)
        opts.push('--extractor-args', 'youtube:player_client=' + this.config.playerClients.join(','));
      let executablePath = this.config.bin;
      let prefix: string[] = [];
      const wpc = this.config.wpc;
      if (isWatch && wpc && !cookie.trim() && !proxy) {
        if (process.getuid?.() === 0) throw error('WPC must run as a non-root bot user.', 'wpc');
        if (this.wpcActive) throw error('WPC is busy; try again shortly.', 'wpc');
        if (!(await Promise.all([wpc.bin, wpc.display, wpc.browser].map(executable))).every(Boolean))
          throw error('WPC setup is missing; run npm run setup:youtube:wpc.', 'wpc');
        if (this.wpcActive) throw error('WPC is busy; try again shortly.', 'wpc');
        this.wpcActive = claimedWpc = true;
        executablePath = wpc.display;
        prefix = ['-a', wpc.bin];
        opts.push('--plugin-dirs', wpc.plugins, '--extractor-args', 'youtubepot-wpc:browser_path=' + wpc.browser);
      }
      const aria = this.config.aria2c;
      if (outputDir && aria && !cookie.trim() && !proxy && await access(aria, constants.X_OK).then(() => true, () => false)) {
        opts.push('--downloader', aria, '--downloader', 'dash,m3u8:native',
          '--downloader-args', 'aria2c:-x4 -j1 -s4 --min-split-size=1M --max-tries=2 --retry-wait=1 --connect-timeout=5 --timeout=8');
      }
      signal.throwIfAborted();
      return await new Promise<string>((resolve, reject) => {
        const child = spawn(executablePath, [...prefix, ...opts, ...args, '--', input], {
          cwd: scratch, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
          env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: scratch, XDG_CONFIG_HOME: scratch,
            XDG_CACHE_HOME: scratch, TMPDIR: scratch, LANG: 'C.UTF-8', PYTHONNOUSERSITE: '1' },
        });
        let diagnostics = '';
        child.stderr.on('data', (chunk: Buffer) => { diagnostics = (diagnostics + chunk.toString()).slice(-12_288); });
        let chunks: Buffer[] = [], size = 0, failure: Error | undefined, checking = false;
        const stop = (reason: Error) => {
          failure ??= reason;
          if (child.pid) {
            try { process.kill(-child.pid, 'SIGKILL'); } catch {}
          }
        };
        const abort = () => stop(error('request timed out or was cancelled.', 'timeout'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        const monitor = outputDir && setInterval(() => {
          if (checking || failure) return;
          checking = true;
          void (async () => {
            let bytes = 0;
            for (const name of await readdir(outputDir))
              bytes += (await stat(join(outputDir, name)).catch(() => undefined))?.size ?? 0;
            if (bytes > fileCap * 3) stop(error('download exceeded the temporary disk limit.', 'limits'));
          })().catch(() => {}).finally(() => { checking = false; });
        }, 250);
        child.stdout.on('data', (chunk: Buffer) => {
          if (failure) return;
          size += chunk.length;
          if (size > 2 * 1024 * 1024) { chunks = []; stop(error('response exceeded the size limit.')); }
          else chunks.push(chunk);
        });
        child.stdout.on('error', cause => stop(error('could not read downloader output.', 'unknown', cause)));
        child.on('error', cause => stop(error('yt-dlp is unavailable. Run npm run setup:youtube.', 'runtime', cause)));
        child.once('close', code => {
          signal.removeEventListener('abort', abort);
          if (monitor) clearInterval(monitor);
          if (failure || code !== 0) {
            const solverOnly = /(?:signature|(?:n|javascript|js) challenge) solving failed|no supported javascript runtime/i.test(diagnostics) &&
              !/sign in|log ?in|\((?:401|403|429)\)|HTTP Error (?:401|403|429)|too many requests|forbidden|private video|age.restricted/i.test(diagnostics);
            reject(failure ?? (solverOnly ? new SolverFailure() : error('source unavailable. Check yt-dlp, cookies or proxy.', classifyYoutubeFailure(diagnostics))));
          }
          else resolve(Buffer.concat(chunks).toString('utf8'));
        });
      });
    } finally {
      if (claimedWpc) this.wpcActive = false;
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async metadata(args: string[], input: string, timeout: number): Promise<Record<string, unknown>> {
    const json = await this.run(['--skip-download', '--dump-single-json', ...args], input, timeout);
    try { return JSON.parse(json) ?? {}; } catch { throw error('invalid metadata response.', 'data'); }
  }
  private entries(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
  async search(query: string, limit: number, usable: (row: unknown) => boolean = () => true, ownerPreview = false): Promise<unknown[]> {
    if (query.length < 2 || query.length > 200 || !Number.isInteger(limit) || limit < 1 || limit > 25)
      throw error('invalid search.');
    let failure: LocalYoutubeError | undefined;
    try {
      const metadata = await this.metadata(['--flat-playlist', '--playlist-end', String(limit)],
        'ytsearch' + limit + ':' + query, mediaTimeouts.localSearch);
      if (!Array.isArray(metadata.entries)) throw error('invalid search metadata response.', 'data');
      const entries = metadata.entries.slice(0, limit).filter(usable);
      if (entries.length) return entries;
    } catch (e) {
      this.shutdown?.throwIfAborted();
      // Don't try a new access path after an upstream denial, rate limit or private configuration error.
      if (!(e instanceof LocalYoutubeError)) throw e;
      if (!['timeout', 'network', 'runtime', 'solver', 'data', 'unknown'].includes(e.reason)) {
        e.webSearch = 'not-eligible';
        throw e;
      }
      failure = e;
    }
    if (failure) failure.webSearch = 'unavailable';
    if (await this.canUsePublicSearch()) {
      const matches = await this.publicSearch!.search(query, limit);
      if (matches?.length) return matches;
      if (failure) failure.webSearch = matches ? 'no-match' : 'not-completed';
      // Only a completed guest lookup without good matches can trigger a signed-in lookup.
      // A failed, redirected, denied or rate-limited request is not retried with cookies.
      if (ownerPreview && matches && await this.canUsePublicSearch()) {
        const cookie = await this.privateSearchCookie();
        if (cookie && await this.canUsePublicSearch()) {
          this.shutdown?.throwIfAborted();
          const privateMatches = await this.publicSearch!.privateSearch(query, limit, cookie);
          if (privateMatches?.length) return privateMatches;
        }
      }
    }
    if (failure) throw failure;
    return [];
  }
  async resolve(id: string) {
    if (!videoId.test(id)) throw error('invalid video ID.');
    const result = await this.metadata(['--no-playlist'], watch(id), mediaTimeouts.localResolve);
    return result.id === id ? result : undefined;
  }
  async playlist(id: string) {
    if (!playlistId.test(id)) throw error('invalid playlist ID.');
    return this.entries((await this.metadata(['--yes-playlist', '--flat-playlist', '--playlist-end', '15', '--ignore-errors'],
      'https://www.youtube.com/playlist?list=' + id, mediaTimeouts.localPlaylist)).entries).slice(0, 15);
  }
  async download(id: string, video: boolean, dir: string, clip: boolean, signal?: AbortSignal, duration?: number) {
    if (!videoId.test(id)) throw error('invalid video ID.');
    const bound = clip ? previewSourceMaxSeconds : playbackMaxSeconds;
    const long = (duration ?? 0) > longDownloadThresholdSeconds;
    const height = Math.min(this.config.maxHeight ?? playableVideoHeight, long ? longVideoHeight : playableVideoHeight);
    const tiers = [...new Set([height, 720, 480, 360].filter(cap => cap <= height))];
    const format = video ? tiers.flatMap((cap, index) => {
      const next = tiers[index + 1];
      const filter = `[height<=${cap}]${next ? `[height>${next}]` : ''}`;
      return [`bv${filter}+ba`, `b${filter}`];
    }).join('/') : 'bestaudio/best';
    const fileCap = clip ? 64 * 1024 * 1024 : video ? videoDownloadMaxBytes : audioDownloadMaxBytes;
    await this.run(['--no-playlist', '--no-simulate', '--max-filesize', String(fileCap),
      '--concurrent-fragments', String(this.config.fragments ?? 4), '--abort-on-unavailable-fragments',
      '--match-filters', 'duration <= ' + bound + ' & !is_live & !was_live & availability = public',
      '--format', format, '--format-sort', video ? 'res,abr,acodec,asr' : 'abr,acodec,asr', '--merge-output-format', 'mkv', '--no-mtime',
      '--output', join(dir, 'source.%(ext)s')], watch(id), clip ? mediaTimeouts.localClip : long ? mediaTimeouts.longDownload : video ? mediaTimeouts.localVideo : mediaTimeouts.localAudio, signal, dir, fileCap);
    const files = (await readdir(dir)).filter(name => /^source\.(?:mp4|webm|m4a|mkv|ogg|opus|aac|mp3|3gp|flac|wav)$/.test(name));
    const path = files.length === 1 ? join(dir, files[0]!) : undefined;
    const info = path ? await stat(path) : undefined;
    if (!path || !info?.isFile() || !info.size || info.size > fileCap)
      throw error('no playable download within the duration or size limit.', 'limits');
    return path;
  }
}
