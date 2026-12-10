import { readLimited, type CatalogAdapter, type CatalogRequest, type Metadata } from './catalog-metadata.js';
import { appleMusicTrack } from './apple-music.js';
import { jioSaavnTrack } from './jiosaavn.js';
import { ressoTrack } from './resso.js';
import { soundcloudTrack } from './soundcloud.js';
import { spotifyTrack } from './spotify.js';

export { readLimited } from './catalog-metadata.js';
export type Catalog = 'Spotify' | 'Apple Music' | 'SoundCloud' | 'JioSaavn' | 'Resso';
export type CatalogTrack = { platform: Catalog; title: string; artist?: string };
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

/** Resolve only fixed public metadata routes, never stream directly from a chat-supplied URL. */
export async function catalogTrack(input: string, fetcher = fetch, shutdown?: AbortSignal): Promise<CatalogTrack | undefined> {
  if (!/^https?:\/\//i.test(input)) return;
  const url = new URL(input);
  const route = hosts.get(url.hostname);
  if (!route) return;
  const [platform, adapter] = route;
  if (url.protocol !== 'https:' || url.username || url.password || url.port || input.length > 400 ||
      !/^\/[A-Za-z0-9_./%~-]+\/?$/.test(url.pathname)) throw new Error('Use a normal HTTPS track link.');
  const get: CatalogRequest = (target, accept, cap = 256 * 1024) =>
    fetcher(target, { headers: { accept }, redirect: 'error', signal: shutdown ? AbortSignal.any([shutdown, AbortSignal.timeout(7_000)]) : AbortSignal.timeout(7_000) })
      .then(r => readLimited(r, cap));
  const canonical = new URL('https://' + url.hostname + url.pathname);
  let metadata: Metadata;
  try { metadata = await adapter(canonical, get, url.searchParams); }
  catch { throw new Error(platform + ' did not provide public metadata for this track. Try a song name instead.'); }
  const { title, artist } = metadata;
  if (title.length < 2 || /^(spotify|apple music|soundcloud|jiosaavn|resso)$/i.test(title)) {
    throw new Error(platform + ' did not return a track title. Try a song name instead.');
  }
  return { platform, title, artist: artist || undefined };
}
