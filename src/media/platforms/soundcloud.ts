import { clean, record, type CatalogAdapter } from './catalog-metadata.js';

export const soundcloudTrack: CatalogAdapter = async (canonical, get) => {
  if (!/^\/[a-z0-9_-]+\/[a-z0-9_-]+\/?$/i.test(canonical.pathname) || /\/sets\//.test(canonical.pathname)) throw new Error('Unsupported SoundCloud URL');
  canonical.hostname = 'soundcloud.com';
  const endpoint = new URL('https://soundcloud.com/oembed');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('url', canonical.href);
  const data = record(JSON.parse(await get(endpoint, 'application/json')));
  let title = clean(data.title);
  const artist = clean(data.author_name);
  if (artist && title.toLowerCase().endsWith(' by ' + artist.toLowerCase())) title = title.slice(0, -artist.length - 4);
  return { title, artist };
};
