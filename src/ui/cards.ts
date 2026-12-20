import type { Operation, PlayView } from '../playback/rooms.js';
import { progressIcons, type EmojiPalette as Emoji, type EmojiLookup, type Icon } from './emoji.js';
import { escape, quote as cite, table, title, buttonRow } from './layout.js';

import { displayName, type StartupIdentity } from './startup-card.js';
import { linkedTrack, type TrackLabel } from './track-link.js';
import { runtimeReply, timeLabel as format } from './replies.js';
export function info(heading: string, description: string, ids: Emoji = {}) {
  const symbol: Icon = /update|deploy/i.test(heading) ? 'UPDATE' :
    /offline|unavailable|not completed|not restored|interrupted/i.test(heading) ? 'ERROR' :
    /wait|busy|one request/i.test(heading) ? 'WARN' : /online|ready/i.test(heading) ? 'OK' :
    /search|found/i.test(heading) ? 'SEARCH' : /settings|control/i.test(heading) ? 'SETTINGS' : 'INFO';
  const context = symbol === 'UPDATE' ? 'Music · Deployment' : symbol === 'ERROR' || symbol === 'WARN' ? 'Music · Check status' : 'Music · Command result';
  return runtimeReply(ids, heading, context, symbol, [['Details', description, symbol]]);
}
export function playerTiming(v: Pick<PlayView, 'current' | 'elapsed' | 'paused'>) {
  const duration = v.current?.seconds;
  const total = typeof duration === 'number' && Number.isFinite(duration) && duration > 0 ? duration : undefined;
  const elapsed = Number.isFinite(v.elapsed) ? Math.max(0, v.elapsed) : 0;
  const played = format(total ? Math.min(elapsed, total) : elapsed);
  return {
    label: total ? played + ' ' + progressIcons(elapsed / total * 10) + ' ' + format(total) : played + ' elapsed',
    notice: (v.paused ? 'Paused · ' : 'Playing · ') + played + (total ? ' / ' + format(total) : ' elapsed'),
  };
}

type Button = { text: string; icon: Icon; op: Operation | 'queue' | 'now'; style?: 'primary' | 'success' | 'danger' };
const buttons = (run: string, items: Button[], ids: Emoji) => buttonRow(items.map(item => ({
  text: item.text, icon: item.icon, style: item.style,
  symbol: { pause: 'Ⅱ', resume: '▶', skip: '»', stop: '■', queue: '≡', now: '♫' }[item.op], data: `vm:${run}:${item.op}`,
})), ids);
export function playerCard(v: PlayView, ids: Emoji = {}, queue = false,
  bot?: Pick<StartupIdentity, 'id' | 'displayName'>, emojiFor?: EmojiLookup) {
  const first = v.current;
  if (queue) {
    const active = first ?? v.interrupted;
    const status = first ? v.paused ? 'Paused' : 'Playing' : v.interrupted ? 'Interrupted' : 'Idle';
    const state = runtimeReply(ids, 'Play queue', 'Music · This group', 'QUEUE', [
      ['Player', status, first || !v.interrupted ? 'STATUS' : 'WARN'],
      ...(active ? [['Track', active, 'MUSIC'] as const] : []),
      ['Upcoming', String(v.pending.length), 'QUEUE'],
    ]);
    const entries = table(v.pending.length ? v.pending.slice(0, 10).map((t, i) => [
      String(i + 1).padStart(2, '0'),
      '<b>' + linkedTrack(t) + '</b>' + (t.artist || t.seconds ? '<br/>' + escape([t.artist, t.seconds ? format(t.seconds) : null].filter(Boolean).join(' · ')) : ''),
    ]) : [['Queue', 'Empty']], ids, ['#', 'UP NEXT']);
    const footer = v.pending.length > 10 ? cite('Showing the first 10 queued tracks.', ids, 'QUEUE') :
      v.interrupted ? cite('Use /reconnect or /skip to move on.', ids, 'HELP') : '';
    return state + cite('Upcoming tracks', ids) + entries + footer +
      (v.run ? buttons(v.run, [{ text: 'Now Playing', icon: 'MUSIC', op: 'now' }], ids) : '');
  }
  if (!first && v.interrupted) return title('Playback interrupted', ids, 'WARN') + cite('Use /reconnect to retry, or /skip to move on', ids, 'WARN') +
    table([['Track', linkedTrack(v.interrupted)], ['Position', format(v.elapsed)], ['Queued', String(v.pending.length)]], ids);
  if (!first && !v.pending.length) return runtimeReply(ids, 'Voice Chat idle', 'Music · This group', 'MUSIC',
    [['Player', v.failed ? 'Stopped unexpectedly' : 'Not playing', 'STATUS'], ['Upcoming', '0', 'QUEUE']], 'Use /play to request a track.');
  if (!first) return playerCard(v, ids, true);
  const mode = first.video ? 'Video Chat' : 'Voice Chat';
  const identity = bot ? '<aside><i>' + displayName(bot, emojiFor) + ' · ' + mode + '</i></aside>' :
    cite('Music · ' + mode, ids);
  return title(v.paused ? 'Playback paused' : 'Now Playing', ids) + identity +
    table([['Title', linkedTrack(first), 'MUSIC'], ...(first.artist ? [['Artist', escape(first.artist)] as [string, string]] : []),
      ['Requested by', `<a href="tg://user?id=${first.requestedBy}">${escape(first.label)}</a>`],
      ['Up next', v.pending[0] ? linkedTrack(v.pending[0]) : 'Queue is empty'], ...(v.loop !== 'off' ? [['Loop', escape(v.loop)] as [string, string]] : []),
      ...(v.votes ? [['Skip votes', v.votes + ' / 3'] as [string, string]] : [])], ids) +
    (v.run ? buttonRow([{ text: playerTiming(v).label, icon: 'CLOCK', data: `vm:${v.run}:progress` }], ids) +
      buttons(v.run, [v.paused ? { text: 'Resume', icon: 'PLAY', op: 'resume', style: 'success' } :
      { text: 'Pause', icon: 'PAUSE', op: 'pause' }, { text: 'Skip', icon: 'SKIP', op: 'skip' },
    { text: 'End', icon: 'STOP', op: 'stop', style: 'danger' }], ids) +
    buttons(v.run, [{ text: 'Queue', icon: 'QUEUE', op: 'queue' }], ids) : '');
}
export function lyricsCard(name: string | TrackLabel, body: string, ids: Emoji) {
  return title('Lyrics', ids, 'LYRICS') + cite('Music · Current track', ids) +
    table([['Track', typeof name === 'string' ? escape(name) : linkedTrack(name), 'MUSIC']], ids) +
    body.split(/\n{2,}/).filter(Boolean).map(verse => '<p>' + escape(verse).replaceAll('\n', '<br/>') + '</p>').join('');
}

export function searchCard(tracks: (TrackLabel & { artist?: string; seconds?: number })[], token: string, ids: Emoji, requested?: string) {
  if (!tracks.length) return info('Search', 'No playable matches found.', ids);
  return title('Search results', ids, 'SEARCH') + cite(requested ? 'Pick a YouTube match to play' : 'Pick a track to add to the group queue', ids) +
    (requested ? '<p><b>' + escape(requested) + '</b></p>' : '') +
    table(tracks.slice(0, 5).map((t, i) => [String(i + 1).padStart(2, '0'), '<b>' + linkedTrack(t) + '</b>' +
      (t.artist || t.seconds ? '<br/>' + escape([t.artist, t.seconds ? format(t.seconds) : null].filter(Boolean).join(' · ')) : '')]),
    ids, ['#', 'TRACK']) +
    buttonRow(tracks.slice(0, 5).map((_, i) => ({ text: String(i + 1), icon: 'PLAY', data: `vmselect:${token}:${i}` })), ids) +
    cite('Your selection is available for two minutes.', ids, 'CLOCK');
}
export function browseCard(tracks: readonly { source: string; id: string; title: string }[], ids: Emoji) {
  if (!tracks.length) return info('No tracks found', 'Try /search with a different name or link.', ids);
  const rows = tracks.slice(0, 10).map((t, i) => [String(i + 1).padStart(2, '0'),
    linkedTrack(t)] as const);
  return title('Track results', ids, 'SEARCH') + cite('Preview in this chat · Play in a group Voice Chat', ids) + table(rows, ids, ['#', 'TRACK']) +
    cite('In your group, send /play with the song name or link.', ids, 'HELP');
}
export { helpCard } from './menus.js';
