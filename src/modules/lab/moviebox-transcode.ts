import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { request as httpsRequest, Agent as HttpsAgent } from 'node:https';
import { log } from '../../log.js';

export type TranscodeQuality = { id: number; height: number; bitrate: number; codecs: string; label: string };
export type TranscodeState = {
  key: string; state: 'queued' | 'downloading' | 'encoding' | 'ready' | 'error';
  progress: number; total: number; duration: number; qualities: TranscodeQuality[];
  partial?: boolean; error?: string;
};
type SegmentEntry = { file: string; duration: number };
type Representation = {
  id: string; codecs: string; bandwidth: number; width: number; height: number;
  timescale: number; startNumber: number; init: string; segments: SegmentEntry[];
  template: string; timelineXml: string;
};
const STREAM_HOSTS = ['aoneroom.com', 'hakunaymatata.com', 'vegamovies.pet', 'bcdn6.hakunaymatata.com'];
const MAX_SEGMENTS = 3600;
const CONCURRENCY = 96;
const PREFIX_SEGMENTS = 20;
const REQUEST_TIMEOUT = 60_000;

function attr(tag: string, name: string): string {
  return new RegExp(`${name}="([^"]+)"`).exec(tag)?.[1] ?? '';
}
function num(value: string, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function safeUrl(raw: string, base: URL): URL | undefined {
  try {
    const url = new URL(raw.replace(/&amp;/g, '&'), base);
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 4096) return;
    const host = url.hostname.toLowerCase();
    if (STREAM_HOSTS.some(h => host === h || host.endsWith('.' + h))) return url;
  } catch {}
  return;
}
function parseRepresentations(mpd: string, base: URL): Representation[] {
  const out: Representation[] = [];
  for (const match of mpd.matchAll(/<Representation\b([^>]*)>([\s\S]*?)<\/Representation>/gi)) {
    const head = match[1]!, body = match[2]!;
    const id = attr(head, 'id');
    const template = /<SegmentTemplate\b[^>]*>[\s\S]*?<\/SegmentTemplate>|<SegmentTemplate\b[^>]*\/>/i.exec(body)?.[0];
    if (!id || !template) continue;
    const media = attr(template, 'media');
    if (!media) continue;
    const timescale = num(attr(template, 'timescale'), 1000);
    const startNumber = num(attr(template, 'startNumber'), 1);
    const initTemplate = attr(template, 'initialization');
    const init = initTemplate ? initTemplate.replace(/\$RepresentationID\$/g, id) : '';
    const segments: SegmentEntry[] = [];
    const timeline = /<SegmentTimeline>([\s\S]*?)<\/SegmentTimeline>/i.exec(template)?.[1];
    if (timeline) {
      let index = startNumber;
      for (const seg of timeline.matchAll(/<S\b([^>]*?)(?:\/>|>\s*<\/S>)/gi)) {
        const d = num(attr(seg[1]!, 'd'));
        const r = Math.min(num(attr(seg[1]!, 'r'), 0), MAX_SEGMENTS);
        if (!d) continue;
        for (let i = 0; i <= r && segments.length < MAX_SEGMENTS; i++) {
          segments.push({ file: media.replace(/\$RepresentationID\$/g, id).replace(/\$Number(?:%0\d+d)?\$/g, String(index++).padStart(5, '0')), duration: d });
        }
      }
    } else {
      const duration = num(attr(template, 'duration'));
      const mpdDuration = /mediaPresentationDuration="PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?"/i.exec(mpd);
      const total = mpdDuration ? Number(mpdDuration[1] ?? 0) * 3600 + Number(mpdDuration[2] ?? 0) * 60 + Number(mpdDuration[3] ?? 0) : 0;
      const count = duration && total ? Math.min(MAX_SEGMENTS, Math.ceil(total * timescale / duration)) : 0;
      for (let i = 0; i < count; i++) {
        segments.push({ file: media.replace(/\$RepresentationID\$/g, id).replace(/\$Number(?:%0\d+d)?\$/g, String(startNumber + i).padStart(5, '0')), duration });
      }
    }
    if (!init || !segments.length) continue;
    for (const seg of segments) if (!safeUrl(seg.file, base)) return [];
    if (!safeUrl(init, base)) continue;
    out.push({
      id, codecs: attr(head, 'codecs'), bandwidth: num(attr(head, 'bandwidth'), 1),
      width: num(attr(head, 'width')), height: num(attr(head, 'height')),
      timescale, startNumber, init, segments, template, timelineXml: timeline ?? '',
    });
  }
  return out;
}
function localMpd(video: Representation, audio: Representation | undefined, durationSeconds: number) {
  const rep = (item: Representation, type: 'video' | 'audio') => {
    const timeline = item.segments.map((s, i) => `<S${i ? '' : ' t="0"'} d="${s.duration}"/>`).join('');
    const template = `<SegmentTemplate timescale="${item.timescale}" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1"><SegmentTimeline>${timeline}</SegmentTimeline></SegmentTemplate>`;
    const attrs = `id="${item.id}" mimeType="${type}/mp4" codecs="${item.codecs}" bandwidth="${item.bandwidth}"${type === 'video' ? ` width="${item.width}" height="${item.height}"` : ' audioSamplingRate="48000"'}`;
    return `<AdaptationSet contentType="${type}" mimeType="${type}/mp4"><Representation ${attrs}>${template}</Representation></AdaptationSet>`;
  };
  return `<?xml version="1.0" encoding="utf-8"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" profiles="urn:mpeg:dash:profile:isoff-live:2011" type="static" mediaPresentationDuration="PT${durationSeconds.toFixed(1)}S" minBufferTime="PT4S"><Period id="0" start="PT0S"><BaseURL>./</BaseURL>${rep(video, 'video')}${audio ? rep(audio, 'audio') : ''}</Period></MPD>`;
}
function expandManifest(mpd: string, durationSeconds: number) {
  const count = Math.max(1, Math.ceil(durationSeconds / 4));
  const out = mpd
    .replace(/mediaPresentationDuration="PT[^"]*"/, `mediaPresentationDuration="PT${durationSeconds}S"`)
    .replace(/<MPD\b/, '<MPD minimumUpdatePeriod="PT4S"');
  return out.replace(/(<SegmentTemplate\b[^>]*timescale="(\d+)"[^>]*>\s*<SegmentTimeline>)[\s\S]*?(<\/SegmentTimeline>)/g,
    (_all, head: string, ts: string, tail: string) => `${head}<S t="0" d="${4 * Number(ts)}" r="${count - 1}"/>${tail}`);
}
function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}
export function injectManifestPrefix(mpd: string, prefix: string) {
  let templates = 0;
  const out = mpd
    .replace(/<BaseURL>([^<]+)<\/BaseURL>/gi, (all, raw: string) => {
      const clean = raw.trim().replace(/^\.?\//, '');
      if (!clean || clean.includes('://') || clean.includes('..')) return all;
      return `<BaseURL>${escapeXml(prefix + clean)}</BaseURL>`;
    })
    .replace(/(initialization|media)="([^"]+)"/g, (all, attrName: string, file: string) => {
      const clean = file.replace(/&amp;/g, '&').split('?')[0]!.split('/').pop() ?? '';
      if (!clean || clean.includes('..')) return all;
      templates++;
      return `${attrName}="${escapeXml(prefix + clean)}"`;
    });
  return { out, templates };
}
export function parseQualities(mpd: string): TranscodeQuality[] {
  const out: TranscodeQuality[] = [];
  for (const match of mpd.matchAll(/<Representation\b([^>]*)>/gi)) {
    const head = match[1]!;
    const codecs = attr(head, 'codecs');
    const height = num(attr(head, 'height'));
    const bitrate = Math.round(num(attr(head, 'bandwidth')) / 1000);
    if (!codecs || !height) continue;
    out.push({ id: out.length, height, bitrate, codecs, label: `${height}p · ${bitrate} kbps${/^(hev1|hvc1)/.test(codecs) ? ' (HEVC)' : ''}` });
  }
  return out;
}

export class MovieBoxTranscoder {
  private readonly jobs = new Map<string, Promise<void>>();
  private readonly states = new Map<string, TranscodeState>();
  private readonly root: string;
  private readonly ffmpeg: string;
  private readonly fetcher: typeof fetch;
  private readonly direct: boolean;
  private readonly agent = new HttpsAgent({ keepAlive: true, maxSockets: 128, maxFreeSockets: 64, timeout: REQUEST_TIMEOUT });
  constructor(options: { stateDir?: string; ffmpeg?: string; fetcher?: typeof fetch } = {}) {
    this.root = join(options.stateDir ?? process.env.VM_STATE_DIR ?? '.', 'moviebox-transcode');
    this.ffmpeg = options.ffmpeg ?? process.env.VM_FFMPEG ?? 'ffmpeg';
    this.fetcher = options.fetcher ?? fetch;
    this.direct = !options.fetcher;
  }
  private trace(level: 'debug' | 'info' | 'warn' | 'error', event: string, fields: Record<string, string | number | boolean | undefined> = {}, error?: unknown) {
    const detail = Object.entries(fields).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${String(v)}`).join(' ');
    log(level, 'moviebox-transcode', `${event}${detail ? ' ' + detail : ''}`, undefined, error);
  }
  key(url: string) { return createHash('sha256').update(url).digest('hex').slice(0, 24); }
  private dir(key: string) { return join(this.root, key); }
  private saveState(state: TranscodeState) {
    const dir = this.dir(state.key);
    mkdirSync(dir, { recursive: true });
    const target = join(dir, 'state.json');
    writeFileSync(target + '.tmp', JSON.stringify(state));
    renameSync(target + '.tmp', target);
    this.states.set(state.key, state);
  }
  status(key: string): TranscodeState | undefined {
    const cached = this.states.get(key);
    if (cached) {
      if (cached.state === 'ready' && !existsSync(join(this.dir(key), 'manifest.mpd'))) {
        this.states.delete(key);
        return;
      }
      return cached;
    }
    const file = join(this.dir(key), 'state.json');
    if (!existsSync(file)) return;
    try {
      const state = JSON.parse(readFileSync(file, 'utf8')) as TranscodeState;
      if (state.state === 'ready' && !existsSync(join(this.dir(key), 'manifest.mpd'))) state.state = 'error';
      this.states.set(key, state);
      return state;
    } catch { return; }
  }
  localManifest(key: string): string | undefined {
    const file = join(this.dir(key), 'manifest.mpd');
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  }
  localSegment(key: string, file: string): Buffer | undefined {
    if (!/^[a-zA-Z0-9_.$-]{1,200}$/.test(file) || file.includes('..')) return;
    const target = join(this.dir(key), file);
    try {
      if (!existsSync(target) || !statSync(target).isFile()) return;
      return readFileSync(target);
    } catch { return; }
  }
  async waitForSegment(key: string, file: string, timeout = 60_000): Promise<Buffer | undefined> {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const data = this.localSegment(key, file);
      if (data) return data;
      await new Promise(r => setTimeout(r, 250));
    }
    return;
  }
  async fetchWithRedirects(url: string, cookie: string | undefined, method: 'GET' | 'HEAD' = 'GET'): Promise<Response> {
    let target = new URL(url), current = method;
    for (let hop = 0; hop <= 3; hop++) {
      const res = await this.fetcher(target, {
        method: current, redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT),
        headers: cookie ? { Cookie: cookie } : {},
      });
      if (res.status < 300 || res.status >= 400 || hop === 3) return res;
      const next = safeUrl(res.headers.get('location') ?? '', target);
      await res.body?.cancel().catch(() => {});
      if (!next) throw new Error('Upstream redirect to disallowed host.');
      if (res.status === 303) current = 'GET';
      target = next;
    }
    throw new Error('Too many upstream redirects.');
  }
  private httpsGet(url: URL, cookie: string | undefined, tmp: string): Promise<{ status: number; location?: string; done?: Promise<void> }> {
    return new Promise((resolve, reject) => {
      const req = httpsRequest(url, {
        method: 'GET', agent: this.agent, timeout: REQUEST_TIMEOUT,
        headers: { 'Accept': '*/*', 'User-Agent': 'Mozilla/5.0', ...(cookie ? { Cookie: cookie } : {}) },
      }, res => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          res.resume();
          resolve({ status, location: res.headers.location });
          return;
        }
        if (status !== 200) { res.resume(); resolve({ status }); return; }
        const done = new Promise<void>((ok, fail) => {
          const out = createWriteStream(tmp);
          res.on('error', fail);
          out.on('error', fail);
          out.on('finish', ok);
          res.pipe(out);
        });
        resolve({ status, done });
      });
      req.on('timeout', () => req.destroy(new Error('Download timed out.')));
      req.on('error', reject);
      req.end();
    });
  }
  private async downloadToDisk(url: string, cookie: string | undefined, dest: string) {
    if (!this.direct) {
      const res = await this.fetchWithRedirects(url, cookie);
      if (!res.ok || !res.body) throw new Error(`Segment HTTP ${res.status}`);
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      return;
    }
    let target = new URL(url);
    const tmp = `${dest}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      for (let hop = 0; hop <= 3; hop++) {
        const res = await this.httpsGet(target, cookie, tmp);
        if (res.status >= 300 && res.status < 400) {
          const next = safeUrl(res.location ?? '', target);
          if (!next) throw new Error('Disallowed upstream redirect.');
          target = next;
          continue;
        }
        if (res.status !== 200 || !res.done) throw new Error(`Segment HTTP ${res.status}`);
        await res.done;
        renameSync(tmp, dest);
        return;
      }
      throw new Error('Too many upstream redirects.');
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  ensure(url: string, mpd: string, cookie: string | undefined, durationHint?: number): TranscodeState {
    const key = this.key(url);
    this.startedAt(key);
    const existing = this.status(key);
    if (existing && (existing.state === 'ready' || existing.state === 'queued' || existing.state === 'downloading' || existing.state === 'encoding')) return existing;
    const reps = parseRepresentations(mpd, new URL(url));
    const videos = reps.filter(r => /^(hev1|hvc1|avc1|avc3)/i.test(r.codecs)).sort((a, b) => a.width * a.height - b.width * b.height);
    const audio = reps.find(r => /^mp4a/i.test(r.codecs));
    const source = videos.find(r => r.height >= 480) ?? videos[videos.length - 1];
    if (!source || !audio) {
      const state: TranscodeState = { key, state: 'error', progress: 0, total: 0, duration: durationHint ?? 0, qualities: [], error: 'No compatible video/audio representation found.' };
      this.saveState(state);
      return state;
    }
    const hasAvcSource = /^(avc1|avc3)/i.test(source.codecs) && reps.every(r => !/^(hev1|hvc1)/i.test(r.codecs));
    if (hasAvcSource) {
      const state: TranscodeState = { key, state: 'ready', progress: 1, total: 1, duration: durationHint ?? 0, qualities: parseQualities(mpd) };
      this.saveState(state);
      return state;
    }
    const durationSeconds = Math.round(source.segments.reduce((sum, s) => sum + s.duration, 0) / source.timescale) || durationHint || 0;
    const profiles = this.planProfiles(source);
    const state: TranscodeState = {
      key, state: 'queued', progress: 0, total: source.segments.length + audio.segments.length + 2,
      duration: durationSeconds, qualities: profiles.map((p, i) => ({ id: i, height: p.height, bitrate: p.bitrate, codecs: p.codecs, label: `${p.height}p · ${p.bitrate} kbps` })),
    };
    this.saveState(state);
    if (!this.jobs.has(key)) {
      const job = this.run(key, url, mpd, cookie, source, audio, profiles, durationSeconds)
        .catch(error => {
          this.trace('error', 'transcode failed', { key }, error);
          this.saveState({ ...state, state: 'error', error: error instanceof Error ? error.message.slice(0, 200) : 'Transcode failed.' });
        })
        .finally(() => { this.jobs.delete(key); });
      this.jobs.set(key, job);
    }
    return state;
  }
  private planProfiles(source: Representation) {
    const high = source.height >= 480
      ? { height: 480, bitrate: 600, codecs: 'avc1.4d401e' }
      : { height: source.height, bitrate: 400, codecs: 'avc1.4d401e' };
    const low = { height: Math.min(360, high.height), bitrate: 350, codecs: 'avc1.4d401e' };
    return high.height === low.height ? [high] : [high, low];
  }
  private async run(key: string, url: string, mpd: string, cookie: string | undefined,
    video: Representation, audio: Representation, profiles: ReturnType<MovieBoxTranscoder['planProfiles']>, durationSeconds: number) {
    const dir = this.dir(key), srcDir = join(dir, 'src');
    rmSync(srcDir, { recursive: true, force: true });
    mkdirSync(srcDir, { recursive: true });
    for (const file of readdirSync(dir)) {
      if (file === 'src' || file === 'state.json') continue;
      rmSync(join(dir, file), { recursive: true, force: true });
    }
    const base = new URL(url);
    const prefix = Math.min(PREFIX_SEGMENTS, Math.max(video.segments.length, audio.segments.length));
    const asFile = (file: string) => ({ file, dest: file });
    const prefixFiles = [asFile(video.init), asFile(audio.init),
      ...video.segments.slice(0, prefix).map(s => asFile(s.file)), ...audio.segments.slice(0, prefix).map(s => asFile(s.file))];
    const restFiles = [...video.segments.slice(prefix).map(s => asFile(s.file)), ...audio.segments.slice(prefix).map(s => asFile(s.file))];
    const allFiles = [...prefixFiles, ...restFiles];
    const download = async (list: typeof allFiles, offset: number) => {
      const queue = [...list];
      let done = offset;
      await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
        while (queue.length) {
          const item = queue.shift()!;
          const dest = join(srcDir, item.dest);
          if (existsSync(dest) && statSync(dest).size > 0) { done++; continue; }
          let lastError: unknown;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const target = safeUrl(item.file, base);
              if (!target) throw new Error('Disallowed segment path.');
              await this.downloadToDisk(target.href, cookie, dest);
              if (!statSync(dest).size) throw new Error('Empty segment.');
              break;
            } catch (error) {
              lastError = error;
              if (attempt < 2) await new Promise(r => setTimeout(r, 200 * (attempt + 1)));
            }
          }
          if (!existsSync(dest)) throw lastError;
          if (++done % 40 === 0 || done === allFiles.length) {
            this.saveState({ ...this.status(key)!, progress: done });
          }
        }
      }));
    };
    this.saveState({ ...this.status(key)!, state: 'downloading', progress: 0, total: allFiles.length });
    this.trace('info', 'download start', { key, segments: allFiles.length, prefix, duration: durationSeconds });
    await download(prefixFiles, 0);
    const prefixVideo = { ...video, segments: video.segments.slice(0, prefix) };
    const prefixAudio = { ...audio, segments: audio.segments.slice(0, prefix) };
    const prefixDuration = Math.round(prefixVideo.segments.reduce((sum, s) => sum + s.duration, 0) / video.timescale) || durationSeconds;
    writeFileSync(join(srcDir, 'local-prefix.mpd'), localMpd(prefixVideo, prefixAudio, prefixDuration));
    this.saveState({ ...this.status(key)!, state: 'encoding', progress: prefixFiles.length });
    await this.encode(join(srcDir, 'local-prefix.mpd'), join(dir, 'out-prefix'), profiles);
    const outPrefix = join(dir, 'out-prefix');
    writeFileSync(join(outPrefix, 'manifest.mpd'),
      expandManifest(readFileSync(join(outPrefix, 'manifest.mpd'), 'utf8'), durationSeconds));
    await this.swapOutput(dir, outPrefix);
    const prefixManifest = readFileSync(join(dir, 'manifest.mpd'), 'utf8');
    this.saveState({ ...this.status(key)!, state: 'ready', partial: true, progress: prefixFiles.length,
      qualities: parseQualities(prefixManifest) });
    this.trace('info', 'prefix ready', { key, seconds: prefixDuration, segments: prefixFiles.length,
      elapsedMs: Date.now() - this.startedAt(key) });
    if (restFiles.length) {
      this.saveState({ ...this.status(key)!, state: 'ready', partial: true, progress: prefixFiles.length });
      await download(restFiles, prefixFiles.length);
    }
    writeFileSync(join(srcDir, 'local.mpd'), localMpd(video, audio, durationSeconds));
    this.saveState({ ...this.status(key)!, state: 'ready', partial: true, progress: allFiles.length });
    await this.encode(join(srcDir, 'local.mpd'), join(dir, 'out-full'), profiles);
    await this.swapOutput(dir, join(dir, 'out-full'));
    const manifest = readFileSync(join(dir, 'manifest.mpd'), 'utf8');
    this.saveState({ ...this.status(key)!, state: 'ready', partial: false, progress: allFiles.length,
      qualities: parseQualities(manifest) });
    rmSync(srcDir, { recursive: true, force: true });
    this.trace('info', 'transcode ready', { key, duration: durationSeconds, qualities: this.status(key)!.qualities.length });
    this.cleanup();
  }
  private readonly starts = new Map<string, number>();
  private startedAt(key: string) {
    if (!this.starts.has(key)) this.starts.set(key, Date.now());
    return this.starts.get(key)!;
  }
  private async swapOutput(dir: string, outDir: string) {
    const files = readdirSync(outDir).sort((a, b) => a === 'manifest.mpd' ? 1 : b === 'manifest.mpd' ? -1 : 0);
    for (const name of files) {
      const tmp = join(dir, `.swap.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
      writeFileSync(tmp, readFileSync(join(outDir, name)));
      renameSync(tmp, join(dir, name));
    }
    rmSync(outDir, { recursive: true, force: true });
  }
  private encode(input: string, dir: string, profiles: ReturnType<MovieBoxTranscoder['planProfiles']>) {
    mkdirSync(dir, { recursive: true });
    const args = ['-hide_banner', '-loglevel', 'warning', '-i', input];
    if (profiles.length > 1) {
      const split = `[0:v]split=${profiles.length}${profiles.map((_, i) => `[v${i}]`).join('')}`;
      const scales = profiles.map((p, i) => `[v${i}]scale=-2:${p.height}[s${i}]`).join(';');
      args.push('-filter_complex', `${split};${scales}`);
    }
    profiles.forEach((p, i) => {
      if (profiles.length === 1) args.push('-vf', `scale=-2:${p.height}`);
      args.push('-map', profiles.length > 1 ? `[s${i}]` : '0:v:0',
        `-c:v:${i}`, 'libx264', '-preset', 'veryfast', '-profile:v', 'main',
        `-b:v:${i}`, `${p.bitrate}k`, `-pix_fmt:v:${i}`, 'yuv420p');
    });
    args.push('-map', '0:a:0?', '-c:a', 'aac', '-b:a', '96k', '-f', 'dash',
      '-seg_duration', '4', '-use_template', '1', '-use_timeline', '1', '-window_size', '0', '-remove_at_exit', '0',
      '-init_seg_name', 'init-stream$RepresentationID$.m4s', '-media_seg_name', 'chunk-stream$RepresentationID$-$Number%05d$.m4s',
      '-y', join(dir, 'manifest.mpd'));
    return new Promise<void>((resolve, reject) => {
      const proc = spawn(this.ffmpeg, args, { stdio: ['ignore', 'ignore', 'pipe'] });
      let stderr = '';
      proc.stderr.on('data', chunk => { stderr = (stderr + chunk.toString()).slice(-4000); });
      proc.on('error', reject);
      proc.on('exit', code => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-300)}`));
      });
    });
  }
  private cleanup() {
    try {
      const dirs = readdirSync(this.root).filter(name => /^[a-f0-9]{24}$/.test(name))
        .map(name => ({ name, mtime: statSync(join(this.root, name)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime);
      for (const old of dirs.slice(10)) rmSync(join(this.root, old.name), { recursive: true, force: true });
    } catch {}
  }
}
