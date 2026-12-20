import { clean, normalizedWords, openGraphTrack, record, trackSeconds, type CatalogAdapter } from './catalog-metadata.js';

export const soundcloudTrack: CatalogAdapter = async (canonical, get) => {
  if (!/^\/[a-z0-9_-]+\/[a-z0-9_-]+\/?$/i.test(canonical.pathname) || /\/sets\//.test(canonical.pathname)) throw new Error('Unsupported SoundCloud URL');
  canonical.hostname = 'soundcloud.com';
  const endpoint = new URL('https://soundcloud.com/oembed');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('url', canonical.href);
  const data = await get(endpoint, 'application/json').then(body => record(JSON.parse(body)))
    .catch(() => ({} as Record<string, unknown>));
  let title = clean(data.title);
  const artist = clean(data.author_name);
  if (artist && title.toLowerCase().endsWith(' by ' + artist.toLowerCase())) title = title.slice(0, -artist.length - 4);
  const seconds = trackSeconds(data.duration, 'ms');
  if (title && artist) return { title, artist, seconds };
  const page = await openGraphTrack(canonical, get).catch(() => undefined);
  const enriched = page && (!title || normalizedWords(page.title) === normalizedWords(title)) ? page : undefined;
  return { title: title || enriched?.title || '', artist: artist || enriched?.artist, seconds: seconds ?? enriched?.seconds };
};
