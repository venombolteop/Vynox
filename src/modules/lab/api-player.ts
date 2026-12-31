import { createHmac, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { LabError } from './jobs.js';

export type ApiSection = 'youtube' | 'adult';
export type ApiMode = 'audio' | 'video';
export type ApiResult = {
  id: string; title: string; channel: string; site: string; url: string;
  seconds?: number; thumbnail?: string; section: ApiSection; modes: ApiMode[]; videoId?: string;
};
type StreamToken = { url: string; user: number; session: string; adult: boolean; mode: ApiMode; expires: number };
type ShareLink = { url: string; title: string; seconds?: number; thumbnail?: string; section: ApiSection; expires: number };
type CacheItem<T> = { value: T; expires: number };
const videoId = /^[A-Za-z0-9_-]{11}$/;
const sessionPattern = /^[a-f0-9]{48}$/;
const streamPattern = /^[a-f0-9]{32}$/;
const maxResponse = 256 * 1024;
const resultTtl = 30 * 60_000;
const tokenTtl = 60 * 60_000;
const minute = 60_000;
const adultHosts = new Set([
  'www.pornhub.org', 'www.pornhub.com', 'www.pornhub.net',
  'www.xvideos.com', 'www.xnxx.com', 'xhamster.com', 'www.xhamster.com',
  'www.redtube.com', 'www.youporn.com', 'www.eporner.com',
]);
const heights = new Set([360, 480, 720]);
const queryText = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 120) throw new LabError('Enter a search of 1–120 characters.');
  const query = value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/gu, ' ').trim();
  if (!query) throw new LabError('Enter a search of 1–120 characters.');
  return query;
};
const cleanText = (value: unknown, max: number) => typeof value === 'string'
  ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/gu, ' ').trim().slice(0, max) : '';
const secondsOf = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 86400
  ? Math.floor(value) : undefined;
async function readJson(res: Response) {
  const length = Number(res.headers.get('content-length') ?? 0);
  if (!Number.isFinite(length) || length < 0 || length > maxResponse || !res.body) {
    await res.body?.cancel().catch(() => {});
    throw new Error('Invalid response');
  }
  const reader = res.body.getReader();
  let size = 0;
  const chunks: Buffer[] = [];
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxResponse) throw new Error('Response too large');
      chunks.push(Buffer.from(next.value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
function originOf(value: string) {
  try {
    const url = new URL(value);
    if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !(url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(url.hostname))) return;
    return url;
  } catch { return; }
}
function privateImageHost(host: string) {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local') || name.endsWith('.internal')) return true;
  if (!isIP(name)) return false;
  if (isIP(name) === 6) return name === '::' || name === '::1' || name.startsWith('::ffff:') || name.startsWith('fc') || name.startsWith('fd') || name.startsWith('fe80');
  const parts = name.split('.');
  const a = Number(parts[0]), b = Number(parts[1]);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
function httpsImage(value: unknown) {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2000 || privateImageHost(url.hostname)) return;
    return url.href;
  } catch { return; }
}
function safeStreamUrl(value: unknown, base?: URL) {
  if (!base) return;
  let url: URL;
  try { url = new URL(String(value ?? ''), base); } catch { return; }
  if (url.username || url.password || url.href.length > 4096) return;
  const loopbackBase = base.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(base.hostname);
  if (url.protocol === 'http:') {
    if (!loopbackBase || url.origin !== base.origin) return;
  } else if (url.protocol !== 'https:' || privateImageHost(url.hostname)) return;
  return url;
}
function youtubeId(value: unknown) {
  if (typeof value !== 'string') return;
  if (videoId.test(value)) return value;
  try {
    const url = new URL(value);
    if (!['www.youtube.com', 'm.youtube.com', 'youtube.com', 'youtu.be', 'www.youtube-nocookie.com'].includes(url.hostname)) return;
    const id = url.hostname === 'youtu.be' ? url.pathname.slice(1).split('/')[0]
      : url.searchParams.get('v') ?? /^\/(?:embed|shorts|live|v)\/([^/]+)/.exec(url.pathname)?.[1];
    return id && videoId.test(id) ? id : undefined;
  } catch { return; }
}

export class ApiPlayer {
  private readonly base?: URL;
  private readonly mediaKey: string;
  private readonly secret: Buffer;
  private readonly adultGlobal: boolean;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly active?: (user: number, session: string) => boolean;
  private readonly queries = new Map<string, CacheItem<ApiResult[]>>();
  private readonly results = new Map<string, CacheItem<ApiResult>>();
  private readonly images = new Map<string, { value: string; expires: number }>();
  private readonly tokens = new Map<string, StreamToken>();
  private readonly links = new Map<string, ShareLink>();
  private readonly consent = new Map<string, number>();
  private readonly quota = new Map<number, { start: number; count: number }>();
  private globalCalls: number[] = [];

  constructor(options: { base?: string; key?: string; adultEnabled?: boolean; fetcher?: typeof fetch; now?: () => number; active?: (user: number, session: string) => boolean } = {}) {
    const raw = (options.base ?? process.env.VM_MEDIA_URL ?? '').trim();
    this.base = raw ? originOf(raw) : undefined;
    this.mediaKey = (options.key ?? process.env.VM_MEDIA_KEY ?? '').trim();
    this.secret = randomBytes(32);
    const flag = options.adultEnabled ?? process.env.VM_LISTEN_ADULT_ENABLED ?? '1';
    this.adultGlobal = !['0', 'false', 'off', 'no'].includes(String(flag).trim().toLowerCase());
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
    this.active = options.active;
  }
  get configured() { return !!this.base; }
  get adultEnabled() { return this.configured && this.adultGlobal; }
  private consentKey(user: number, session: string) { return user + ':' + session; }
  hasConsent(user: number, session: string) {
    const key = this.consentKey(user, session), expires = this.consent.get(key);
    if (typeof expires !== 'number' || expires <= this.now()) { this.consent.delete(key); return false; }
    if (this.active?.(user, session) && expires - this.now() < 60 * 60_000) this.consent.set(key, this.now() + 60 * 60_000);
    return true;
  }
  rememberImage(id: unknown, value: unknown) {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || typeof value !== 'string') return;
    let url: URL;
    try { url = new URL(value); } catch { return; }
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 2000 || privateImageHost(url.hostname)) return;
    if (this.images.has(id)) this.images.delete(id);
    this.images.set(id, { value: url.href, expires: this.now() + 24 * 60 * minute });
    while (this.images.size > 1024) this.images.delete(this.images.keys().next().value!);
  }
  imageFor(id: unknown) {
    if (typeof id !== 'string') return;
    const entry = this.images.get(id);
    return entry && entry.expires > this.now() ? entry.value : undefined;
  }
  adultStatus(user: number, session: string) {
    return { enabled: this.adultEnabled, consent: this.hasConsent(user, session) };
  }
  setAdultConsent(user: number, session: string, enabled: unknown, confirmed: unknown) {
    if (!Number.isSafeInteger(user) || user < 1 || typeof session !== 'string' || !sessionPattern.test(session)) {
      throw new LabError('Reopen in Telegram.');
    }
    if (enabled === false) {
      this.consent.delete(this.consentKey(user, session));
      for (const [id, token] of this.tokens) if (token.adult && token.user === user && token.session === session) this.tokens.delete(id);
      return this.adultStatus(user, session);
    }
    if (enabled !== true || confirmed !== true) throw new LabError('Confirm that you are 18 or older.');
    if (!this.adultEnabled) throw new LabError('Adult section is disabled on this server.');
    this.consent.set(this.consentKey(user, session), this.now() + 60 * 60_000);
    return this.adultStatus(user, session);
  }
  private requireAdult(user: number, session: unknown) {
    if (!this.adultEnabled) throw new LabError('Adult section is disabled on this server.');
    if (!this.consented(user, session)) throw new LabError('Confirm 18+ access before viewing adult videos.');
  }
  private prune() {
    const now = this.now();
    for (const [id, item] of this.queries) if (item.expires <= now) this.queries.delete(id);
    for (const [id, item] of this.results) if (item.expires <= now) this.results.delete(id);
    for (const [id, token] of this.tokens) if (token.expires + 60 * 60_000 <= now) this.tokens.delete(id);
    for (const [id, entry] of this.links) if (entry.expires <= now) this.links.delete(id);
    for (const [key, expires] of this.consent) if (expires <= now) this.consent.delete(key);
    for (const [id, entry] of this.quota) if (now - entry.start >= minute) this.quota.delete(id);
    for (const [id, entry] of this.images) if (entry.expires <= now) this.images.delete(id);
    this.globalCalls = this.globalCalls.filter(t => t > now - minute);
  }
  private permit(user: number) {
    this.prune();
    if (this.globalCalls.length >= 240) throw new LabError('Media API is busy. Try again shortly.');
    let entry = this.quota.get(user);
    if (!entry) {
      if (this.quota.size >= 2048) throw new LabError('Media API is busy. Try again shortly.');
      entry = { start: this.now(), count: 0 };
      this.quota.set(user, entry);
    }
    if (++entry.count > 20) throw new LabError('Slow down and try again shortly.');
    this.globalCalls.push(this.now());
  }
  private async api(path: string, body: Record<string, unknown>, timeout = 20_000) {
    if (!this.base) throw new LabError('Media API is not configured.');
    const res = await this.fetcher(new URL(path, this.base), {
      method: 'POST', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(timeout),
      headers: { 'content-type': 'application/json', accept: 'application/json', ...(this.mediaKey ? { 'x-api-key': this.mediaKey } : {}) },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const failure = await readJson(res).catch(() => null) as { detail?: unknown; error?: unknown } | null;
      const detail = typeof failure?.detail === 'string' ? cleanText(failure.detail, 160)
        : typeof failure?.error === 'string' ? cleanText(failure.error, 160) : '';
      throw new LabError(res.status === 429 ? 'Media API is rate limited.' : detail || 'Media API is unavailable right now.');
    }
    return readJson(res);
  }
  private resultId(section: ApiSection, url: string) {
    return createHmac('sha256', this.secret).update(section + '\n' + url).digest('hex').slice(0, 24);
  }
  private normalize(section: ApiSection, raw: unknown): ApiResult[] {
    const root = raw as Record<string, unknown>;
    const items = Array.isArray(raw) ? raw : Array.isArray(root?.results) ? root.results : Array.isArray(root?.items) ? root.items : undefined;
    if (!Array.isArray(items)) throw new Error('Invalid metadata');
    const out: ApiResult[] = [], seen = new Set<string>();
    for (const item of items.slice(0, 24)) {
      if (!item || typeof item !== 'object') continue;
      const row = item as Record<string, unknown>;
      let url: string, title: string, channel = '', site = '', ytId: string | undefined;
      if (section === 'youtube') {
        if (row.available === false || row.is_live === true || row.isLive === true || row.live === true) continue;
        const vid = youtubeId(row.id ?? row.videoId ?? row.video_id ?? row.url ?? row.link);
        if (!vid) continue;
        ytId = vid;
        url = 'https://www.youtube.com/watch?v=' + vid;
        title = cleanText(row.title ?? row.name, 160);
        channel = cleanText(row.channel ?? row.uploader ?? row.author ?? row.channelTitle ?? row.creator, 100);
        site = 'YouTube';
      } else {
        const rawUrl = typeof row.url === 'string' ? row.url : typeof row.link === 'string' ? row.link : '';
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !adultHosts.has(parsed.hostname)) continue;
          url = parsed.href;
        } catch { continue; }
        title = cleanText(row.title, 120) || 'Video';
        site = cleanText(row.site, 40) || 'Video';
        channel = site;
      }
      if (!title || seen.has(url)) continue;
      seen.add(url);
      const key = this.resultId(section, url);
      const thumb = httpsImage(row.thumbnail ?? row.thumb ?? row.thumbnailUrl ?? row.thumbnail_url);
      const seconds = secondsOf(row.duration ?? row.lengthSeconds ?? row.seconds);
      if (thumb) this.rememberImage(key, thumb);
      out.push({
        id: key, title, channel, site, url, section,
        ...(seconds ? { seconds } : {}),
        ...(ytId ? { videoId: ytId } : {}),
        ...(thumb ? { thumbnail: '/api/stream/thumb/' + key } : {}),
        modes: section === 'adult' ? ['video'] : ['audio', 'video'],
      });
      if (out.length >= 12) break;
    }
    return out;
  }
  async search(user: number, session: string, section: unknown, value: unknown) {
    if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid user.');
    if (section !== 'youtube' && section !== 'adult') throw new LabError('Unknown section.');
    if (section === 'adult') {
      if (!this.adultEnabled) return { query: '', section, status: 'disabled', results: [] as ApiResult[] };
      if (!this.hasConsent(user, session)) return { query: '', section, status: 'confirm_required', results: [] as ApiResult[] };
    }
    if (!this.configured) return { query: '', section, status: 'disabled', results: [] as ApiResult[] };
    const query = queryText(value);
    const cacheKey = section + '\n' + query.toLocaleLowerCase('en');
    const hit = this.queries.get(cacheKey);
    if (hit && hit.expires > this.now()) return { query, section, status: 'ok', results: hit.value };
    this.permit(user);
    try {
      const raw = await this.api(section === 'adult' ? '/v1/xsearch' : '/v1/search', { q: query, limit: 12 }, section === 'adult' ? 35_000 : 20_000);
      const results = this.normalize(section, raw);
      for (const item of results) {
        this.results.set(item.id, { value: item, expires: this.now() + resultTtl });
        if (item.thumbnail) this.rememberImage(item.id, item.thumbnail);
      }
      this.queries.set(cacheKey, { value: results, expires: this.now() + 5 * minute });
      return { query, section, status: 'ok', results };
    } catch (error) {
      return { query, section, status: 'unavailable', results: [], error: error instanceof Error ? error.message : 'Unavailable' };
    }
  }
  private getResult(id: unknown) {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id)) return;
    const item = this.results.get(id);
    return item && item.expires > this.now() ? item.value : undefined;
  }
  private resultFromHistory(id: unknown, row: unknown): ApiResult | undefined {
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || !row || typeof row !== 'object') return;
    const saved = row as Record<string, unknown>;
    if (saved.id !== 'ext:' + id) return;
    const title = cleanText(saved.title, 160);
    if (!title) return;
    const section = saved.section === 'adult' ? 'adult' : saved.section === 'youtube' ? 'youtube' : undefined;
    if (!section) return;
    let url: string;
    if (section === 'youtube') {
      const vid = youtubeId(saved.url);
      if (!vid) return;
      url = 'https://www.youtube.com/watch?v=' + vid;
    } else {
      try {
        const parsed = new URL(String(saved.url));
        if (parsed.protocol !== 'https:' || parsed.username || parsed.password || !adultHosts.has(parsed.hostname)) return;
        url = parsed.href;
      } catch { return; }
    }
    if (typeof saved.imageUrl === 'string') this.rememberImage(id, saved.imageUrl);
    const thumbnail = typeof saved.thumb === 'string' && saved.thumb.startsWith('/api/stream/thumb/' + id) && saved.thumb.length <= 120 && this.imageFor(id) ? saved.thumb : undefined;
    return {
      id, title, channel: cleanText(saved.artist, 100), site: cleanText(saved.artist, 40), url, section,
      ...(secondsOf(saved.seconds) ? { seconds: secondsOf(saved.seconds) } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      modes: section === 'adult' ? ['video'] : ['audio', 'video'],
    };
  }
  async link(user: number, session: string, id: unknown, requested: unknown, rawHeight: unknown, fallback?: unknown) {
    if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid user.');
    if (requested !== 'audio' && requested !== 'video') throw new LabError('Choose audio or video.');
    const item = this.getResult(id) ?? this.resultFromHistory(id, fallback);
    if (!item) throw new LabError('Search again and choose a result.');
    let mode: ApiMode = requested;
    if (item.section === 'adult') {
      this.requireAdult(user, session);
      if (mode !== 'video') throw new LabError('Adult videos are video-only with audio.');
    }
    const height = typeof rawHeight === 'number' && heights.has(rawHeight) ? rawHeight : undefined;
    const payload: Record<string, unknown> = { url: item.url, type: mode };
    if (mode === 'video' && height) payload.height = height;
    this.permit(user);
    const raw = await this.api('/v1/link', payload, 45_000) as Record<string, unknown>;
    const upstream = safeStreamUrl(raw.stream_url ?? raw.url, this.base);
    if (!upstream) throw new LabError('Stream unavailable.');
    this.prune();
    if (this.tokens.size >= 512) {
      const oldest = this.tokens.keys().next().value;
      if (oldest !== undefined) this.tokens.delete(oldest);
    }
    const token = randomBytes(16).toString('hex');
    const title = cleanText(raw.title, 160) || item.title;
    const seconds = secondsOf(raw.duration) ?? item.seconds;
    const upstreamSlug = /^\/stream\/([A-Za-z0-9_-]{6,32})$/.exec(upstream.pathname)?.[1];
    const existing = upstreamSlug ? this.links.get(upstreamSlug) : undefined;
    const slug = upstreamSlug && (!existing || existing.url === upstream.href && existing.section === item.section && existing.title === title)
      ? upstreamSlug : randomBytes(9).toString('base64url');
    const expires = this.now() + tokenTtl;
    this.tokens.set(token, { url: upstream.href, user, session, adult: item.section === 'adult', mode, expires });
    if (this.links.size >= 512) {
      const oldest = this.links.keys().next().value;
      if (oldest !== undefined) this.links.delete(oldest);
    }
    this.links.set(slug, { url: upstream.href, title, seconds, thumbnail: item.thumbnail, section: item.section, expires });
    return {
      id: item.id, title, mode,
      stream: '/api/stream/t/' + token, seconds,
      quality: cleanText(raw.quality, 20), thumbnail: item.thumbnail, section: item.section,
      permalink: '/stream/' + slug, share: '/?api=' + slug,
    };
  }
  async linkPermalink(user: number, session: string, raw: unknown, requested: unknown, fallback?: unknown) {
    if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid user.');
    if (requested !== 'audio' && requested !== 'video') throw new LabError('Choose audio or video.');
    if (typeof raw !== 'string' || !/^\/(?:stream\/)?[A-Za-z0-9_-]{6,32}$/.test(raw)) throw new LabError('Invalid permalink.');
    this.prune();
    const path = raw.startsWith('/stream/') ? raw : '/stream/' + raw;
    const slug = path.slice('/stream/'.length);
    const saved = this.findHistoryForPermalink(path, fallback) ?? this.findHistoryForPermalink('/?api=' + slug, fallback);
    const savedId = typeof saved?.id === 'string' && saved.id.startsWith('ext:') ? saved.id.slice(4) : undefined;
    const item = (savedId ? this.resultFromHistory(savedId, saved) : undefined) ?? this.getResult(savedId);
    const entry = this.links.get(slug);
    const target = safeStreamUrl(entry?.url ?? path, this.base);
    if (!target || (!entry && target.origin !== this.base?.origin)) throw new LabError('Invalid or expired permalink.');
    const section = entry?.section ?? item?.section ?? 'youtube';
    if (section === 'adult') {
      this.requireAdult(user, session);
      if (requested !== 'video') throw new LabError('Adult videos are video-only with audio.');
    }
    if (this.tokens.size >= 512) {
      const oldest = this.tokens.keys().next().value;
      if (oldest !== undefined) this.tokens.delete(oldest);
    }
    const token = randomBytes(16).toString('hex');
    this.tokens.set(token, { url: target.href, user, session, adult: section === 'adult', mode: requested as ApiMode, expires: this.now() + tokenTtl });
    return {
      id: item?.id ?? 'permalink', title: entry?.title ?? item?.title ?? 'Permalink stream', mode: requested,
      stream: '/api/stream/t/' + token, seconds: entry?.seconds ?? item?.seconds, thumbnail: entry?.thumbnail ?? item?.thumbnail,
      section, permalink: path, share: '/?api=' + slug,
    };
  }
  private findHistoryForPermalink(path: string, fallback: unknown) {
    if (Array.isArray(fallback)) {
      for (const row of fallback) {
        if (row && typeof row === 'object' && String((row as Record<string, unknown>).permalink) === path) return row as Record<string, unknown>;
      }
    }
    return;
  }
  private tokenFor(raw: unknown, session: unknown, active: (user: number, session: string) => boolean) {
    if (typeof raw !== 'string' || !streamPattern.test(raw)) return;
    const token = this.tokens.get(raw);
    if (!token) return;
    if (!active(token.user, token.session)) return;
    if (token.expires <= this.now()) token.expires = this.now() + tokenTtl;
    return token;
  }
  consented(user: number, session: unknown) { return typeof session === 'string' && this.hasConsent(user, session); }
  async roomItem(user: number, session: unknown, id: unknown, requested: unknown, rawHeight: unknown, fallback?: unknown) {
    if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid user.');
    if (!this.configured) throw new LabError('Player API is unavailable.');
    const item = this.getResult(id) ?? this.resultFromHistory(id, fallback);
    if (!item) throw new LabError('Search again and choose a result.');
    const mode: ApiMode = item.section === 'adult' ? 'video' : requested === 'video' ? 'video' : 'audio';
    if (item.section === 'adult') this.requireAdult(user, session);
    const height = typeof rawHeight === 'number' && heights.has(rawHeight) ? rawHeight : undefined;
    const payload: Record<string, unknown> = { url: item.url, type: mode };
    if (mode === 'video' && height) payload.height = height;
    this.permit(user);
    const raw = await this.api('/v1/link', payload, 45_000) as Record<string, unknown>;
    const upstream = safeStreamUrl(raw.stream_url ?? raw.url, this.base);
    if (!upstream) throw new LabError('Stream unavailable.');
    return {
      url: upstream.href, title: cleanText(raw.title, 160) || item.title,
      seconds: secondsOf(raw.duration) ?? item.seconds, thumbnail: item.thumbnail,
      section: item.section, mode,
    };
  }
  async stream(req: IncomingMessage, res: ServerResponse, raw: unknown, session: unknown, active: (user: number, session: string) => boolean) {
    const token = this.tokenFor(raw, session, active);
    if (!token) { res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ error: 'Playback session expired. Tap play again.' })); return; }
    if (token.adult && !this.hasConsent(token.user, token.session)) {
      res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ error: '18+ access is required.' })); return;
    }
    await this.proxy(req, res, token.url, token.user, token.session, token.adult, token.mode);
  }
  async proxy(req: IncomingMessage, res: ServerResponse, url: string, user: number, session: unknown, adult: boolean, mode: ApiMode) {
    const range = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined;
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    let idle = setTimeout(() => controller.abort(), 180_000);
    const bump = () => { clearTimeout(idle); idle = setTimeout(() => controller.abort(), 180_000); };
    const finish = () => clearTimeout(idle);
    try {
      let target = new URL(url), method = req.method === 'HEAD' ? 'HEAD' : 'GET';
      let upstream: Response | undefined;
      for (let hop = 0; hop <= 3; hop++) {
        for (let attempt = 0; attempt < 2 && !controller.signal.aborted; attempt++) {
          try {
            upstream = await this.fetcher(target, {
              method, redirect: 'manual', cache: 'no-store',
              signal: controller.signal,
              headers: { ...(this.base && target.origin === this.base.origin && this.mediaKey ? { 'x-api-key': this.mediaKey } : {}), ...(range ? { Range: range } : {}) },
            });
          } catch (e) {
            if (attempt || controller.signal.aborted) throw e;
            await new Promise(r => setTimeout(r, 150));
            continue;
          }
          if (upstream.status < 502 || upstream.status > 504 || attempt) break;
          await upstream.body?.cancel().catch(() => {});
          upstream = undefined;
          await new Promise(r => setTimeout(r, 150));
        }
        if (!upstream) break;
        if (upstream.status < 300 || upstream.status >= 400) break;
        const location = upstream.headers.get('location'), status = upstream.status;
        await upstream.body?.cancel().catch(() => {});
        upstream = undefined;
        const next = hop < 3 ? safeStreamUrl(location, target) : undefined;
        if (!next) break;
        if (status === 303) method = 'GET';
        target = next;
      }
      if (!upstream || (!upstream.ok && upstream.status !== 416) || (method !== 'HEAD' && upstream.status !== 416 && !upstream.body)) {
        finish();
        await upstream?.body?.cancel().catch(() => {});
        res.writeHead(upstream?.status === 416 ? 416 : 502, { 'Cache-Control': 'private, no-store' });
        res.end(); return;
      }
      const type = upstream.headers.get('content-type') ?? (mode === 'video' ? 'video/mp4' : 'audio/mpeg');
      const headers: Record<string, string> = {
        'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
      };
      const length = upstream.headers.get('content-length');
      if (length) headers['Content-Length'] = length;
      const rangeValue = upstream.headers.get('content-range');
      if (rangeValue) headers['Content-Range'] = rangeValue;
      res.writeHead(upstream.status, headers);
      if (method === 'HEAD' || !upstream.body) { finish(); await upstream.body?.cancel().catch(() => {}); res.end(); return; }
      const source = upstream.body;
      const expected = Number(length ?? 0);
      let sent = 0;
      const reader = source.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          bump();
          sent += value.byteLength;
          if (!res.write(value)) {
            await new Promise<void>(resolve => {
              const done = () => { res.off('drain', done); res.off('close', done); resolve(); };
              res.once('drain', done); res.once('close', done);
            });
          }
        }
      } catch {} finally { reader.releaseLock(); }
      finish();
      if (Number.isFinite(expected) && expected > 0 && sent < expected) { if (!res.destroyed) res.destroy(); return; }
      if (!res.destroyed) res.end();
    } catch {
      finish();
      if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'private, no-store' }); res.end(); }
      else res.destroy();
    }
  }
  async thumb(res: ServerResponse, id: unknown) {
    let url: URL;
    try {
      const image = this.imageFor(id);
      if (!image) throw new Error('No image');
      url = new URL(image);
    } catch {
      res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    try {
      const upstream = await this.fetcher(url, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(6000) });
      const type = upstream.headers.get('content-type') ?? '';
      if (!upstream.ok || !upstream.body || !/^image\/(?:jpeg|png|webp|gif)$/.test(type)) {
        await upstream.body?.cancel().catch(() => {});
        res.writeHead(404, { 'Cache-Control': 'no-store' }); res.end(); return;
      }
      const limit = 512 * 1024;
      const headerLength = Number(upstream.headers.get('content-length') ?? 0);
      if (headerLength > limit) { await upstream.body.cancel().catch(() => {}); res.writeHead(404); res.end(); return; }
      const reader = upstream.body.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value?.byteLength ?? 0;
          if (size > limit) { await reader.cancel().catch(() => {}); res.writeHead(404); res.end(); return; }
          if (value) chunks.push(value);
        }
      } finally { reader.releaseLock(); }
      const image = Buffer.concat(chunks.map(chunk => Buffer.from(chunk)));
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': String(image.length), 'Cache-Control': 'private, max-age=1800' });
      res.end(image);
    } catch { if (!res.headersSent) { res.writeHead(404); res.end(); } }
  }
  async lyrics(user: number, session: string, title: unknown, artist: unknown, duration: unknown) {
    if (!Number.isSafeInteger(user) || user < 1) throw new LabError('Invalid user.');
    if (!this.configured) throw new LabError('Lyrics are unavailable.');
    this.permit(user);
    const cleanTitle = cleanText(title, 160);
    if (!cleanTitle) throw new LabError('Enter a song title.');
    const body: Record<string, unknown> = { title: cleanTitle };
    const cleanArtist = cleanText(artist, 100);
    if (cleanArtist) body.artist = cleanArtist;
    if (typeof duration === 'number' && Number.isFinite(duration) && duration > 0 && duration <= 86400) body.duration = Math.floor(duration);
    return this.api('/v1/lyrics', body, 25_000);
  }
  close() { this.queries.clear(); this.results.clear(); this.images.clear(); this.tokens.clear(); this.consent.clear(); this.quota.clear(); }
}
