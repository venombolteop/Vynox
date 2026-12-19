import type { EmojiPalette } from '../../ui/emoji.js';
import type { Media } from '../../media/provider.js';
import type { PlayView } from '../../playback/rooms.js';
import { info, lyricsCard } from '../../ui/cards.js';
import { createLogger } from '../../logger.js';

const log = createLogger('lyrics');

export async function currentLyrics(media: Pick<Media, 'lyrics'>, view: PlayView, emoji: EmojiPalette) {
  if (!view.current) {
    log.debug('Lyrics requested without an active track');
    return info('Lyrics', 'Start a track first.', emoji);
  }
  const lyrics = await media.lyrics(view.current);
  if (!lyrics) {
    log.debug('No lyrics returned for the active track', undefined, { source: view.current.source });
    return info('Lyrics', 'No lyrics were found for this track.', emoji);
  }
  return lyricsCard(view.current.title, lyrics, emoji);
}
