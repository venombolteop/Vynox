import { clean, record, trackSeconds, type CatalogAdapter } from './catalog-metadata.js';

export const appleMusicTrack: CatalogAdapter = async (canonical, get, sourceQuery) => {
  const match = /^\/([a-z]{2})\/(song|album)\/(?:[^/]+\/)?(\d{6,16})\/?$/i.exec(canonical.pathname);
  const id = match?.[2]?.toLowerCase() === 'song' ? match[3] : sourceQuery.get('i') ?? '';
  if (!match || !id || !/^\d{6,16}$/.test(id)) throw new Error('Unsupported Apple Music URL');
  const endpoint = new URL('https://itunes.apple.com/lookup');
  endpoint.searchParams.set('country', match[1]!);
  endpoint.searchParams.set('id', id);
  const results = record(JSON.parse(await get(endpoint, 'application/json'))).results;
  const data = Array.isArray(results) ? record(results.find(x => String(record(x).trackId) === id && (!record(x).kind || record(x).kind === 'song'))) : {};
  return { title: clean(data.trackName), artist: clean(data.artistName), seconds: trackSeconds(data.trackTimeMillis, 'ms') };
};
