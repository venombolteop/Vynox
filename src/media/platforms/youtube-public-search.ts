import { createHash } from 'node:crypto';
import { LookupCache } from '../lookup-cache.js';
import { playbackMaxSeconds } from '../limits.js';

export type SearchVideo = { id: string; title: string; channel?: string; duration?: number };
const videoId = /^[A-Za-z0-9_-]{11}$/;
const maxBody = 4 * 1024 * 1024;
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const clean = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max * 2).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, ' ').trim().slice(0, max) : '';
const displayText = (value: unknown, max: number): string => {
  const node = record(value);
  return clean(node.simpleText, max) || clean(list(node.runs).slice(0, 32).map(run => (typeof record(run).text === 'string' ? String(record(run).text).slice(0, max) : '')).join(''), max);
};

function initialData(html: string): unknown {
  // Read one balanced JSON object, without evaluating any page script.
  const assignment = /(?:\b(?:var\s+)?ytInitialData|window\[\s*["']ytInitialData["']\s*\])\s*=\s*(?=\{)/g.exec(html);
  if (!assignment) return;
  const start = assignment.index + assignment[0].length;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{' || ch === '[') {
      if (++depth > 128) return;
    } else if ((ch === '}' || ch === ']') && --depth === 0) {
      try { return JSON.parse(html.slice(start, i + 1)) as unknown; } catch { return; }
    }
  }
}

export function publicSearchResults(html: string): SearchVideo[] | undefined {
  const contents = record(initialData(html)).contents;
  if (!contents) return;
  const root = record(contents);
  const sections = record(root.twoColumnSearchResultsRenderer).primaryContents ??
    record(root.singleColumnSearchResultsRenderer).sectionListRenderer;
  if (!sections) return;
  const work = [sections], results: SearchVideo[] = [];
  const seen = new Set<string>();
  for (let i = 0; work.length && i < 15_000 && results.length < 48; i++) {
    const node = work.pop();
    if (Array.isArray(node)) {
      for (let j = Math.min(node.length, 512) - 1; j >= 0; j--) work.push(node[j]);
      continue;
    }
    const object = record(node);
    const v = record(object.videoRenderer);
    if (typeof v.videoId === 'string' && videoId.test(v.videoId) && !seen.has(v.videoId)) {
      const title = displayText(v.title, 200);
      const length = displayText(v.lengthText, 20);
      const duration = /^\d{1,3}(?::[0-5]\d){1,2}$/.test(length)
        ? length.split(':').reduce((total, part) => total * 60 + Number(part), 0) : undefined;
      const overlays = list(v.thumbnailOverlays).slice(0, 12);
      const styles = overlays.map(item => record(record(item).thumbnailOverlayTimeStatusRenderer).style);
      if (title && duration && duration <= playbackMaxSeconds && !v.upcomingEventData &&
          !styles.some(style => ['LIVE', 'UPCOMING', 'SHORTS'].includes(String(style))) &&
          !record(v.navigationEndpoint).reelWatchEndpoint) {
        seen.add(v.videoId);
        results.push({ id: v.videoId, title, channel: displayText(v.ownerText ?? v.longBylineText, 100), duration });
      }
      continue;
    }
    // Do not traverse sidebars, Shorts shelves, ads, or unrelated suggestions.
    for (const key of ['sectionListRenderer', 'itemSectionRenderer', 'contents', 'content'].reverse()) {
      if (object[key]) work.push(object[key]);
    }
  }
  return results;
}

const stop = new Set('official audio video hd 4k full song songs version music lyrical lyrics visualizer feat ft remastered ka ki ke hai the a an with and for'.split(' '));
const variant = /\b(?:live|concert|remix|cover|karaoke|slowed|sped up|instrumental|reaction|tribute|acoustic)\b/gu;
const consonants: Record<string, string> = {
  क:'k', ख:'kh', ग:'g', घ:'gh', ङ:'n', च:'ch', छ:'chh', ज:'j', झ:'jh', ञ:'n',
  ट:'t', ठ:'th', ड:'d', ढ:'dh', ण:'n', त:'t', थ:'th', द:'d', ध:'dh', न:'n', प:'p',
  फ:'ph', ब:'b', भ:'bh', म:'m', य:'y', र:'r', ल:'l', व:'v', श:'sh', ष:'sh', स:'s', ह:'h',
};
const vowels: Record<string, string> = {
  अ:'a', आ:'a', इ:'i', ई:'i', उ:'u', ऊ:'u', ऋ:'ri', ए:'e', ऐ:'ai', ओ:'o', औ:'au',
  'ा':'a', 'ि':'i', 'ी':'i', 'ु':'u', 'ू':'u', 'ृ':'ri', 'े':'e', 'ै':'ai', 'ो':'o', 'ौ':'au', '्':'',
};
function hindiRoman(word: string) {
  let out = '';
  const chars = [...word];
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i]!, next = chars[i + 1];
    if (consonants[char]) {
      out += consonants[char];
      if (next !== undefined && Object.hasOwn(vowels, next)) { out += vowels[next]; i++; }
      else if (next !== undefined && next !== '़') out += 'a';
    } else out += vowels[char] ?? (char === 'ं' || char === 'ँ' ? 'n' : '');
  }
  return out;
}
const words = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\b([a-z])\.([a-z])\.?/g, '$1$2')
  .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
const wordKey = (word: string) => (/^[\u0900-\u097f]+$/u.test(word) ? hindiRoman(word) : word)
  .replace(/aa/g, 'a').replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/jhh/g, 'jh');
const tokens = (s: string) => words(s).map(wordKey).filter(w => w && !stop.has(w));
const variants = (s: string) => new Set([...s.toLowerCase().matchAll(variant)].map(m => m[0]));

export function rankPublicSearch<T extends SearchVideo>(query: string, videos: readonly T[], limit: number): T[] {
  const wanted = [...new Set(tokens(query))];
  const intent = variants(query);
  if (!wanted.length) return [];
  return videos.flatMap((video, order) => {
    const title = new Set(tokens(video.title));
    const channel = new Set(tokens(video.channel ?? ''));
    const titleHits = wanted.filter(w => title.has(w)).length;
    const jointHits = wanted.filter(w => title.has(w) || channel.has(w)).length;
    if (!titleHits || jointHits < Math.ceil(wanted.length * (wanted.length <= 3 ? 1 : .75))) return [];
    const tags = variants(video.title);
    const unwanted = [...tags].filter(tag => !intent.has(tag)).length;
    // Don't silently substitute a cover, karaoke, etc. for a studio request.
    if (unwanted || [...intent].some(tag => !tags.has(tag) && !title.has(tag))) return [];
    const original = /\bofficial\b/i.test(video.title) ? .18 : 0;
    const requestedFormat = /\bofficial audio\b/i.test(query) && /\bofficial audio\b/i.test(video.title) ? .2 : 0;
    const score = jointHits / wanted.length + .24 * titleHits / wanted.length +
      original + requestedFormat - order * .007;
    return [{ video, score }];
  }).sort((a, b) => b.score - a.score).slice(0, limit).map(row => row.video);
}

class ResponsePause extends Error { constructor(readonly ms: number) { super(); } }
async function htmlBody(response: Response): Promise<string> {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBody ||
      !/^text\/html(?:[;\s]|$)/i.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(() => {});
    const after = response.headers.get('retry-after');
    const wait = after && /^\d{1,6}$/.test(after) ? Number(after) * 1000 : after ? Date.parse(after) - Date.now() : 0;
    throw new ResponsePause([403, 429, 503].includes(response.status)
      ? Math.min(3_600_000, Math.max(60_000, Number.isFinite(wait) ? wait : 0)) : 10_000);
  }
  const reader = response.body.getReader(), chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBody) throw new ResponsePause(10_000);
      chunks.push(Buffer.from(next.value));
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally { void reader.cancel().catch(() => {}); }
}

export class PublicYoutubeSearch {
  private readonly cache: LookupCache<SearchVideo[] | undefined>;
  private pauseUntil = 0;
  private active = 0;
  constructor(private readonly fetcher: typeof fetch = fetch, private readonly shutdown?: AbortSignal,
    private readonly now = Date.now, private readonly timeout = 4_500) {
    this.cache = new LookupCache(now, 128, 4);
  }

  /** undefined = lookup unavailable; [] = recognized page without confident matches. */
  async search(query: string, limit: number): Promise<SearchVideo[] | undefined> {
    this.shutdown?.throwIfAborted();
    const normalized = query.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    if (normalized.length < 2 || normalized.length > 200 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(normalized) ||
        !Number.isInteger(limit) || limit < 1 || limit > 25) return [];
    const key = createHash('sha256').update(normalized.toLowerCase()).digest('hex');
    let videos: SearchVideo[] | undefined;
    try {
      videos = await this.cache.get(key, 90_000, () => this.fetchPage(normalized), value => !!value?.length);
    } catch { this.shutdown?.throwIfAborted(); return; }
    return videos && rankPublicSearch(normalized, videos, limit).map(video => ({ ...video }));
  }

  // Owner-only callers must fence the destination and never cache these results.
  async privateSearch(query: string, limit: number, cookie: string): Promise<SearchVideo[] | undefined> {
    this.shutdown?.throwIfAborted();
    const normalized = query.normalize('NFKC').trim().replace(/\s+/gu, ' ');
    if (normalized.length < 2 || normalized.length > 200 || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(normalized) ||
        !Number.isInteger(limit) || limit < 1 || limit > 25) return;
    const videos = await this.fetchPage(normalized, cookie);
    return videos && rankPublicSearch(normalized, videos, limit);
  }

  private async fetchPage(query: string, cookie?: string) {
    if (this.now() < this.pauseUntil || this.active >= 3) return;
    this.active++;
    try {
      const deadline = AbortSignal.timeout(this.timeout);
      const signal = this.shutdown ? AbortSignal.any([this.shutdown, deadline]) : deadline;
      const url = new URL('https://www.youtube.com/results');
      url.search = new URLSearchParams({ search_query: query, hl: 'en', gl: 'IN' }).toString();
      const response = await this.fetcher(url, { signal, redirect: 'error', credentials: 'omit', cache: 'no-store', headers: { accept: 'text/html', ...(cookie ? { cookie } : {}) } });
      const data = publicSearchResults(await htmlBody(response));
      if (!data) throw new ResponsePause(10_000);
      return data;
    } catch (e) {
      this.shutdown?.throwIfAborted();
      this.pauseUntil = Math.max(this.pauseUntil, this.now() + (e instanceof ResponsePause ? e.ms : 10_000));
      return;
    } finally { this.active--; }
  }
}
