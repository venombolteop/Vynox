import { clean, normalizedWords, openGraphTrack, record, trackSeconds, type CatalogAdapter } from './catalog-metadata.js';

export const spotifyTrack: CatalogAdapter = async (canonical, get) => {
  const id = /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(canonical.pathname)?.[1];
  if (!id) throw new Error('Unsupported Spotify URL');
  const track = new URL('https://open.spotify.com/track/' + id);
  const endpoint = new URL('https://open.spotify.com/oembed');
  endpoint.searchParams.set('url', track.href);
  // The embed reliably supplies the title; the independently bounded public page
  // can provide recording metadata without calling a client-credential API.
  const [embed, page] = await Promise.all([
    get(endpoint, 'application/json').then(body => record(JSON.parse(body))).catch(() => ({} as Record<string, unknown>)),
    openGraphTrack(track, get).catch(() => undefined),
  ]);
  const title = clean(embed.title);
  const enriched = page && (!title || normalizedWords(page.title) === normalizedWords(title)) ? page : undefined;
  const author = clean(embed.author_name);
  return { title: title || enriched?.title || '', artist: enriched?.artist || (author.toLowerCase() !== 'spotify' ? author : undefined),
    seconds: enriched?.seconds ?? trackSeconds(embed.duration_ms, 'ms') };
};
