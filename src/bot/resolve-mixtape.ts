import type { Track } from '../playback/rooms.js';
import { trackUrl } from '../ui/track-link.js';

/** Recheck each exact YouTube ID against the media API; lookup order is not playback order. */
export async function resolveMixtape(ids: readonly string[], search: (url: string) => Promise<Track[]>, signal?: AbortSignal) {
  if (!ids.length || ids.length > 15) return [];
  const tracks: Track[] = [];
  for (let start = 0; start < ids.length; start += 4) {
    if (signal?.aborted) return [];
    const batch = await Promise.all(ids.slice(start, start + 4).map(async id => {
      const url = trackUrl({ source: 'api', id, title: '' });
      if (!url) return;
      try {
        const exact = (await search(url)).find(t => t.source === 'api' && t.id === id);
        if (exact) return { source: 'api' as const, id: exact.id, title: exact.title, artist: exact.artist, seconds: exact.seconds };
      } catch { return; }
    }));
    for (const track of batch) if (track) tracks.push(track);
  }
  return signal?.aborted ? [] : tracks;
}
