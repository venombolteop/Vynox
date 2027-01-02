import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LabError } from './jobs.js';
import { log } from '../../log.js';
import { MovieBoxTranscoder, injectManifestPrefix } from './moviebox-transcode.js';

export type MovieBoxCard = {
  id: string; detailPath: string; title: string; type: number;
  cover?: string; image?: string; rating?: string; year?: string;
  genre?: string; duration?: number; corner?: string; description?: string;
  season?: number; maxEp?: number; hasResource?: boolean;
};
export type MovieBoxRow = { title: string; items: MovieBoxCard[]; kind?: string };
export type MovieBoxHome = { banners: MovieBoxCard[]; rows: MovieBoxRow[]; platforms: string[] };
export type MovieBoxDetail = { card: MovieBoxCard; description: string; seasons: { se: number; maxEp: number }[];
  resolutions: number[]; source?: string; trailer?: string; stars: string[]; recs: MovieBoxCard[] };
export type MovieBoxStream = { url: string; cookie?: string; format: 'MP4' | 'DASH'; duration?: number;
  resolution?: number; title: string; thumbnail?: string; subjectId: string; se: number; ep: number };
type Cache<T> = { value: T; expires: number };
type StreamSession = { stream: MovieBoxStream; user: number; public: boolean; expires: number };

const WEB_API = 'https://h5-api.aoneroom.com';
const MOBILE_HOSTS = ['api6.aoneroom.com', 'api4sg.aoneroom.com', 'api5.aoneroom.com', 'api4.aoneroom.com', 'api3.aoneroom.com'];
const CERT_SHA256 = '03d4b741632d136bc23e2de4c6adcdb7712f1980b619c183221801730bbd0410';
const PACKAGE = 'com.community.oneroom';
const VERSION_NAME = '4.0.03.1020.03';
const VERSION_CODE = 50020133;
const DEVICE_ID = md5Hex('por-bot-moviebox');
const GAID = md5Hex('por-bot-moviebox-gaid');
const DIRECT_FILE_CARRIER = '21403';
const UNPACED_CDN_HOST = 'sacdn.hakunaymatata.com';
const PREVIEW_PATH = '/other/2026/10/10/80da52722ee7de7a4303290af6783424.mp4';
const PROFILES = ['ADDRESS_WITHHELD', 'NL', 'DE', 'ES'] as const;
const COUNTRY_NETS: Record<string, string> = { NL: '145.112.0', DE: '53.128.0', ES: '83.48.0', BD: '114.130.128', PH: '49.148.0', KH: '36.37.192' };
const STREAM_HOSTS = ['aoneroom.com', 'hakunaymatata.com', 'vegamovies.pet', 'bcdn6.hakunaymatata.com'];
const tokenPattern = /^[a-f0-9]{32}$/;
const segmentPattern = /^[a-zA-Z0-9_.$/%?=&;+-]{1,400}$/;
const detailPattern = /^[a-zA-Z0-9_-]{4,120}$/;

export class MovieBoxError extends Error {}
export class MovieBoxVipRequired extends MovieBoxError {}

function md5Hex(data: string | Buffer) { return createHash('md5').update(data).digest('hex'); }
function text(value: unknown, max = 200) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/gu, ' ').trim().slice(0, max) : '';
}
function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function imageUrl(value: unknown): string | undefined {
  try {
    const url = new URL(String(value));
    if (url.protocol !== 'https:' || url.username || url.password || url.href.length > 1000) return;
    if (!/(?:^|\.)aoneroom\.com$/i.test(url.hostname)) return;
    return url.href;
  } catch { return; }
}
function safeStreamUrl(value: unknown, base?: URL): URL | undefined {
  if (!base) return;
  let url: URL;
  try { url = new URL(String(value ?? ''), base); } catch { return; }
  if (url.username || url.password || url.href.length > 4096) return;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (url.protocol === 'https:' && STREAM_HOSTS.some(h => host === h || host.endsWith('.' + h))) return url;
  if (url.protocol === 'http:' && base.protocol === 'http:' && ['127.0.0.1', '[::1]'].includes(base.hostname) && url.origin === base.origin) return url;
  return;
}
function canonicalPath(path: string) {
  const [head, query] = path.split('?', 2);
  if (query === undefined) return path;
  const pairs = decodeURIComponent(query).split('&').filter(Boolean)
    .sort((a, b) => (a.split('=', 1)[0] ?? '') < (b.split('=', 1)[0] ?? '') ? -1 : 1);
  return head + '?' + pairs.join('&');
}
function mpdDuration(mpd: string): number | undefined {
  const match = /mediaPresentationDuration="PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?"/i.exec(mpd);
  if (!match) return;
  const seconds = Number(match[1] ?? 0) * 3600 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : undefined;
}
function escapeXml(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}
function axmlStrings(data: Buffer): string[] {
  let pos = 8;
  while (pos + 8 <= data.length) {
    const [type, headerSize, size] = [data.readUInt16LE(pos), data.readUInt16LE(pos + 2), data.readUInt32LE(pos + 4)];
    if (type === 0x0001 && size >= 28) {
      const count = data.readUInt32LE(pos + 8);
      const flags = data.readUInt32LE(pos + 16);
      const stringsStart = data.readUInt32LE(pos + 20);
      const offsets = Array.from({ length: Math.min(count, 4096) }, (_, i) => data.readUInt32LE(pos + headerSize + i * 4));
      const base = pos + stringsStart;
      const utf8 = !!(flags & 0x100);
      const out: string[] = [];
      for (const offset of offsets) {
        let p = base + offset;
        if (p >= data.length) break;
        if (utf8) {
          let n = data[p++] ?? 0;
          if (n & 0x80) n = ((n & 0x7f) << 8) | (data[p++] ?? 0);
          let n2 = data[p++] ?? 0;
          if (n2 & 0x80) n2 = ((n2 & 0x7f) << 8) | (data[p++] ?? 0);
          out.push(data.subarray(p, p + n2).toString('utf8'));
        } else {
          let n = data.readUInt16LE(p); p += 2;
          if (n & 0x8000) n = ((n & 0x7fff) << 16) | data.readUInt16LE(p), p += 2;
          out.push(data.subarray(p, p + n * 2).toString('utf16le'));
        }
      }
      return out;
    }
    if (size < 8) break;
    pos += size;
  }
  return [];
}
function manifestFromApk(data: Buffer): Buffer | undefined {
  const sig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  let pos = 0;
  while (pos + 30 <= data.length) {
    const at = data.indexOf(sig, pos);
    if (at < 0 || at + 30 > data.length) return;
    const method = data.readUInt16LE(at + 8), size = data.readUInt32LE(at + 18);
    const nameLen = data.readUInt16LE(at + 26), extraLen = data.readUInt16LE(at + 28);
    const start = at + 30 + nameLen + extraLen;
    if (data.subarray(at + 30, at + 30 + nameLen).toString('utf8') === 'AndroidManifest.xml' && start + size <= data.length) {
      const body = data.subarray(start, start + size);
      try { return method === 8 ? inflateRawSync(body) : method === 0 ? body : undefined; } catch { return; }
    }
    pos = at + 4;
  }
  return;
}
function secretFromApk(data: Buffer): string | undefined {
  const manifest = manifestFromApk(data);
  if (!manifest) return;
  const strings = axmlStrings(manifest);
  let pos = 8;
  while (pos + 8 <= manifest.length) {
    const type = manifest.readUInt16LE(pos), headerSize = manifest.readUInt16LE(pos + 2), size = manifest.readUInt32LE(pos + 4);
    if (type === 0x0102 && size >= headerSize + 20) {
      const attrStart = manifest.readUInt16LE(pos + 24), attrSize = manifest.readUInt16LE(pos + 26), attrCount = manifest.readUInt16LE(pos + 28);
      let p = pos + headerSize + attrStart;
      const attrs: Record<string, string> = {};
      for (let i = 0; i < attrCount && p + attrSize <= pos + size; i++, p += attrSize) {
        const nameIndex = manifest.readUInt32LE(p + 4), rawIndex = manifest.readUInt32LE(p + 8);
        const dataType = manifest[p + 15], dataValue = manifest.readUInt32LE(p + 16);
        const key = strings[nameIndex] ?? '';
        const value = rawIndex !== 0xffffffff ? (strings[rawIndex] ?? '')
          : dataType === 0x03 ? (strings[dataValue] ?? '') : '';
        attrs[key] = value;
      }
      if (attrs.name === 'gateway_secret_online' && attrs.value) return attrs.value;
    }
    if (size < 8) break;
    pos += size;
  }
  return;
}
function loadSecret(env = process.env): Buffer | undefined {
  const configured = env.MOVIEBOX_GATEWAY_SECRET?.trim();
  if (configured) {
    try { return Buffer.from(configured, 'base64'); } catch { return Buffer.from(configured); }
  }
  const here = dirname(fileURLToPath(import.meta.url));
  const roots = [process.cwd(), resolve(here, '../..'), resolve(here, '../../..'), resolve(here, '../../../..')];
  for (const root of new Set(roots)) {
    let names: string[];
    try { names = readdirSync(root); } catch { continue; }
    for (const name of names.sort()) {
      if (!/^MovieBox.*\.apk$/i.test(name)) continue;
      try {
        const secret = secretFromApk(readFileSync(join(root, name)));
        if (secret) return Buffer.from(secret, 'base64');
      } catch {}
    }
  }
  return;
}
function hasMorePages(raw: unknown, page: number): boolean {
  const p = object(raw);
  for (const key of ['hasMore', 'hasNext', 'hasNextPage']) {
    const value = p[key];
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
  }
  for (const key of ['totalPage', 'totalPages']) {
    const total = Number(p[key]);
    if (Number.isFinite(total) && total > 0) return page < total;
  }
  const total = Number(p.total);
  const size = Number(p.perPage ?? p.pageSize ?? 24);
  if (Number.isFinite(total) && total > 0 && Number.isFinite(size) && size > 0) return page * size < total;
  return false;
}
function normalizeCard(raw: unknown): MovieBoxCard | undefined {
  const row = object(raw);
  const id = String(row.subjectId ?? row.id ?? '').trim();
  if (!/^\d{6,24}$/.test(id)) return;
  const detailPath = text(row.detailPath, 120);
  const title = text(row.title, 180);
  if (!title) return;
  const cover = object(row.cover), image = object(row.image);
  const update = object(row.updateInfo);
  return {
    id, detailPath, title, type: Number(row.subjectType) || 0,
    ...(imageUrl(cover.url) ? { cover: imageUrl(cover.url) } : {}),
    ...(imageUrl(image.url) ? { image: imageUrl(image.url) } : {}),
    ...(Number(row.imdbRatingValue) > 0 ? { rating: String(row.imdbRatingValue).slice(0, 8) } : {}),
    ...(text(row.releaseDate, 10) ? { year: text(row.releaseDate, 10).slice(0, 4) } : {}),
    ...(text(row.genre, 120) ? { genre: text(row.genre, 120) } : {}),
    ...(Number.isFinite(Number(row.duration)) && Number(row.duration) > 0 ? { duration: Math.floor(Number(row.duration)) } : {}),
    ...(text(row.corner, 30) ? { corner: text(row.corner, 30) } : {}),
    ...(text(row.description, 600) ? { description: text(row.description, 600) } : {}),
    ...(Number(update.maxSe) > 0 ? { season: Number(update.maxSe) } : {}),
    ...(Number(update.maxEp) > 0 ? { maxEp: Number(update.maxEp) } : {}),
    ...(row.hasResource === true || row.hasResource === 1 || row.hasResource === '1' ? { hasResource: true } : {}),
  };
}
function normalizeList(raw: unknown, limit = 40): MovieBoxCard[] {
  const items = Array.isArray(raw) ? raw : Array.isArray(object(raw).items) ? object(raw).items as unknown[] : [];
  const out: MovieBoxCard[] = [], seen = new Set<string>();
  for (const raw of items) {
    const row = object(raw);
    const item = object(row.subject).subjectId ? { ...object(row.subject), ...row } : raw;
    const card = normalizeCard(item);
    if (!card || seen.has(card.id)) continue;
    seen.add(card.id); out.push(card);
    if (out.length >= limit) break;
  }
  return out;
}

export class MovieBox {
  private readonly secret?: Buffer;
  private readonly fetcher: typeof fetch;
  private readonly now: () => number;
  private readonly webCache = new Map<string, Cache<unknown>>();
  private readonly playCache = new Map<string, Cache<MovieBoxStream>>();
  private readonly sessions = new Map<string, StreamSession>();
  private readonly tokens = new Map<string, { token: string; expires: number }>();
  private readonly mobileTokens = new Map<string, { token: string; expires: number }>();
  private webToken = '';
  private webTokenExpires = 0;
  private preferredProfile = 0;
  private answeringHost = MOBILE_HOSTS[0]!;
  private quota = new Map<number, { start: number; count: number }>();
  readonly transcoder: MovieBoxTranscoder;

  constructor(options: { secret?: Buffer; fetcher?: typeof fetch; now?: () => number; env?: NodeJS.ProcessEnv; transcoder?: MovieBoxTranscoder } = {}) {
    this.secret = options.secret ?? loadSecret(options.env);
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
    this.transcoder = options.transcoder ?? new MovieBoxTranscoder({ stateDir: options.env?.VM_STATE_DIR, ffmpeg: options.env?.VM_FFMPEG });
    this.trace('info', 'init', { configured: !!this.secret });
  }
  get configured() { return !!this.secret; }
  close() { this.webCache.clear(); this.playCache.clear(); this.sessions.clear(); this.tokens.clear(); this.mobileTokens.clear(); }
  private trace(level: 'debug' | 'info' | 'warn' | 'error', event: string, fields: Record<string, string | number | boolean | undefined> = {}, error?: unknown) {
    const detail = Object.entries(fields).filter(([, value]) => value !== undefined)
      .map(([key, value]) => `${key}=${String(value)}`).join(' ');
    log(level, 'moviebox', `${event}${detail ? ' ' + detail : ''}`, undefined, error);
  }

  private permit(user: number) {
    const now = this.now();
    let entry = this.quota.get(user);
    if (!entry || now - entry.start >= 60_000) { entry = { start: now, count: 0 }; this.quota.set(user, entry); }
    if (++entry.count > 90) throw new MovieBoxError('MovieBox is busy. Try again shortly.');
    if (this.quota.size > 2048) for (const [id, row] of this.quota) if (now - row.start >= 60_000) this.quota.delete(id);
    this.sessions.forEach((session, id) => { if (session.expires <= now) this.sessions.delete(id); });
    this.playCache.forEach((entry, id) => { if (entry.expires <= now) this.playCache.delete(id); });
  }
  private webHeaders(auth?: string) {
    const seconds = Math.floor(this.now() / 1000);
    const token = `${seconds},${md5Hex(String(seconds).split('').reverse().join(''))}`;
    return {
      Accept: 'application/json', 'content-type': 'application/json', 'X-Client-Info': '{"timezone":"UTC"}',
      'X-Request-Lang': 'en', ...(auth ? { Authorization: 'Bearer ' + auth } : { 'X-Client-Token': token }),
    };
  }
  private async webJson<T>(path: string, init: { method?: string; body?: unknown; retry?: boolean } = {}): Promise<T> {
    const auth = this.webToken && this.webTokenExpires > this.now() ? this.webToken : undefined;
    const res = await this.fetcher(new URL(path, WEB_API), {
      method: init.method ?? 'GET', redirect: 'error', cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
      headers: this.webHeaders(auth),
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const user = res.headers.get('x-user');
    if (user) try {
      const parsed = object(JSON.parse(user));
      if (typeof parsed.token === 'string') { this.webToken = parsed.token; this.webTokenExpires = this.now() + 5 * 3600_000; }
    } catch {}
    if (!res.ok && !init.retry && (res.status === 401 || res.status === 400)) {
      this.trace('info', 'web token refresh', { status: res.status, path: path.split('?')[0] });
      this.webToken = ''; this.webTokenExpires = 0;
      return this.webJson(path, { ...init, retry: true });
    }
    if (!res.ok) this.trace('warn', 'web http error', { status: res.status, method: init.method ?? 'GET', path: path.split('?')[0], retry: !!init.retry });
    const raw = await res.text().catch(() => '');
    if (raw.length > 2 * 1024 * 1024) throw new MovieBoxError('MovieBox response too large.');
    let data: Record<string, unknown>;
    try { data = object(JSON.parse(raw)); } catch (error) {
      this.trace('error', 'web invalid json', { status: res.status, bytes: raw.length, path: path.split('?')[0] }, error);
      throw new MovieBoxError('MovieBox is unavailable right now.');
    }
    if (data.code !== 0 && data.code !== '0' && data.code !== 'success') {
      const message = text(data.message, 160) || 'MovieBox is unavailable right now.';
      this.trace('warn', 'web api error', { status: res.status, code: String(data.code).slice(0, 40), path: path.split('?')[0], message });
      throw new MovieBoxError(message);
    }
    this.trace('debug', 'web ok', { status: res.status, path: path.split('?')[0], bytes: raw.length });
    return data as T;
  }
  private async cached<T>(key: string, ttl: number, fn: () => Promise<T>): Promise<T> {
    const hit = this.webCache.get(key);
    if (hit && hit.expires > this.now()) return hit.value as T;
    const value = await fn();
    this.webCache.set(key, { value, expires: this.now() + ttl });
    while (this.webCache.size > 256) this.webCache.delete(this.webCache.keys().next().value!);
    return value;
  }
  private gatewayHeaders(method: string, path: string, body?: string, token?: string, profile = 'ADDRESS_WITHHELD', forwardedFor = 'unknown', carrier = '') {
    const secret = this.secret!;
    const ms = this.now();
    const stamp = `${Math.floor(ms / 1000)}${String((ms % 1000) * 1000).padStart(6, '0')}${Math.floor(Math.random() * 1000)}`;
    const buildTag = stamp + '.' + md5Hex(CERT_SHA256 + 'oneroom' + stamp);
    const raw = body === undefined ? '' : Buffer.byteLength(body);
    const canonical = `${method}\napplication/json\napplication/json\n${body === undefined ? '' : raw}\n${ms}\n${body === undefined ? '' : md5Hex(body)}\n${canonicalPath(path)}`;
    const signature = `${ms}|2|` + createHmac('md5', secret).update(canonical).digest('base64');
    const info = {
      package_name: PACKAGE, version_name: VERSION_NAME, version_code: VERSION_CODE, os: 'android', os_version: '14',
      install_ch: 'ps', device_id: DEVICE_ID, install_store: 'ps', gaid: GAID, brand: 'Infinix', model: 'Infinix X6711',
      system_language: 'en', net: 'NETWORK_5G', region: 'US', timezone: 'Asia/Kolkata', sp_code: carrier,
      'X-Child-UID': '', 'X-PM-Active': 'true', 'X-Client-Build': buildTag, 'X-PM-Level': '0', 'X-Play-Mode': '2',
      'X-Idle-Data': '1', 'X-Family-Mode': '0', 'X-Content-Mode': '0',
    };
    const headers: Record<string, string> = {
      Accept: 'application/json', 'Content-Type': 'application/json',
      'x-client-token': `${Math.floor(ms / 1000)},${md5Hex(String(Math.floor(ms / 1000)).split('').reverse().join(''))}`,
      'x-tr-signature': signature, 'x-client-info': JSON.stringify(info),
      'X-Client-Build': buildTag, 'x-forwarded-for': forwardedFor,
    };
    const net = COUNTRY_NETS[profile];
    if (net) headers['CloudFront-Viewer-Address'] = `${net}.${1 + Math.floor(Math.random() * 254)}:443`;
    if (token) headers.Authorization = 'Bearer ' + token;
    return headers;
  }
  private async mobileRequest(host: string, method: string, path: string, body?: string, profile = 'ADDRESS_WITHHELD', forwardedFor = 'unknown', carrier = '', retry = false): Promise<Record<string, unknown>> {
    if (!this.secret) throw new MovieBoxError('MovieBox signing key unavailable.');
    const isLogin = path.includes('visitor-login');
    let entry = isLogin ? undefined : this.mobileTokens.get(host);
    if (!isLogin && (!entry || entry.expires <= this.now())) {
      const login = await this.mobileRequest(host, 'POST', '/wefeed-mobile-bff/user-api/visitor-login', '{}', profile, forwardedFor, '');
      const token = text(object(login.data).token, 500);
      if (!token) throw new MovieBoxError('MovieBox visitor login failed.');
      entry = { token, expires: this.now() + 4 * 3600_000 };
      this.mobileTokens.set(host, entry);
    }
    const res = await this.fetcher(`https://${host}${path}`, {
      method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
      headers: this.gatewayHeaders(method, path, body, entry?.token, profile, forwardedFor, carrier),
      ...(body !== undefined ? { body } : {}),
    });
    if (!res.ok) {
      this.trace('warn', 'mobile http error', { host, status: res.status, method, path: path.split('?')[0], profile, retry });
      throw new MovieBoxError(`MovieBox API returned HTTP ${res.status}.`);
    }
    let data: Record<string, unknown>;
    try { data = object(JSON.parse(await res.text())); } catch (error) {
      this.trace('error', 'mobile invalid json', { host, status: res.status, path: path.split('?')[0], profile }, error);
      throw new MovieBoxError('MovieBox API returned invalid data.');
    }
    if (res.status === 401 || data.code === 401 || data.code === 407) {
      if (retry || path.includes('visitor-login')) {
        this.trace('warn', 'mobile login rejected', { host, code: String(data.code), path: path.split('?')[0], profile });
        throw new MovieBoxError('MovieBox visitor login was rejected.');
      }
      this.trace('info', 'mobile login refresh', { host, code: String(data.code), path: path.split('?')[0] });
      this.mobileTokens.delete(host);
      return this.mobileRequest(host, method, path, body, profile, forwardedFor, carrier, true);
    }
    this.trace('debug', 'mobile ok', { host, status: res.status, path: path.split('?')[0], profile, code: String(data.code) });
    return data;
  }
  private async mobileGet(path: string, playInfo = false): Promise<Record<string, unknown>> {
    const host = this.answeringHost;
    const carrier = path.includes('resource-position') ? DIRECT_FILE_CARRIER : '';
    const order = [PROFILES[this.preferredProfile] ?? PROFILES[0]!, ...PROFILES.filter((_, i) => i !== this.preferredProfile)];
    let first: Record<string, unknown> | undefined, last: Record<string, unknown> = {};
    this.trace('debug', 'mobile profile loop', { path: path.split('?')[0], host, profiles: order.join(','), playInfo });
    for (let i = 0; i < order.length; i++) {
      const profile = order[i]!;
      try {
        let data = await this.mobileRequest(host, 'GET', path, undefined, profile, 'unknown', carrier);
        last = data; if (!first) first = data;
        const body = object(data.data);
        const signed = playInfo ? this.signedResources(body.streams).length : 0;
        if (playInfo && signed) {
          this.preferredProfile = PROFILES.indexOf(profile as typeof PROFILES[number]);
          this.trace('info', 'mobile signed streams found', { path: path.split('?')[0], profile, count: signed });
          return data;
        }
        if (i === 0 && playInfo && Number(body.cdnThrottleLevel) > 0) {
          this.trace('info', 'mobile cdn throttle retry', { path: path.split('?')[0], profile, level: Number(body.cdnThrottleLevel) });
          const bd = `${COUNTRY_NETS.BD}.${1 + Math.floor(Math.random() * 254)}`;
          const retry = await this.mobileRequest(host, 'GET', path, undefined, profile, bd, carrier);
          if (Number(object(retry.data).cdnThrottleLevel) === 0) { data = retry; last = retry; }
        }
        const good = Number(object(data.data).cdnThrottleLevel) === 0
          && (path.includes('resource-position') ? Array.isArray(object(data.data).list) && (object(data.data).list as unknown[]).length > 0 : true);
        if (good) {
          this.preferredProfile = PROFILES.indexOf(profile as typeof PROFILES[number]);
          this.trace('debug', 'mobile profile ok', { path: path.split('?')[0], profile });
          return data;
        }
        this.trace('debug', 'mobile profile skipped', { path: path.split('?')[0], profile, throttle: Number(object(data.data).cdnThrottleLevel), good });
      } catch (error) {
        this.trace('warn', 'mobile profile error', { path: path.split('?')[0], profile, attempt: i + 1, total: order.length }, error);
        if (!first) first = {}; last = {}; if (i === order.length - 1 && !first) throw error;
      }
    }
    return first ?? last ?? {};
  }
  private signedResources(raw: unknown): { url: string; cookie?: string; unpaced?: boolean }[] {
    const out: { url: string; cookie?: string; unpaced?: boolean }[] = [];
    for (const item of Array.isArray(raw) ? raw : []) {
      const row = object(item), cookie = text(row.signCookie ?? row.sign_cookie, 1000);
      if (!cookie) continue;
      let manifest: string | undefined;
      if (cookie.includes('CloudFront-Policy=')) {
        const part = cookie.split('CloudFront-Policy=', 2)[1]?.split(';', 1)[0]?.replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/');
        try {
          const policy = object(JSON.parse(Buffer.from(part ?? '', 'base64').toString('utf8')));
          const statement = Array.isArray(policy.Statement) ? object(policy.Statement[0]) : {};
          const resource = text(statement.Resource, 1000);
          if (resource.startsWith('https://') && resource.endsWith('/*')) manifest = resource.slice(0, -2) + '/index.mpd';
        } catch {}
      } else if (cookie.includes('Edge-Cache-Cookie=')) {
        const part = cookie.split('Edge-Cache-Cookie=', 2)[1]?.split(';', 1)[0];
        const prefix = part?.split('urlprefix=', 2)[1]?.split(':', 1)[0];
        try { manifest = Buffer.from(prefix ?? '', 'base64').toString('utf8').replace(/\/+$/, '') + '/index.mpd'; } catch {}
      }
      if (manifest && safeStreamUrl(manifest, new URL(WEB_API))) {
        out.push({ url: manifest, cookie, ...(manifest.includes(UNPACED_CDN_HOST) ? { unpaced: true } : {}) });
      }
    }
    return out;
  }

  async home(user: number): Promise<MovieBoxHome> {
    this.permit(user);
    return this.cached('home', 5 * 60_000, async () => {
      const data = object((await this.webJson<{ data?: unknown }>('/wefeed-h5api-bff/home?host=moviebox.ph')).data);
      const banners: MovieBoxCard[] = [], rows: MovieBoxRow[] = [];
      for (const raw of Array.isArray(data.operatingList) ? data.operatingList : []) {
        const op = object(raw), items = normalizeList(op.subjects ?? object(op.banner).items, 24);
        if (op.type === 'BANNER') {
          const bannerItems = Array.isArray(object(op.banner).items) ? object(op.banner).items as unknown[] : [];
          banners.push(...normalizeList(bannerItems, 12));
        } else if (items.length) rows.push({ title: text(op.title, 80) || 'Curated', items, kind: text(op.type, 30) });
      }
      const platforms = Array.isArray(data.platformList) ? data.platformList.map(p => text(object(p).name, 40)).filter(Boolean) : [];
      const seen = new Set<string>();
      const uniqueBanners = banners.filter(c => !seen.has(c.id) && seen.add(c.id)).slice(0, 8);
      const uniqueRows = rows.map(row => ({ ...row, items: row.items.filter(c => !seen.has(c.id) && seen.add(c.id)) }))
        .filter(row => row.items.length).slice(0, 24);
      return { banners: uniqueBanners, rows: uniqueRows, platforms: platforms.slice(0, 12) };
    });
  }
  async tabs(user: number): Promise<{ name: string; code: string; url?: string }[]> {
    this.permit(user);
    return this.cached('tabs', 60 * 60_000, async () => {
      const data = object((await this.webJson<{ data?: unknown }>('/wefeed-h5api-bff/tab/get-bottom-tab-list')).data);
      return (Array.isArray(data.bottomTabs) ? data.bottomTabs : []).map(t => {
        const row = object(t);
        return { name: text(row.name, 40), code: text(row.btTabCode, 40), ...(text(row.url, 500) ? { url: text(row.url, 500) } : {}) };
      }).filter(t => t.name);
    });
  }
  async search(user: number, keyword: unknown, subjectType: unknown = 0, page: unknown = 1): Promise<{ items: MovieBoxCard[]; hasMore: boolean; counts: { name: string; subjectType: number }[] }> {
    this.permit(user);
    const query = text(keyword, 100);
    if (!query) throw new MovieBoxError('Enter a search term.');
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const type = Math.max(0, Math.min(20, Math.floor(Number(subjectType) || 0)));
    const data = object((await this.webJson<{ data?: unknown }>('/wefeed-h5api-bff/subject/search', {
      method: 'POST', body: { keyword: query, page: p, perPage: 24, subjectType: type },
    })).data);
    const counts = Array.isArray(data.counts) ? data.counts.map(c => ({ name: text(object(c).name, 30), subjectType: Number(object(c).subjectType) || 0 })).filter(c => c.name) : [];
    return { items: normalizeList(data.items, 24), hasMore: hasMorePages(data.pager, p), counts };
  }
  async browse(user: number, channel: unknown, page: unknown = 1, extra: Record<string, unknown> = {}): Promise<{ items: MovieBoxCard[]; hasMore: boolean }> {
    this.permit(user);
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const ch = Math.max(1, Math.min(9999, Math.floor(Number(channel) || 1)));
    const data = object((await this.webJson<{ data?: unknown }>('/wefeed-h5api-bff/subject/filter', {
      method: 'POST', body: { page: p, perPage: 24, channelId: ch, ...extra },
    })).data);
    return { items: normalizeList(data.items, 24), hasMore: hasMorePages(data.pager, p) };
  }
  async trending(user: number, tabId: unknown = 0, page: unknown = 1): Promise<{ items: MovieBoxCard[]; hasMore: boolean }> {
    this.permit(user);
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const tab = Math.max(0, Math.min(9999, Math.floor(Number(tabId) || 0)));
    const path = `/wefeed-h5api-bff/subject/trending?${tab ? `tabId=${tab}&` : ''}page=${p}&perPage=24`;
    const data = object((await this.webJson<{ data?: unknown }>(path)).data);
    const list = Array.isArray(data.subjectList) ? data.subjectList : data.items;
    const pager = object(data.pager);
    return { items: normalizeList(list, 24), hasMore: hasMorePages(pager, p) };
  }
  async detail(user: number, detailPath: unknown): Promise<MovieBoxDetail> {
    this.permit(user);
    const path = text(detailPath, 120);
    if (!detailPattern.test(path)) throw new MovieBoxError('Invalid MovieBox title.');
    return this.cached('detail:' + path, 15 * 60_000, async () => {
      const data = object((await this.webJson<{ data?: unknown }>(`/wefeed-h5api-bff/detail?detailPath=${encodeURIComponent(path)}`)).data);
      const card = normalizeCard(data.subject) ?? normalizeCard(object(data.metadata));
      if (!card) throw new MovieBoxError('MovieBox title not found.');
      const resource = object(data.resource);
      const seasonRows = (Array.isArray(resource.seasons) ? resource.seasons : []).map(object);
      const seasons = seasonRows.map(s => ({
        se: Number(s.se ?? s.season) || 0,
        maxEp: Math.max(0, Number(s.maxEp ?? s.maxEpisode ?? s.episodeCount) || 0),
      }));
      const resolutions = [...new Set(seasonRows.flatMap(s =>
        (Array.isArray(s.resolutions) ? s.resolutions : []).map(r => Number(object(r).resolution) || 0).filter(Boolean)))].sort((a, b) => a - b);
      const stars = Array.isArray(data.stars) ? data.stars.map(s => text(object(s).name, 60)).filter(Boolean).slice(0, 12) : [];
      const trailer = imageUrl(object(object(object(data.subject).trailer).videoAddress).url);
      let recs = normalizeList(data.postList ? object(data.postList).items : undefined, 12);
      if (!recs.length) recs = await this.recommendations(user, card.id, 1).catch(() => []);
      return {
        card, description: text(object(data.subject).description, 1200) || text(object(data.metadata).description, 1200),
        seasons, resolutions, ...(text(resource.source, 80) ? { source: text(resource.source, 80) } : {}),
        ...(trailer ? { trailer } : {}), stars, recs,
      };
    });
  }
  async recommendations(user: number, subjectId: unknown, page: unknown = 1): Promise<MovieBoxCard[]> {
    this.permit(user);
    const id = String(subjectId ?? '').trim();
    if (!/^\d{6,24}$/.test(id)) throw new MovieBoxError('Invalid MovieBox title.');
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const data = object((await this.webJson<{ data?: unknown }>(`/wefeed-h5api-bff/subject/detail-rec?subjectId=${id}&page=${p}&perPage=18`)).data);
    return normalizeList(data.items, 18);
  }

  private async resolveMobile(subjectId: string, subjectType: number, se: number, ep: number): Promise<MovieBoxStream> {
    const key = `${subjectId}:${se}:${ep}`;
    const hit = this.playCache.get(key);
    if (hit && hit.expires > this.now()) {
      this.trace('debug', 'play cache hit', { subjectId, se, ep, format: hit.value.format, duration: hit.value.duration });
      return hit.value;
    }
    this.trace('info', 'resolve start', { subjectId, subjectType, se, ep });
    const candidates: MovieBoxStream[] = [];
    const listing = async (resolution: number) => this.mobileGet(
      `/wefeed-mobile-bff/subject-api/resource/v2?subjectId=${subjectId}&page=1&perPage=8&all=0`
      + `&startPosition=1&endPosition=1&pagerMode=2&resolution=${resolution}&se=${se}&epFrom=${ep}&epTo=${ep}`);
    try {
      const first = await listing(0);
      const body = object(first.data);
      let rows = (Array.isArray(body.list) ? body.list : []).map(object)
        .filter(r => Number(r.se ?? r.episode ?? 0) === se && Number(r.ep ?? r.episode ?? 0) === ep);
      const resolutions = (Array.isArray(body.collectionResolutions) ? body.collectionResolutions : [])
        .map(r => Number(object(r).resolution) || 0).filter(Boolean);
      this.trace('debug', 'resource listing', { subjectId, se, ep, rows: rows.length, resolutions: resolutions.join(',') });
      for (const resolution of resolutions.slice(0, 4)) {
        if (rows.some(r => Number(r.resolution) === resolution)) continue;
        try {
          const extra = object((await listing(resolution)).data);
          rows = [...rows, ...(Array.isArray(extra.list) ? extra.list : []).map(object)];
        } catch (error) { this.trace('warn', 'resolution listing failed', { subjectId, se, ep, resolution }, error); }
      }
      const seen = new Set<string>();
      for (const row of rows) {
        for (const raw of [row.resourceLink, row.sourceUrl]) {
          const url = safeStreamUrl(raw, new URL(WEB_API));
          if (!url || url.href.includes(PREVIEW_PATH) || seen.has(url.href)) continue;
          seen.add(url.href);
          candidates.push({ url: url.href, format: 'MP4', title: '', subjectId, se, ep,
            ...(Number(row.resolution) > 0 ? { resolution: Number(row.resolution) } : {}),
            ...(Number(row.duration) > 0 ? { duration: Math.floor(Number(row.duration)) } : {}) });
        }
        const rid = String(row.resourceId ?? '');
        if (!rid || rid === '0' || seen.has('rid:' + rid)) continue;
        seen.add('rid:' + rid);
        const q = new URLSearchParams({ subjectId, resourceId: rid, failUrl: text(row.resourceLink, 400) || PREVIEW_PATH, failCode: '404', resourceNum: '0' });
        for (const endpoint of ['/wefeed-mobile-bff/subject-api/resource-position/v2', '/wefeed-mobile-bff/subject-api/resource-position']) {
          try {
            const pos = object((await this.mobileGet(endpoint + '?' + q)).data);
            const list = Array.isArray(pos.list) ? pos.list : [];
            this.trace('debug', 'resource position', { subjectId, se, ep, endpoint: endpoint.split('/').pop(), count: list.length });
            for (const item of list) {
              const url = safeStreamUrl(object(item).resourceLink, new URL(WEB_API));
              if (url && !url.href.includes(PREVIEW_PATH) && !seen.has(url.href)) {
                seen.add(url.href);
                candidates.push({ url: url.href, format: 'MP4', title: '', subjectId, se, ep,
                  ...(Number(row.resolution) > 0 ? { resolution: Number(row.resolution) } : {}),
                  ...(Number(item.size) > 0 && Number(row.duration) > 0 ? { duration: Math.floor(Number(row.duration)) } : {}) });
              }
            }
            if (list.length) break;
          } catch (error) { this.trace('warn', 'resource position failed', { subjectId, se, ep, endpoint: endpoint.split('/').pop() }, error); }
        }
      }
    } catch (error) { this.trace('warn', 'resource listing failed', { subjectId, se, ep }, error); }
    const mp4s = candidates.filter(c => {
      const path = c.url.split('?')[0]!.toLowerCase();
      if (!path.endsWith('.mp4') || path.includes('/vone/')) return false;
      if (c.duration !== undefined && c.duration <= 30) return false;
      return true;
    }).sort((a, b) => (b.duration ?? 0) - (a.duration ?? 0) || (b.resolution ?? 0) - (a.resolution ?? 0));
    this.trace('debug', 'mp4 candidates', { subjectId, se, ep, raw: candidates.length, playable: mp4s.length });
    if (mp4s.length) {
      const result: MovieBoxStream = { ...mp4s[0]!, format: 'MP4', title: '' };
      this.playCache.set(key, { value: result, expires: this.now() + 10 * 60_000 });
      this.trace('info', 'resolve selected mp4', { subjectId, se, ep, duration: result.duration, resolution: result.resolution });
      return result;
    }
    try {
      const path = `/wefeed-mobile-bff/subject-api/play-info/v2?subjectId=${subjectId}&se=${subjectType === 1 ? 0 : se}&ep=${subjectType === 1 ? 0 : ep}&isVip=true`;
      const play = object((await this.mobileGet(path, true)).data);
      const signed = this.signedResources(play.streams);
      this.trace('debug', 'play-info streams', { subjectId, se, ep, signed: signed.length });
      if (signed.length) {
        const chosen = signed.find(s => !s.unpaced) ?? signed[0]!;
        const result: MovieBoxStream = { url: chosen.url, cookie: chosen.cookie, format: 'DASH', title: '', subjectId, se, ep };
        try {
          const upstream = await this.fetchUpstream(result.url, result.cookie);
          if (upstream.ok) {
            const duration = mpdDuration(await upstream.text());
            if (duration) result.duration = duration;
          } else this.trace('warn', 'mpd duration fetch failed', { subjectId, se, ep, status: upstream.status });
        } catch (error) { this.trace('warn', 'mpd duration fetch error', { subjectId, se, ep }, error); }
        this.playCache.set(key, { value: result, expires: this.now() + 10 * 60_000 });
        this.trace('info', 'resolve selected dash', { subjectId, se, ep, duration: result.duration, unpaced: !!chosen.unpaced, signed: signed.length });
        return result;
      }
    } catch (error) { this.trace('warn', 'play-info failed', { subjectId, se, ep }, error); }
    this.trace('warn', 'resolve vip locked', { subjectId, subjectType, se, ep, candidates: candidates.length, mp4s: mp4s.length });
    throw new MovieBoxVipRequired('This MovieBox title is VIP-locked or has no free full stream right now.');
  }
  async resolve(user: number, input: { detailPath?: unknown; subjectId?: unknown; subjectType?: unknown; se?: unknown; ep?: unknown }): Promise<MovieBoxDetail & { stream: MovieBoxStream }> {
    this.permit(user);
    this.trace('debug', 'resolve requested', { subjectId: input.subjectId ? String(input.subjectId).slice(0, 24) : undefined, detailPath: input.detailPath ? String(input.detailPath).slice(0, 80) : undefined, se: input.se === undefined ? undefined : String(input.se).slice(0, 8), ep: input.ep === undefined ? undefined : String(input.ep).slice(0, 8) });
    const detail = input.detailPath ? await this.detail(user, input.detailPath)
      : await this.detailBySubject(user, input.subjectId);
    const se = Math.max(0, Math.min(99, Math.floor(Number(input.se) || 1)));
    const ep = Math.max(0, Math.min(999, Math.floor(Number(input.ep) || 1)));
    const stream = await this.resolveMobile(detail.card.id, detail.card.type, detail.card.type === 1 ? 0 : se, detail.card.type === 1 ? 0 : ep);
    this.trace('info', 'resolve complete', { subjectId: detail.card.id, se, ep, format: stream.format, duration: stream.duration });
    return { ...detail, stream: { ...stream, title: detail.card.title, ...(detail.card.cover ? { thumbnail: detail.card.cover } : {}) } };
  }
  private async detailBySubject(user: number, subjectId: unknown): Promise<MovieBoxDetail> {
    const id = String(subjectId ?? '').trim();
    if (!/^\d{6,24}$/.test(id)) throw new MovieBoxError('Invalid MovieBox title.');
    const data = object((await this.webJson<{ data?: unknown }>(`/wefeed-h5api-bff/detail?subjectId=${id}`)).data);
    const detailPath = text(object(data.subject).detailPath, 120);
    if (!detailPattern.test(detailPath)) throw new MovieBoxError('MovieBox title not found.');
    return this.detail(user, detailPath);
  }
  issue(user: number, stream: MovieBoxStream, isPublic = false) {
    const token = randomBytes(16).toString('hex');
    this.sessions.set(token, { stream, user, public: isPublic, expires: this.now() + 60 * 60_000 });
    this.trace('info', 'session issued', { format: stream.format, duration: stream.duration, public: isPublic });
    return token;
  }
  private session(user: number, token: unknown, allowPublic = false): StreamSession | undefined {
    if (typeof token !== 'string' || !tokenPattern.test(token)) {
      this.trace('warn', 'session rejected', { reason: 'invalid-token', allowPublic });
      return;
    }
    const entry = this.sessions.get(token);
    if (!entry) { this.trace('warn', 'session rejected', { reason: 'missing', allowPublic }); return; }
    if (entry.user !== user && !(allowPublic && entry.public)) {
      this.trace('warn', 'session rejected', { reason: 'owner-or-public', allowPublic, entryPublic: entry.public });
      return;
    }
    if (entry.expires <= this.now()) {
      this.trace('warn', 'session rejected', { reason: 'expired', allowPublic });
      this.sessions.delete(token); return;
    }
    entry.expires = this.now() + 60 * 60_000;
    this.trace('debug', 'session ok', { format: entry.stream.format, allowPublic, public: entry.public });
    return entry;
  }
  private async prepareDash(stream: MovieBoxStream) {
    if (stream.format !== 'DASH' || !stream.cookie) return;
    try {
      const upstream = await this.fetchUpstream(stream.url, stream.cookie, undefined, 'GET');
      const mpd = await upstream.text();
      const state = this.transcoder.ensure(stream.url, mpd, stream.cookie, stream.duration);
      this.trace('info', 'transcode prepare', { key: state.key, state: state.state, qualities: state.qualities.length, duration: state.duration });
    } catch (error) {
      this.trace('warn', 'transcode prepare failed', { url: stream.url.split('?')[0] }, error);
    }
  }
  status(user: number, rawToken: unknown, allowPublic = false) {
    let token = rawToken;
    if (typeof token === 'string' && token.includes('?')) {
      try { token = new URL(token, 'http://localhost').searchParams.get('t') || token; } catch {}
    }
    const session = this.session(user, token, allowPublic);
    if (!session || session.stream.format !== 'DASH') return;
    return this.transcoder.status(this.transcoder.key(session.stream.url));
  }
  async play(user: number, input: { detailPath?: unknown; subjectId?: unknown; subjectType?: unknown; se?: unknown; ep?: unknown }) {
    const resolved = await this.resolve(user, input);
    const token = this.issue(user, resolved.stream);
    await this.prepareDash(resolved.stream);
    const state = resolved.stream.format === 'DASH' ? this.transcoder.status(this.transcoder.key(resolved.stream.url)) : undefined;
    this.trace('info', 'play ready', { format: resolved.stream.format, duration: resolved.stream.duration,
      transcode: state?.state ?? 'none', qualities: state?.qualities.length ?? 0 });
    return {
      card: resolved.card, description: resolved.description, seasons: resolved.seasons, resolutions: resolved.resolutions,
      format: resolved.stream.format, duration: resolved.stream.duration ?? state?.duration,
      resolution: resolved.stream.resolution,
      stream: resolved.stream.format === 'DASH'
        ? `/api/moviebox/manifest?t=${token}`
        : `/api/moviebox/stream?t=${token}`,
      dash: resolved.stream.format === 'DASH',
      transcoding: !!state && state.state !== 'ready',
      transcodeKey: state?.key,
      qualities: state?.qualities ?? [],
    };
  }
  private async fetchUpstream(url: string, cookie?: string, range?: string, method: 'GET' | 'HEAD' = 'GET'): Promise<Response> {
    let target = new URL(url), currentMethod = method;
    let upstream: Response | undefined;
    for (let hop = 0; hop <= 3; hop++) {
      upstream = await this.fetcher(target, {
        method: currentMethod, redirect: 'manual', cache: 'no-store',
        signal: AbortSignal.timeout(180_000),
        headers: { ...(cookie ? { Cookie: cookie } : {}), ...(range ? { Range: range } : {}) },
      });
      this.trace('debug', 'upstream response', { status: upstream.status, hop, method: currentMethod, host: target.hostname });
      if (upstream.status < 300 || upstream.status >= 400 || hop === 3) break;
      const location = upstream.headers.get('location'), status = upstream.status;
      await upstream.body?.cancel().catch(() => {});
      const next = safeStreamUrl(location, target);
      if (!next) { this.trace('warn', 'upstream redirect blocked', { status, host: target.hostname }); break; }
      if (status === 303) currentMethod = 'GET';
      target = next;
    }
    if (!upstream) throw new MovieBoxError('Stream unavailable.');
    return upstream;
  }
  private async pipe(req: IncomingMessage, res: ServerResponse, upstream: Response) {
    const type = upstream.headers.get('content-type') ?? 'video/mp4';
    const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
    for (const key of ['content-length', 'content-range']) {
      const value = upstream.headers.get(key);
      if (value) headers[key] = value;
    }
    res.writeHead(upstream.status, headers);
    if (req.method === 'HEAD' || !upstream.body) { await upstream.body?.cancel().catch(() => {}); res.end(); return; }
    const reader = upstream.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(value)) await new Promise<void>(done => {
          const finish = () => { res.off('drain', finish); res.off('close', finish); done(); };
          res.once('drain', finish); res.once('close', finish);
        });
      }
    } catch {} finally { reader.releaseLock(); }
    if (!res.destroyed) res.end();
  }
  async stream(req: IncomingMessage, res: ServerResponse, user: number, rawToken: unknown, allowPublic = false) {
    const session = this.session(user, rawToken, allowPublic);
    if (!session || session.stream.format === 'DASH') {
      this.trace('warn', 'mp4 stream denied', { reason: session ? 'dash-format' : 'no-session', allowPublic });
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    const range = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined;
    try {
      const upstream = await this.fetchUpstream(session.stream.url, session.stream.cookie, range, req.method === 'HEAD' ? 'HEAD' : 'GET');
      this.trace('info', 'mp4 stream', { status: upstream.status, range: !!range, type: upstream.headers.get('content-type') ?? 'video/mp4' });
      await this.pipe(req, res, upstream);
    } catch (error) {
      this.trace('error', 'mp4 stream failed', { allowPublic, range: !!range }, error);
      if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); } else res.destroy();
    }
  }
  private serveLocal(req: IncomingMessage, res: ServerResponse, data: Buffer, type: string) {
    const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
    const range = typeof req.headers.range === 'string' && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (range) {
      const start = range[1] ? Number(range[1]) : 0;
      const end = range[2] ? Math.min(Number(range[2]), data.length - 1) : data.length - 1;
      if (start > end || start >= data.length) { res.writeHead(416, { 'Content-Range': `bytes */${data.length}` }); res.end(); return; }
      const body = data.subarray(start, end + 1);
      headers['Content-Range'] = `bytes ${start}-${end}/${data.length}`;
      headers['Content-Length'] = String(body.length);
      res.writeHead(206, headers);
      if (req.method !== 'HEAD') res.end(body); else res.end();
      return;
    }
    headers['Content-Length'] = String(data.length);
    res.writeHead(200, headers);
    if (req.method !== 'HEAD') res.end(data); else res.end();
  }
  private segmentPrefix(token: unknown, allowPublic: boolean) {
    return `/api/moviebox/${allowPublic ? 'p' : 's'}/${encodeURIComponent(String(token))}/`;
  }
  async manifest(req: IncomingMessage, res: ServerResponse, user: number, rawToken: unknown, allowPublic = false) {
    const session = this.session(user, rawToken, allowPublic);
    if (!session || session.stream.format !== 'DASH' || !session.stream.cookie) {
      this.trace('warn', 'manifest denied', { reason: !session ? 'no-session' : session.stream.format !== 'DASH' ? 'not-dash' : 'no-cookie', allowPublic });
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    const state = this.transcoder.status(this.transcoder.key(session.stream.url));
    const prefix = this.segmentPrefix(rawToken, allowPublic);
    if (state?.state === 'ready') {
      const local = this.transcoder.localManifest(state.key);
      if (local) {
        const { out, templates } = injectManifestPrefix(local, prefix);
        this.trace('info', 'manifest served local', { key: state.key, bytes: local.length, outBytes: out.length,
          duration: state.duration, templates, qualities: state.qualities.length, prefix: allowPublic ? 'public' : 'private' });
        res.writeHead(200, { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'private, no-store' });
        res.end(out);
        return;
      }
    }
    if (state && (state.state === 'queued' || state.state === 'downloading' || state.state === 'encoding' || (state.state === 'ready' && state.partial && !this.transcoder.localManifest(state.key)))) {
      this.trace('info', 'manifest preparing', { key: state.key, state: state.state, progress: state.progress, total: state.total });
      res.writeHead(503, { 'Retry-After': '2', 'Cache-Control': 'no-store', 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ preparing: true, state: state.state, progress: state.progress, total: state.total, duration: state.duration }));
      return;
    }
    try {
      const upstream = await this.fetchUpstream(session.stream.url, session.stream.cookie, undefined, 'GET');
      const mpd = await upstream.text();
      const mpdBase = new URL(session.stream.url);
      const baseDir = mpdBase.href.slice(0, mpdBase.href.lastIndexOf('/') + 1);
      let baseUrls = 0, templates = 0;
      const out = mpd
        .replace(/<BaseURL>([^<]+)<\/BaseURL>/gi, (all, raw: string) => {
          let resolved: URL | undefined;
          try { resolved = safeStreamUrl(raw.trim(), mpdBase); } catch {}
          if (!resolved) return all;
          const relative = resolved.href.startsWith(baseDir) ? resolved.href.slice(baseDir.length) : '';
          baseUrls++;
          return `<BaseURL>${prefix}${escapeXml(relative)}</BaseURL>`;
        })
        .replace(/(initialization|media)="([^"]+)"/g, (_all, attr: string, file: string) => {
          const [path, query] = file.replace(/&amp;/g, '&').split('?', 2);
          const clean = (path ?? '').split('/').pop() ?? '';
          templates++;
          return `${attr}="${prefix}${escapeXml(clean)}${query ? '?' + escapeXml(query) : ''}"`;
        });
      this.trace('info', 'manifest served', { status: upstream.status, bytes: mpd.length, outBytes: out.length,
        duration: mpdDuration(mpd), baseUrls, templates, prefix: allowPublic ? 'public' : 'private' });
      res.writeHead(200, { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'private, no-store' });
      res.end(out);
    } catch (error) {
      this.trace('error', 'manifest failed', { allowPublic }, error);
      if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); }
    }
  }
  async segment(req: IncomingMessage, res: ServerResponse, user: number, rawToken: unknown, file: unknown, allowPublic = false) {
    const session = this.session(user, rawToken, allowPublic);
    const reason = !session ? 'no-session' : session.stream.format !== 'DASH' ? 'not-dash' : !session.stream.cookie ? 'no-cookie'
      : typeof file !== 'string' ? 'bad-file-type' : file.length > 400 || !segmentPattern.test(file) ? 'bad-file-pattern'
      : /(^|\/)\.\.(\/|$)/.test(file) ? 'traversal' : undefined;
    if (reason) {
      this.trace('warn', 'segment denied', { reason, allowPublic, file: typeof file === 'string' ? file.slice(0, 120) : undefined });
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    let target: URL | undefined;
    try { target = safeStreamUrl(new URL((file as string).replace(/^\/+/, ''), session!.stream.url), new URL(WEB_API)); } catch {}
    if (!target) {
      this.trace('warn', 'segment host denied', { allowPublic, file: (file as string).slice(0, 120) });
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    const range = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined;
    const state = this.transcoder.status(this.transcoder.key(session!.stream.url));
    if (state?.state === 'ready') {
      const local = state.partial
        ? await this.transcoder.waitForSegment(state.key, file as string)
        : this.transcoder.localSegment(state.key, file as string);
      if (local) {
        this.serveLocal(req, res, local, (file as string).endsWith('.m4s') ? 'video/iso.segment' : 'application/octet-stream');
        this.trace('debug', 'segment served local', { key: state.key, file: (file as string).slice(0, 120), bytes: local.length, range: range ?? '' });
        return;
      }
      this.trace('warn', 'segment not ready', { key: state.key, file: (file as string).slice(0, 120), partial: !!state.partial });
      res.writeHead(503, { 'Retry-After': '2', 'Cache-Control': 'no-store' });
      res.end(); return;
    }
    try {
      const upstream = await this.fetchUpstream(target.href, session!.stream.cookie, range, req.method === 'HEAD' ? 'HEAD' : 'GET');
      this.trace('debug', 'segment served', { status: upstream.status, file: (file as string).slice(0, 120), range: range ?? '',
        bytes: upstream.headers.get('content-length') ?? '', host: target.hostname, allowPublic });
      await this.pipe(req, res, upstream);
    } catch (error) {
      this.trace('error', 'segment failed', { allowPublic, file: (file as string).slice(0, 120), range: range ?? '' }, error);
      if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); } else res.destroy();
    }
  }
  async cover(res: ServerResponse, rawUrl: unknown) {
    const url = imageUrl(rawUrl);
    if (!url) { res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return; }
    try {
      const upstream = await this.fetcher(url, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const type = upstream.headers.get('content-type') ?? '';
      if (!upstream.ok || !upstream.body || !/^image\/(?:jpeg|png|webp|gif)$/.test(type) || Number(upstream.headers.get('content-length') ?? 0) > 1024 * 1024) {
        this.trace('warn', 'cover rejected', { status: upstream.status, type: type.slice(0, 60), bytes: upstream.headers.get('content-length') ?? '' });
        await upstream.body?.cancel().catch(() => {});
        res.writeHead(404); res.end(); return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'public, max-age=86400' });
      const reader = upstream.body.getReader();
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > 1024 * 1024) { res.destroy(); return; }
          res.write(value);
        }
      } finally { reader.releaseLock(); }
      res.end();
    } catch (error) { this.trace('warn', 'cover failed', {}, error); if (!res.headersSent) { res.writeHead(404); res.end(); } }
  }
  async roomItem(user: number, input: { detailPath?: string; subjectId?: string; se?: number; ep?: number }) {
    const resolved = await this.resolve(user, input);
    const token = this.issue(user, resolved.stream, true);
    await this.prepareDash(resolved.stream);
    const state = resolved.stream.format === 'DASH' ? this.transcoder.status(this.transcoder.key(resolved.stream.url)) : undefined;
    const seconds = resolved.stream.duration ?? state?.duration ?? resolved.card.duration ?? 600;
    this.trace('info', 'room item ready', { subjectId: resolved.card.id, format: resolved.stream.format,
      seconds, transcode: state?.state ?? 'none' });
    return {
      title: resolved.card.title, seconds,
      mode: 'video' as const, section: 'moviebox' as const, thumbnail: resolved.card.cover,
      moviebox: {
        detailPath: resolved.card.detailPath, subjectId: resolved.card.id,
        se: Number(input.se) || 0, ep: Math.max(1, Number(input.ep) || 1),
        streamToken: token, format: resolved.stream.format,
        ...(state ? { transcodeKey: state.key } : {}),
      },
    };
  }
}

export const moviebox = new MovieBox();
export const movieboxAvailable = () => moviebox.configured;
export const movieboxCover = (res: ServerResponse, url: unknown) => moviebox.cover(res, url);
