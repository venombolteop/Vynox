import { clean, record, type CatalogAdapter } from './catalog-metadata.js';

export const spotifyTrack: CatalogAdapter = async (canonical, get) => {
  const id = /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(canonical.pathname)?.[1];
  if (!id) throw new Error('Unsupported Spotify URL');
  const endpoint = new URL('https://open.spotify.com/oembed');
  endpoint.searchParams.set('url', 'https://open.spotify.com/track/' + id);
  const data = record(JSON.parse(await get(endpoint, 'application/json')));
  return { title: clean(data.title) };
};
