import { playbackMaxSeconds } from '../../media/limits.js';
import { logMediaFailure } from '../../media/failure.js';
import { type Message } from '@mtcute/node';
import { mayReadPrivateStatus } from '../../config/scope.js';
import { type Track } from '../../playback/rooms.js';
import { browseCard, info } from '../../ui/cards.js';
import { type BotClients } from '../clients.js';
import { type BotReplies } from '../replies.js';

export const isPreview = (cmd: string): cmd is 'play' | 'search' | 'playlist' | 'vplay' =>
  ['play', 'search', 'playlist', 'vplay'].includes(cmd);

export function createBrowseHandler(deps: {
  cfg: BotClients['cfg'];
  emoji: BotClients['emoji'];
  mediaState: BotClients['mediaState'];
  send: BotReplies['send'];
}) {
  const { cfg, emoji, mediaState, send } = deps;
  const previewing = new Set<number>();
  async function browse(m: Message, name: 'play' | 'search' | 'playlist' | 'vplay', args: string) {
    if (!args) { await send(m, info('Track preview', 'Try /search <song> or /playlist <YouTube link>. Playback runs in a group Voice Chat.', emoji)); return; }
    if (previewing.has(m.chat.id) || previewing.size >= 8) { await send(m, info('Search busy', 'Wait for the current preview to finish.', emoji)); return; }
    previewing.add(m.chat.id);
    try {
      let tracks: Track[];
      try {
        const ownerPreview = name === 'search' && mayReadPrivateStatus(m.chat, m.sender, cfg.ownerId);
        tracks = name === 'playlist' ? await mediaState.current.playlist(args) : (await (name === 'vplay' ? mediaState.current.videoCandidates(args) : mediaState.current.candidates(args, ownerPreview))).tracks;
        if (name === 'vplay') tracks = tracks.filter(t => t.source === 'api' && !!t.seconds && t.seconds <= playbackMaxSeconds);
      } catch (error) {
        logMediaFailure('Preview lookup failed', error, m.chat.id);
        const reason = error instanceof Error && /^(?:Give |Use |Media API|Local YouTube:|Spotify did not|Apple Music did not|SoundCloud did not|JioSaavn did not|Resso did not)/.test(error.message) ?
          error.message : 'The source did not return usable tracks. Try another name or link.';
        await send(m, info('Preview unavailable', reason, emoji));
        return;
      }
      await send(m, browseCard(tracks, emoji));
    } finally { previewing.delete(m.chat.id); }
  }
  return browse;
}
