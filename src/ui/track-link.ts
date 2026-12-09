import { escape } from './layout.js';

export type TrackLabel = Readonly<{ title: string; source?: string; id?: string }>;
export function trackUrl(track: TrackLabel) {
  if (track.source === 'api' && typeof track.id === 'string' && /^[A-Za-z0-9_-]{11}$/.test(track.id))
    return 'https://www.youtube.com/watch?v=' + track.id;
}
export function linkedTrack(track: TrackLabel) {
  const title = escape(Array.from(track.title).slice(0, 180).join(''));
  const href = trackUrl(track);
  return href ? `<a href="${href}">${title}</a>` : title;
}
