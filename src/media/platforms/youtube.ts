import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { access, mkdtemp, open, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export type LocalYoutubeConfig = { bin: string; cookies?: string; proxy?: string; cookieFile?: string; proxyFile?: string;
  migrateCredentials?: boolean; ffmpeg: string; fragments?: number; aria2c?: string; maxHeight?: number };
const cap = 64 * 1024 * 1024;
const playlistId = /^[A-Za-z0-9_-]{8,64}$/;
const videoId = /^[A-Za-z0-9_-]{11}$/;
const watch = (id: string) => 'https://www.youtube.com/watch?v=' + id;
const error = (reason: string) => new Error('Local YouTube: ' + reason);

async function privateText(path: string, max: number, label: string, optional: boolean) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((e: NodeJS.ErrnoException) => {
    if (optional && e.code === 'ENOENT') return undefined;
    throw error(label + ' cannot be opened.');
  });
  if (!fd) return '';
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size > max || (info.mode & 0o077))
      throw error(label + ' must be a private regular file (chmod 600).');
    const buffer = Buffer.alloc(info.size + 1);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    if (bytesRead !== info.size) throw error(label + ' changed during read. Try again.');
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally { await fd.close(); }
}

function validateProxy(value: string) {
  if (!value) return;
  let url: URL;
  try { url = new URL(value); } catch { throw error('invalid proxy.txt URL.'); }
  if (!['http:', 'https:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(url.protocol) ||
    !url.hostname || (url.pathname && url.pathname !== '/') || url.search || url.hash ||
    /[\s"'\\#]/u.test(value)) throw error('invalid proxy.txt URL.');
}

export class LocalYoutube {
  private active = 0;
  constructor(private readonly config: LocalYoutubeConfig, private readonly shutdown?: AbortSignal) {}

  private async run(args: string[], input: string, timeout: number, outer?: AbortSignal, outputDir?: string, fileCap = cap) {
    const signal = AbortSignal.any([AbortSignal.timeout(timeout), ...(this.shutdown ? [this.shutdown] : []), ...(outer ? [outer] : [])]);
    signal.throwIfAborted();
    if (this.active >= 4) throw error('busy. Try again shortly.');
    this.active++;
    let scratch: string | undefined;
    try {
      scratch = await mkdtemp(join(tmpdir(), 'venommusic-ytdlp-'));
      const opts = ['--ignore-config', '--no-plugin-dirs', '--no-cache-dir', '--no-remote-components', '--no-js-runtimes',
        '--js-runtimes', 'node:' + process.execPath, '--socket-timeout', '8', '--retries', '1',
        '--extractor-retries', '1', '--fragment-retries', '1', '--no-progress', '--no-color',
        '--ffmpeg-location', this.config.ffmpeg, '--proxy', ''];
      if (this.config.migrateCredentials) throw error('move old cookie/proxy settings to their files and remove the old environment entries.');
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
          throw error('invalid Netscape cookie file.');
        const file = join(scratch, 'cookies.txt');
        await writeFile(file, cookie, { mode: 0o600 });
        opts.push('--cookies', file);
      }
      const aria = this.config.aria2c;
      if (outputDir && aria && !cookie.trim() && !proxy && await access(aria, constants.X_OK).then(() => true, () => false)) {
        opts.push('--downloader', aria, '--downloader', 'dash,m3u8:native',
          '--downloader-args', 'aria2c:-x4 -j1 -s4 --min-split-size=1M --max-tries=2 --retry-wait=1 --connect-timeout=5 --timeout=8');
      }
      signal.throwIfAborted();
      return await new Promise<string>((resolve, reject) => {
        const child = spawn(this.config.bin, [...opts, ...args, '--', input], {
          cwd: scratch, detached: true, stdio: ['ignore', 'pipe', 'ignore'],
          env: { PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: scratch, XDG_CONFIG_HOME: scratch,
            XDG_CACHE_HOME: scratch, TMPDIR: scratch, LANG: 'C.UTF-8', PYTHONNOUSERSITE: '1' },
        });
        let chunks: Buffer[] = [], size = 0, failure: Error | undefined, checking = false;
        const stop = (reason: Error) => {
          failure ??= reason;
          if (child.pid) {
            try { process.kill(-child.pid, 'SIGKILL'); } catch {}
          }
        };
        const abort = () => stop(error('request timed out or was cancelled.'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        const monitor = outputDir && setInterval(() => {
          if (checking || failure) return;
          checking = true;
          void (async () => {
            let bytes = 0;
            for (const name of await readdir(outputDir))
              bytes += (await stat(join(outputDir, name)).catch(() => undefined))?.size ?? 0;
            if (bytes > fileCap * 3) stop(error('download exceeded the temporary disk limit.'));
          })().catch(() => {}).finally(() => { checking = false; });
        }, 250);
        child.stdout.on('data', (chunk: Buffer) => {
          if (failure) return;
          size += chunk.length;
          if (size > 2 * 1024 * 1024) { chunks = []; stop(error('response exceeded the size limit.')); }
          else chunks.push(chunk);
        });
        child.stdout.on('error', () => stop(error('could not read downloader output.')));
        child.on('error', () => stop(error('yt-dlp is unavailable. Run npm run setup:youtube.')));
        child.once('close', code => {
          signal.removeEventListener('abort', abort);
          if (monitor) clearInterval(monitor);
          if (failure || code !== 0) reject(failure ?? error('source unavailable. Check yt-dlp, cookies or proxy.'));
          else resolve(Buffer.concat(chunks).toString('utf8'));
        });
      });
    } finally {
      this.active--;
      if (scratch) await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
  }

  private async metadata(args: string[], input: string, timeout: number): Promise<Record<string, unknown>> {
    const json = await this.run(['--skip-download', '--dump-single-json', ...args], input, timeout);
    try { return JSON.parse(json) ?? {}; } catch { throw error('invalid metadata response.'); }
  }
  private entries(value: unknown): unknown[] { return Array.isArray(value) ? value : []; }
  async search(query: string, limit: number) {
    if (query.length < 2 || query.length > 200 || !Number.isInteger(limit) || limit < 1 || limit > 25)
      throw error('invalid search.');
    return this.entries((await this.metadata(['--flat-playlist', '--playlist-end', String(limit)],
      'ytsearch' + limit + ':' + query, 12_000)).entries).slice(0, limit);
  }
  async resolve(id: string) {
    if (!videoId.test(id)) throw error('invalid video ID.');
    const result = await this.metadata(['--no-playlist'], watch(id), 12_000);
    return result.id === id ? result : undefined;
  }
  async playlist(id: string) {
    if (!playlistId.test(id)) throw error('invalid playlist ID.');
    return this.entries((await this.metadata(['--yes-playlist', '--flat-playlist', '--playlist-end', '15', '--ignore-errors'],
      'https://www.youtube.com/playlist?list=' + id, 16_000)).entries).slice(0, 15);
  }
  async download(id: string, video: boolean, dir: string, clip: boolean, signal?: AbortSignal) {
    if (!videoId.test(id)) throw error('invalid video ID.');
    const bound = video ? 180 : 720;
    const height = this.config.maxHeight ?? 2160;
    const format = video ? 'bv[height>=1080][height<=' + height + ']+ba/b[height>=1080][height<=' + height + ']' : 'ba/b';
    const fileCap = (video ? 384 : 64) * 1024 * 1024;
    await this.run(['--no-playlist', '--no-simulate', '--max-filesize', video ? '384M' : '64M',
      '--concurrent-fragments', String(this.config.fragments ?? 4), '--abort-on-unavailable-fragments',
      '--match-filters', 'duration <= ' + bound + ' & !is_live & !was_live & availability = public',
      '--format', format, '--merge-output-format', 'mkv', '--no-mtime',
      '--output', join(dir, 'source.%(ext)s')], watch(id), clip ? 24_000 : video ? 150_000 : 85_000, signal, dir, fileCap);
    const files = (await readdir(dir)).filter(name => /^source\.(?:mp4|webm|m4a|mkv|ogg|opus|aac|mp3|3gp|flac|wav)$/.test(name));
    const path = files.length === 1 ? join(dir, files[0]!) : undefined;
    const info = path ? await stat(path) : undefined;
    if (!path || !info?.isFile() || !info.size || info.size > fileCap)
      throw error('no playable download within the duration or size limit.');
    return path;
  }
}
