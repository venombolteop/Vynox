import { createHash, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { LabError } from './jobs.js';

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
const segmentPattern = /^[a-zA-Z0-9_.$-]{1,120}$/;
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
    ...(row.hasResource === true ? { hasResource: true } : {}),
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

  constructor(options: { secret?: Buffer; fetcher?: typeof fetch; now?: () => number; env?: NodeJS.ProcessEnv } = {}) {
    this.secret = options.secret ?? loadSecret(options.env);
    this.fetcher = options.fetcher ?? fetch;
    this.now = options.now ?? Date.now;
  }
  get configured() { return !!this.secret; }
  close() { this.webCache.clear(); this.playCache.clear(); this.sessions.clear(); this.tokens.clear(); this.mobileTokens.clear(); }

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
      this.webToken = ''; this.webTokenExpires = 0;
      return this.webJson(path, { ...init, retry: true });
    }
    const raw = await res.text().catch(() => '');
    if (raw.length > 2 * 1024 * 1024) throw new MovieBoxError('MovieBox response too large.');
    let data: Record<string, unknown>;
    try { data = object(JSON.parse(raw)); } catch { throw new MovieBoxError('MovieBox is unavailable right now.'); }
    if (data.code !== 0 && data.code !== '0' && data.code !== 'success') {
      throw new MovieBoxError(text(data.message, 160) || 'MovieBox is unavailable right now.');
    }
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
    if (!res.ok) throw new MovieBoxError(`MovieBox API returned HTTP ${res.status}.`);
    let data: Record<string, unknown>;
    try { data = object(JSON.parse(await res.text())); } catch { throw new MovieBoxError('MovieBox API returned invalid data.'); }
    if (res.status === 401 || data.code === 401 || data.code === 407) {
      if (retry || path.includes('visitor-login')) throw new MovieBoxError('MovieBox visitor login was rejected.');
      this.mobileTokens.delete(host);
      return this.mobileRequest(host, method, path, body, profile, forwardedFor, carrier, true);
    }
    return data;
  }
  private async mobileGet(path: string, playInfo = false): Promise<Record<string, unknown>> {
    const host = this.answeringHost;
    const carrier = path.includes('resource-position') ? DIRECT_FILE_CARRIER : '';
    const order = [PROFILES[this.preferredProfile] ?? PROFILES[0]!, ...PROFILES.filter((_, i) => i !== this.preferredProfile)];
    let first: Record<string, unknown> | undefined, last: Record<string, unknown> = {};
    for (let i = 0; i < order.length; i++) {
      const profile = order[i]!;
      try {
        let data = await this.mobileRequest(host, 'GET', path, undefined, profile, 'unknown', carrier);
        last = data; if (!first) first = data;
        const body = object(data.data);
        if (playInfo && this.signedResources(body.streams).length) { this.preferredProfile = PROFILES.indexOf(profile as typeof PROFILES[number]); return data; }
        if (i === 0 && playInfo && Number(body.cdnThrottleLevel) > 0) {
          const bd = `${COUNTRY_NETS.BD}.${1 + Math.floor(Math.random() * 254)}`;
          const retry = await this.mobileRequest(host, 'GET', path, undefined, profile, bd, carrier);
          if (Number(object(retry.data).cdnThrottleLevel) === 0) { data = retry; last = retry; }
        }
        const good = Number(object(data.data).cdnThrottleLevel) === 0
          && (path.includes('resource-position') ? Array.isArray(object(data.data).list) && (object(data.data).list as unknown[]).length > 0 : true);
        if (good) { this.preferredProfile = PROFILES.indexOf(profile as typeof PROFILES[number]); return data; }
      } catch (error) { if (!first) first = {}; last = {}; if (i === order.length - 1 && !first) throw error; }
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
      return {
        banners: banners.filter(c => !seen.has(c.id) && seen.add(c.id)).slice(0, 8),
        rows: rows.slice(0, 24), platforms: platforms.slice(0, 12),
      };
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
    return { items: normalizeList(data.items, 24), hasMore: !!object(data.pager).hasMore, counts };
  }
  async browse(user: number, channel: unknown, page: unknown = 1, extra: Record<string, unknown> = {}): Promise<{ items: MovieBoxCard[]; hasMore: boolean }> {
    this.permit(user);
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const ch = Math.max(1, Math.min(9999, Math.floor(Number(channel) || 1)));
    const data = object((await this.webJson<{ data?: unknown }>('/wefeed-h5api-bff/subject/filter', {
      method: 'POST', body: { page: p, perPage: 24, channelId: ch, ...extra },
    })).data);
    return { items: normalizeList(data.items, 24), hasMore: !!object(data.pager).hasMore };
  }
  async trending(user: number, tabId: unknown = 0, page: unknown = 1): Promise<{ items: MovieBoxCard[]; hasMore: boolean }> {
    this.permit(user);
    const p = Math.max(1, Math.min(50, Math.floor(Number(page) || 1)));
    const tab = Math.max(0, Math.min(9999, Math.floor(Number(tabId) || 0)));
    const path = `/wefeed-h5api-bff/subject/trending?${tab ? `tabId=${tab}&` : ''}page=${p}&perPage=24`;
    const data = object((await this.webJson<{ data?: unknown }>(path)).data);
    const list = Array.isArray(data.subjectList) ? data.subjectList : data.items;
    const pager = object(data.pager);
    return { items: normalizeList(list, 24), hasMore: !!pager.hasMore };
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
      const seasons = seasonRows.map(s => ({ se: Number(s.se) || 0, maxEp: Math.max(0, Number(s.maxEp) || 0) }));
      const resolutions = [...new Set(seasonRows.flatMap(s =>
        (Array.isArray(s.resolutions) ? s.resolutions : []).map(r => Number(object(r).resolution) || 0).filter(Boolean)))].sort((a, b) => a - b);
      const stars = Array.isArray(data.stars) ? data.stars.map(s => text(object(s).name, 60)).filter(Boolean).slice(0, 12) : [];
      const trailer = imageUrl(object(object(object(data.subject).trailer).videoAddress).url);
      let recs = normalizeList(data.postList ? object(data.postList).items : undefined, 12);
      if (!recs.length) recs = await this.recommendations(user, card.id, 1).catch(() => []);
      return {
        card, description: text(object(data.subject).description ?? object(data.metadata).description, 1200),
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
    if (hit && hit.expires > this.now()) return hit.value;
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
      for (const resolution of resolutions.slice(0, 4)) {
        if (rows.some(r => Number(r.resolution) === resolution)) continue;
        const extra = object((await listing(resolution)).data);
        rows = [...rows, ...(Array.isArray(extra.list) ? extra.list : []).map(object)];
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
          } catch {}
        }
      }
    } catch {}
    const mp4 = candidates.find(c => c.url.split('?')[0]!.toLowerCase().endsWith('.mp4'));
    if (mp4) {
      const result: MovieBoxStream = { ...mp4, format: 'MP4', title: '' };
      this.playCache.set(key, { value: result, expires: this.now() + 10 * 60_000 });
      return result;
    }
    try {
      const path = `/wefeed-mobile-bff/subject-api/play-info/v2?subjectId=${subjectId}&se=${subjectType === 1 ? 0 : se}&ep=${subjectType === 1 ? 0 : ep}&isVip=true`;
      const play = object((await this.mobileGet(path, true)).data);
      const signed = this.signedResources(play.streams);
      if (signed.length) {
        const chosen = signed.find(s => !s.unpaced) ?? signed[0]!;
        const result: MovieBoxStream = { url: chosen.url, cookie: chosen.cookie, format: 'DASH', title: '', subjectId, se, ep };
        this.playCache.set(key, { value: result, expires: this.now() + 10 * 60_000 });
        return result;
      }
    } catch {}
    throw new MovieBoxVipRequired('This MovieBox title is VIP-locked or has no free full stream right now.');
  }
  async resolve(user: number, input: { detailPath?: unknown; subjectId?: unknown; subjectType?: unknown; se?: unknown; ep?: unknown }): Promise<MovieBoxDetail & { stream: MovieBoxStream }> {
    this.permit(user);
    const detail = input.detailPath ? await this.detail(user, input.detailPath)
      : await this.detailBySubject(user, input.subjectId);
    const se = Math.max(0, Math.min(99, Math.floor(Number(input.se) || 1)));
    const ep = Math.max(0, Math.min(999, Math.floor(Number(input.ep) || 1)));
    const stream = await this.resolveMobile(detail.card.id, detail.card.type, detail.card.type === 1 ? 0 : se, detail.card.type === 1 ? 0 : ep);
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
    return token;
  }
  private session(user: number, token: unknown, allowPublic = false): StreamSession | undefined {
    if (typeof token !== 'string' || !tokenPattern.test(token)) return;
    const entry = this.sessions.get(token);
    if (!entry || (entry.user !== user && !(allowPublic && entry.public))) return;
    if (entry.expires <= this.now()) { this.sessions.delete(token); return; }
    entry.expires = this.now() + 60 * 60_000;
    return entry;
  }
  async play(user: number, input: { detailPath?: unknown; subjectId?: unknown; subjectType?: unknown; se?: unknown; ep?: unknown }) {
    const resolved = await this.resolve(user, input);
    const token = this.issue(user, resolved.stream);
    return {
      card: resolved.card, description: resolved.description, seasons: resolved.seasons, resolutions: resolved.resolutions,
      format: resolved.stream.format, duration: resolved.stream.duration, resolution: resolved.stream.resolution,
      stream: resolved.stream.format === 'DASH'
        ? `/api/moviebox/manifest?t=${token}`
        : `/api/moviebox/stream?t=${token}`,
      dash: resolved.stream.format === 'DASH',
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
      if (upstream.status < 300 || upstream.status >= 400 || hop === 3) break;
      const location = upstream.headers.get('location'), status = upstream.status;
      await upstream.body?.cancel().catch(() => {});
      const next = safeStreamUrl(location, target);
      if (!next) break;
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
    if (!session || session.stream.format === 'DASH') { res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return; }
    const range = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined;
    try {
      const upstream = await this.fetchUpstream(session.stream.url, session.stream.cookie, range, req.method === 'HEAD' ? 'HEAD' : 'GET');
      await this.pipe(req, res, upstream);
    } catch { if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); } else res.destroy(); }
  }
  async manifest(req: IncomingMessage, res: ServerResponse, user: number, rawToken: unknown, allowPublic = false) {
    const session = this.session(user, rawToken, allowPublic);
    if (!session || session.stream.format !== 'DASH' || !session.stream.cookie) {
      console.error('MB_MANIFEST_403', { hasSession: !!session, format: session?.stream.format, hasCookie: !!session?.stream.cookie });
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    try {
      const upstream = await this.fetchUpstream(session.stream.url, session.stream.cookie, undefined, 'GET');
      console.error('MB_MANIFEST_UPSTREAM_STATUS', upstream.status);
      const mpd = await upstream.text();
      const out = mpd.replace(/(initialization|media)="([^"]+)"/g, (_all, attr: string, file: string) => {
        const clean = file.split('/').pop() ?? file;
        return `${attr}="/api/moviebox/segment?t=${rawToken}&f=${encodeURIComponent(clean)}"`;
      });
      res.writeHead(200, { 'Content-Type': 'application/dash+xml', 'Cache-Control': 'private, no-store' });
      res.end(out);
    } catch (e) {
      console.error('MB_MANIFEST_CATCH', e);
      if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); }
    }
  }
  async segment(req: IncomingMessage, res: ServerResponse, user: number, rawToken: unknown, file: unknown) {
    const session = this.session(user, rawToken);
    if (!session || session.stream.format !== 'DASH' || !session.stream.cookie || typeof file !== 'string' || !segmentPattern.test(file)) {
      res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return;
    }
    const base = session.stream.url.slice(0, session.stream.url.lastIndexOf('/') + 1);
    const target = safeStreamUrl(base + file, new URL(WEB_API));
    if (!target) { res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return; }
    const range = typeof req.headers.range === 'string' && /^bytes=\d*-\d*$/.test(req.headers.range) ? req.headers.range : undefined;
    try {
      const upstream = await this.fetchUpstream(target.href, session.stream.cookie, range, req.method === 'HEAD' ? 'HEAD' : 'GET');
      await this.pipe(req, res, upstream);
    } catch { if (!res.headersSent) { res.writeHead(502, { 'Cache-Control': 'no-store' }); res.end(); } else res.destroy(); }
  }
  async cover(res: ServerResponse, rawUrl: unknown) {
    const url = imageUrl(rawUrl);
    if (!url) { res.writeHead(403, { 'Cache-Control': 'no-store' }); res.end(); return; }
    try {
      const upstream = await this.fetcher(url, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const type = upstream.headers.get('content-type') ?? '';
      if (!upstream.ok || !upstream.body || !/^image\/(?:jpeg|png|webp|gif)$/.test(type) || Number(upstream.headers.get('content-length') ?? 0) > 1024 * 1024) {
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
    } catch { if (!res.headersSent) { res.writeHead(404); res.end(); } }
  }
  async roomItem(user: number, input: { detailPath?: string; subjectId?: string; se?: number; ep?: number }) {
    const resolved = await this.resolve(user, input);
    const token = this.issue(user, resolved.stream, true);
    return {
      title: resolved.card.title, seconds: resolved.stream.duration ?? 600,
      mode: 'video' as const, section: 'moviebox' as const, thumbnail: resolved.card.cover,
      moviebox: {
        detailPath: resolved.card.detailPath, subjectId: resolved.card.id,
        se: Number(input.se) || 0, ep: Math.max(1, Number(input.ep) || 1),
        streamToken: token, format: resolved.stream.format,
      },
    };
  }
}

export const moviebox = new MovieBox();
export const movieboxAvailable = () => moviebox.configured;
export const movieboxCover = (res: ServerResponse, url: unknown) => moviebox.cover(res, url);
