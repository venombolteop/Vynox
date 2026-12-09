import type { EmojiPalette } from '../../ui/emoji.js';
import type { Media } from '../../media/provider.js';
import type { PlayView } from '../../playback/rooms.js';
import { info, lyricsCard } from '../../ui/cards.js';

export async function currentLyrics(media: Pick<Media, 'lyrics'>, view: PlayView, emoji: EmojiPalette) {
  if (!view.current) return info('Lyrics', 'Start a track first.', emoji);
  const lyrics = await media.lyrics(view.current);
  return lyrics ? lyricsCard(view.current.title, lyrics, emoji) : info('Lyrics', 'No lyrics were found for this track.', emoji);
}
