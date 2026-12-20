import type { PlayView } from '../playback/rooms.js';
import type { TrackPhoto } from './track-cover.js';

/** Older callback cards still need their cover on edits. Never apply it to a new run. */
export async function currentPanel(before: PlayView, view: () => PlayView,
  cover: (track: NonNullable<PlayView['current']>) => Promise<TrackPhoto | undefined>, queue = false) {
  const photo = !queue && before.current ? await cover(before.current).catch(() => undefined) : undefined;
  const after = view();
  if (before.run !== after.run || before.paused !== after.paused) return;
  return { view: after, photo };
}
