import { createLogger } from '../../logger.js';

const log = createLogger('catalog');

export type Catalog = 'Spotify' | 'Apple Music' | 'SoundCloud' | 'JioSaavn' | 'Resso';
export type CatalogTrack = { platform: Catalog; title: string; artist?: string };
const hosts = {
  'open.spotify.com': 'Spotify', 'music.apple.com': 'Apple Music', 'soundcloud.com': 'SoundCloud',
  'www.soundcloud.com': 'SoundCloud', 'www.jiosaavn.com': 'JioSaavn', 'jiosaavn.com': 'JioSaavn',
  'm.resso.com': 'Resso', 'resso.com': 'Resso', 'www.resso.com': 'Resso',
} as const;
const record = (x: unknown): Record<string, unknown> => x && typeof x === 'object' ? x as Record<string, unknown> : {};
const clean = (x: unknown, n = 150) => typeof x === 'string' ? x.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : '';
function textFromPage(body: string, key: string): string {
  for (const match of body.matchAll(/<meta\b[^>]{0,2048}>/gi)) {
    const props = new Map([...match[0].matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)]
      .map(a => [a[1]?.toLowerCase(), a[2] ?? a[3] ?? '']));
    if (props.get('property')?.toLowerCase() !== key && props.get('name')?.toLowerCase() !== key) continue;
    return clean(props.get('content')).replace(/&(amp|apos|quot|lt|gt|#39|#x27);/gi, (_m, a: string) =>
      ({ amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', '#39': "'", '#x27': "'" })[a.toLowerCase()] ?? '');
  }
  return '';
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
  } finally { await reader.cancel().catch(error => log.debug('Catalogue reader cancellation failed', error)); }
  return Buffer.concat(chunks).toString('utf8');
}

/** Resolve only fixed public metadata routes, never stream directly from a chat-supplied URL. */
export async function catalogTrack(input: string, fetcher = fetch, shutdown?: AbortSignal): Promise<CatalogTrack | undefined> {
  if (!/^https?:\/\//i.test(input)) return;
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('Use a normal HTTPS track link.'); }
  const platform = hosts[url.hostname as keyof typeof hosts];
  if (!Object.hasOwn(hosts, url.hostname) || !platform) return;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || input.length > 400 ||
      !/^\/[A-Za-z0-9_./%~-]+\/?$/.test(url.pathname)) throw new Error('Use a normal HTTPS track link.');
  const get = (target: URL, accept: string, cap = 256 * 1024) =>
    fetcher(target, { headers: { accept }, redirect: 'error', signal: shutdown ? AbortSignal.any([shutdown, AbortSignal.timeout(7_000)]) : AbortSignal.timeout(7_000) })
      .then(r => readLimited(r, cap));
  const canonical = new URL('https://' + url.hostname + url.pathname);
  let data: Record<string, unknown>;
  let title = '', artist = '';
  try {
    if (platform === 'Spotify') {
      const id = /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(canonical.pathname)?.[1];
      if (!id) throw new Error('Unsupported Spotify URL');
      const endpoint = new URL('https://open.spotify.com/oembed');
      endpoint.searchParams.set('url', 'https://open.spotify.com/track/' + id);
      data = record(JSON.parse(await get(endpoint, 'application/json')));
      title = clean(data.title);
    } else if (platform === 'Apple Music') {
      const match = /^\/([a-z]{2})\/(song|album)\/(?:[^/]+\/)?(\d{6,16})\/?$/i.exec(canonical.pathname);
      const id = match?.[2] === 'song' ? match[3] : url.searchParams.get('i') ?? '';
      if (!match || !id || !/^\d{6,16}$/.test(id)) throw new Error('Unsupported Apple Music URL');
      const endpoint = new URL('https://itunes.apple.com/lookup');
      endpoint.searchParams.set('country', match[1]!);
      endpoint.searchParams.set('id', id);
      const results = record(JSON.parse(await get(endpoint, 'application/json'))).results;
      data = Array.isArray(results) ? record(results.find(x => String(record(x).trackId) === id)) : {};
      title = clean(data.trackName); artist = clean(data.artistName);
    } else if (platform === 'SoundCloud') {
      if (!/^\/[a-z0-9_-]+\/[a-z0-9_-]+\/?$/i.test(canonical.pathname) || /\/sets\//.test(canonical.pathname)) throw new Error('Unsupported SoundCloud URL');
      canonical.hostname = 'soundcloud.com';
      const endpoint = new URL('https://soundcloud.com/oembed');
      endpoint.searchParams.set('format', 'json');
      endpoint.searchParams.set('url', canonical.href);
      data = record(JSON.parse(await get(endpoint, 'application/json')));
      title = clean(data.title); artist = clean(data.author_name);
      if (artist && title.toLowerCase().endsWith(' by ' + artist.toLowerCase())) title = title.slice(0, -artist.length - 4);
    } else {
      if (platform === 'JioSaavn' && !/^\/song\/[a-z0-9%_-]+\/[a-z0-9_-]+\/?$/i.test(canonical.pathname))
        throw new Error('Unsupported JioSaavn URL');
      if (platform === 'Resso' && !/^\/(track|song)\/[a-z0-9%_/-]+\/?$/i.test(canonical.pathname))
        throw new Error('Unsupported Resso URL');
      const html = await get(canonical, 'text/html', 1_048_576);
      title = textFromPage(html, 'og:title');
      artist = textFromPage(html, 'music:musician');
      if (/^https?:/i.test(artist)) artist = '';
    }
  } catch (error) {
    log.debug('Catalogue metadata lookup failed', error, { platform });
    throw new Error(platform + ' did not provide public metadata for this track. Try a song name instead.');
  }
  if (title.length < 2 || /^(spotify|apple music|soundcloud|jiosaavn|resso)$/i.test(title)) {
    throw new Error(platform + ' did not return a track title. Try a song name instead.');
  }
  return { platform, title, artist: artist || undefined };
}
