export const record = (x: unknown): Record<string, unknown> => x && typeof x === 'object' ? x as Record<string, unknown> : {};
export const clean = (x: unknown, n = 150) => typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '';
const namedEntities: Record<string, string> = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', nbsp: ' ' };
export function decodeHtml(value: string) {
  return value.replace(/&(#[0-9]{1,7}|#x[\da-f]{1,6}|[a-z]{2,5});/gi, (original, raw: string) => {
    const name = raw.toLowerCase();
    if (!name.startsWith('#')) return namedEntities[name] ?? original;
    const n = name.startsWith('#x') ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return n > 31 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
  });
}
const attrs = (tag: string) => new Map([...tag.matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
  .map(a => [a[1]?.toLowerCase(), a[2] ?? a[3] ?? '']));
function metaFromPage(body: string) {
  const props = new Map<string, string>();
  for (const match of body.matchAll(/<meta\b(?:[^"'>]|"[^"]*"|'[^']*'){0,2048}>/gi)) {
    const values = attrs(match[0]);
    const key = (values.get('property') ?? values.get('name') ?? '').toLowerCase();
    if (key && !props.has(key)) props.set(key, values.get('content') ?? '');
  }
  return (key: string) => clean(decodeHtml(props.get(key) ?? ''));
}

export function trackSeconds(value: unknown, unit: 'seconds' | 'ms' = 'seconds'): number | undefined {
  let n: number;
  if (typeof value === 'number' || typeof value === 'string' && /^\d{1,9}(?:\.\d+)?$/.test(value)) {
    n = Number(value) / (unit === 'ms' ? 1000 : 1);
  } else {
    if (typeof value !== 'string') return;
    const iso = /^PT(?:(\d{1,3})H)?(?:(\d{1,4})M)?(?:(\d{1,6}(?:\.\d+)?)S)?$/i.exec(value);
    if (!iso) return;
    n = Number(iso[1] ?? 0) * 3600 + Number(iso[2] ?? 0) * 60 + Number(iso[3] ?? 0);
  }
  return Number.isFinite(n) && n >= 1 && n <= 4 * 3600 ? Math.round(n) : undefined;
}
export async function readLimited(response: Response, limit: number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel();
    throw new Error('Invalid catalogue response.');
  }
  const reader = response.body.getReader();
  let loaded = 0;
  const chunks: Buffer[] = [];
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      loaded += part.value.byteLength;
      if (loaded > limit) throw new Error('Catalogue response is too large.');
      chunks.push(Buffer.from(part.value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

export type Metadata = { title: string; artist?: string; seconds?: number };
export type CatalogRequest = (url: URL, accept: string, cap?: number) => Promise<string>;
export type CatalogAdapter = (canonical: URL, get: CatalogRequest, sourceQuery: URLSearchParams) => Promise<Metadata>;

function artistName(value: unknown): string {
  const valueList = Array.isArray(value) ? value.slice(0, 4) : [value];
  return clean(valueList.map(v => clean(typeof v === 'string' ? v : record(v).name))
    .filter(v => v && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)).join(', '));
}

function jsonLdTracks(html: string): Record<string, unknown>[] {
  const entries: Record<string, unknown>[] = [];
  for (const match of html.matchAll(/<script\b([^>]{0,1024})>([\s\S]*?)<\/script\s*>/gi)) {
    if (attrs(match[1] ?? '').get('type')?.toLowerCase() !== 'application/ld+json') continue;
    const text = match[2] ?? '';
    if (!text || text.length > 131_072) continue;
    try {
      const node: unknown = JSON.parse(text);
      const roots = (Array.isArray(node) ? node : [node]).slice(0, 25).map(record);
      for (const root of roots) {
        const graph = Array.isArray(root['@graph']) ? root['@graph'].slice(0, 25).map(record) : [];
        for (const value of [root, record(root.mainEntity), ...graph]) {
          const types = Array.isArray(value['@type']) ? value['@type'] : [value['@type']];
          if (types.some(t => typeof t === 'string' && /(?:^|\/)MusicRecording$/i.test(t)) && clean(value.name)) entries.push(value);
        }
      }
    } catch { /* A malformed optional script never prevents valid Open Graph metadata. */ }
    if (entries.length >= 25) break;
  }
  return entries;
}

export const normalizedWords = (s: string) => s.normalize('NFKD').toLowerCase().replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
  .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();

export async function openGraphTrack(url: URL, get: CatalogRequest): Promise<Metadata> {
  const html = await get(url, 'text/html', 1_048_576);
  const tag = metaFromPage(html);
  const title = tag('og:title') || tag('twitter:title');
  const candidates = jsonLdTracks(html);
  const requestedPath = url.pathname.replace(/\/$/, '');
  const exact = candidates.find(row => {
    const ref = row.url ?? row['@id'];
    if (typeof ref !== 'string') return false;
    try {
      const actual = new URL(ref, url);
      return actual.origin === url.origin && actual.pathname.replace(/\/$/, '') === requestedPath;
    } catch { return false; }
  });
  const metadata = exact ?? candidates.find(row => title && normalizedWords(clean(row.name)) === normalizedWords(title)) ??
    (!title && candidates.length === 1 ? candidates[0] : undefined);
  const artist = artistName(metadata?.byArtist ?? metadata?.creator) ||
    artistName(tag('music:musician') || tag('music:artist') || tag('og:audio:artist'));
  return {
    title: clean(metadata?.name) || title,
    artist: artist || undefined,
    seconds: trackSeconds(metadata?.duration) ?? trackSeconds(tag('music:duration')),
  };
}
