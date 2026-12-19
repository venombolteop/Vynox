import { MediaFailure } from '../failure.js';
import { normalizedWords, readLimited, type CatalogAdapter, type CatalogRequest, type Metadata } from './catalog-metadata.js';
import { appleMusicTrack } from './apple-music.js';
import { jioSaavnTrack } from './jiosaavn.js';
import { ressoTrack } from './resso.js';
import { soundcloudTrack } from './soundcloud.js';
import { spotifyTrack } from './spotify.js';

export { readLimited } from './catalog-metadata.js';
export type Catalog = 'Spotify' | 'Apple Music' | 'SoundCloud' | 'JioSaavn' | 'Resso';
export type CatalogTrack = { platform: Catalog; title: string; artist?: string; seconds?: number };
type Route = readonly [platform: Catalog, adapter: CatalogAdapter];
const spotify = ['Spotify', spotifyTrack] satisfies Route;
const apple = ['Apple Music', appleMusicTrack] satisfies Route;
const soundcloud = ['SoundCloud', soundcloudTrack] satisfies Route;
const jioSaavn = ['JioSaavn', jioSaavnTrack] satisfies Route;
const resso = ['Resso', ressoTrack] satisfies Route;
const hosts = new Map<string, Route>([
  ['open.spotify.com', spotify], ['music.apple.com', apple], ['soundcloud.com', soundcloud],
  ['www.soundcloud.com', soundcloud], ['www.jiosaavn.com', jioSaavn], ['jiosaavn.com', jioSaavn],
  ['m.resso.com', resso], ['resso.com', resso], ['www.resso.com', resso],
]);

export function requestSource(input: string, playlist: boolean) {
  if (playlist) return 'YouTube playlist';
  if (!input) return 'Telegram attachment';
  if (!/^https?:\/\//i.test(input)) return 'Keyword search';
  try {
    const url = new URL(input);
    const platform = hosts.get(url.hostname)?.[0];
    if (platform) return platform;
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(url.hostname))
      return url.pathname === '/playlist' ? 'YouTube playlist' : 'YouTube video';
  } catch { /* Classify malformed URLs without logging the supplied text. */ }
  return 'Unsupported link';
}

class CatalogHttpError extends Error {
  constructor(readonly status: number) { super('Public metadata HTTP error'); }
}

/** Resolve only fixed public metadata routes, never stream directly from a chat-supplied URL. */
export async function catalogTrack(input: string, fetcher = fetch, shutdown?: AbortSignal): Promise<CatalogTrack | undefined> {
  if (!/^https?:\/\//i.test(input)) return;
  let url: URL;
  try { url = new URL(input); }
  catch { throw new Error('Use a valid HTTPS track link.'); }
  const route = hosts.get(url.hostname);
  if (!route) return;
  const [platform, adapter] = route;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || input.length > 400 ||
      !/^\/[A-Za-z0-9_./%~-]+\/?$/.test(url.pathname)) throw new Error('Use a normal HTTPS track link.');
  const deadline = AbortSignal.timeout(7_000);
  const signal = shutdown ? AbortSignal.any([shutdown, deadline]) : deadline;
  const start = performance.now();
  const get: CatalogRequest = (target, accept, cap = 256 * 1024) =>
    fetcher(target, { headers: { accept }, redirect: 'error', signal })
      .then(r => {
        if (!r.ok) { void r.body?.cancel().catch(() => {}); throw new CatalogHttpError(r.status); }
        return readLimited(r, cap);
      });
  const canonical = new URL('https://' + url.hostname + url.pathname);
  let metadata: Metadata;
  try { metadata = await adapter(canonical, get, url.searchParams); }
  catch (error) {
    shutdown?.throwIfAborted();
    throw new MediaFailure(platform + ' did not provide public metadata for this track. Try a song name instead.', {
      stage: 'metadata', elapsedMs: performance.now() - start,
      ...(error instanceof CatalogHttpError ? { reason: 'http', status: error.status } :
        { reason: deadline.aborted ? 'timeout' : error instanceof TypeError ? 'network' : 'metadata' }),
    });
  }
  const { title, artist, seconds } = metadata;
  if (title.length < 2 || /^(spotify|apple music|soundcloud|jiosaavn|resso)$/i.test(title)) {
    throw new MediaFailure(platform + ' did not return a track title. Try a song name instead.', { stage: 'metadata', reason: 'metadata' });
  }
  return { platform, title, artist: artist || undefined, ...(seconds === undefined ? {} : { seconds }) };
}

export function catalogQueries(catalog: CatalogTrack): string[] {
  const title = catalog.title.slice(0, 150);
  const artist = catalog.artist;
  if (!artist || normalizedWords(title).includes(normalizedWords(artist))) return [title];
  return [title + ' ' + artist.slice(0, 199 - title.length), title];
}

type SearchMatch = { title: string; artist?: string; seconds?: number };
const tokenSet = (value: string) => new Set(normalizedWords(value).split(' ').filter(Boolean));
const overlap = (expected: Set<string>, actual: Set<string>) =>
  expected.size ? [...expected].filter(word => actual.has(word)).length / expected.size : 0;
const variants = ['karaoke', 'instrumental', 'cover', 'reaction', 'sped up', 'slowed', '8d', 'remix'];

/** Retain a choice for the listener, but put close recording matches first. */
export function rankCatalogTracks<T extends SearchMatch>(catalog: CatalogTrack, tracks: T[]): T[] {
  const title = tokenSet(catalog.title), artist = tokenSet(catalog.artist ?? '');
  const catalogueWords = ' ' + normalizedWords(catalog.title) + ' ';
  return tracks.map((track, index) => {
    const words = normalizedWords(track.title);
    const titleWords = tokenSet(words);
    const ratio = overlap(title, titleWords);
    if (ratio < 0.5 || title.size === 1 && ratio < 1) return { track, index, score: -Infinity };
    const artistMatch = overlap(artist, tokenSet(track.title + ' ' + (track.artist ?? '')));
    const seconds = track.seconds && catalog.seconds ? Math.abs(track.seconds - catalog.seconds) : undefined;
    const drift = seconds === undefined ? 0 : seconds <= 5 ? 8 : seconds <= 20 ? 3 : seconds >= 45 ? -16 : -4;
    const penalty = variants.filter(variant => (' ' + words + ' ').includes(' ' + variant + ' ') &&
      !catalogueWords.includes(' ' + variant + ' ')).length * 22;
    return { track, index, score: ratio * 40 + artistMatch * 18 + drift - penalty };
  }).filter(x => Number.isFinite(x.score)).sort((a, b) => b.score - a.score || a.index - b.index).map(x => x.track);
}
