import type { Track } from '../../playback/rooms.js';
import { trackUrl } from '../../ui/track-link.js';
import { blindbeatSelection } from './game.js';

const videoId = /^[a-zA-Z0-9_-]{11}$/;
const resultLimit = 30;
const resolveLimit = 8;
const lookupConcurrency = 4;
type Search = (query: string, limit?: number) => Promise<readonly Track[]>;

function lookups(theme: string) {
  if (/^(?:bollywood|hindi|hindi songs)$/i.test(theme)) {
    // A broad query tends to return jukeboxes and compilations. Keep these
    // searches in the same theme but ask for individual songs.
    return ['Bollywood Hindi official music video song',
      'Arijit Singh Bollywood official music video',
      'Shreya Ghoshal Bollywood official video song'];
  }
  return [theme + ' official music video song', theme + ' original song audio'];
}

const usable = (tracks: readonly Track[]) => !!blindbeatSelection(tracks, () => 0);
const trackCandidate = (track: Track) => track.source === 'api' && !track.video && videoId.test(track.id);

export async function findBlindbeatTracks(input: string, search: Search, signal?: AbortSignal): Promise<Track[]> {
  const theme = input.trim() || 'Bollywood';
  if (theme.length > 100 || /(?:https?:|tg:|www\.)/i.test(theme) || signal?.aborted) return [];
  const tracks = new Map<string, Track>();
  let successfulLookups = 0;
  const lookup = async (query: string, limit?: number) => {
    if (signal?.aborted) return [];
    try {
      const result = await search(query, limit);
      successfulLookups++;
      return !signal?.aborted ? result.slice(0, resultLimit) : [];
    } catch { return []; }
  };
  const collect = (results: readonly Track[]) => {
    for (const track of results) {
      if (!trackCandidate(track)) continue;
      const prior = tracks.get(track.id);
      if (!prior && tracks.size >= resultLimit) continue;
      if (!prior || (prior.seconds === undefined && track.seconds !== undefined)) tracks.set(track.id, track);
    }
  };
  const available = () => signal?.aborted ? [] : [...tracks.values()];
  collect(await lookup(theme, 12));
  if (usable(available()) || signal?.aborted) return available();
  for (const result of await Promise.all(lookups(theme).map(query => lookup(query, 6)))) collect(result);
  if (usable(available()) || signal?.aborted) return available();
  if (!successfulLookups) throw new Error('Blindbeat music search is unavailable.');

  // Search result entries can lack a duration. Inspect only those exact
  // provider-supplied IDs, not arbitrary links or search replacements.
  const unresolved = available().filter(track => track.seconds === undefined).slice(0, resolveLimit);
  for (let i = 0; i < unresolved.length && !signal?.aborted; i += lookupConcurrency) {
    const results = await Promise.all(unresolved.slice(i, i + lookupConcurrency).map(async track => {
      const url = trackUrl(track);
      if (!url) return;
      return (await lookup(url)).find(found => trackCandidate(found) && found.id === track.id && found.seconds !== undefined);
    }));
    collect(results.flatMap(track => track ?? []));
    if (usable(available())) break;
  }
  return available();
}
