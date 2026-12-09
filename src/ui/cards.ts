import type { Operation, PlayView } from '../playback/rooms.js';
import { progressIcons, type EmojiPalette as Emoji, type Icon } from './emoji.js';
import { escape, quote as cite, table, title, buttonRow } from './layout.js';

import { linkedTrack, trackUrl, type TrackLabel } from './track-link.js';
import { runtimeReply, timeLabel as format } from './replies.js';
export function info(heading: string, description: string, ids: Emoji = {}) {
  const symbol: Icon = /update|deploy/i.test(heading) ? 'UPDATE' :
    /offline|unavailable|not completed|not restored|interrupted/i.test(heading) ? 'ERROR' :
    /wait|busy|one request/i.test(heading) ? 'WARN' : /online|ready/i.test(heading) ? 'OK' :
    /search|found/i.test(heading) ? 'SEARCH' : /settings|control/i.test(heading) ? 'SETTINGS' : 'INFO';
  const context = symbol === 'UPDATE' ? 'Music · Deployment' : symbol === 'ERROR' || symbol === 'WARN' ? 'Music · Check status' : 'Music · Command result';
  return runtimeReply(ids, heading, context, symbol, [['Details', description, symbol]]);
}
type Button = { text: string; icon: Icon; op: Operation | 'queue' | 'now'; style?: 'primary' | 'success' | 'danger' };
const buttons = (run: string, items: Button[], ids: Emoji) => buttonRow(items.map(item => ({
  text: item.text, icon: item.icon, style: item.style,
  symbol: { pause: 'Ⅱ', resume: '▶', skip: '»', stop: '■', queue: '≡', now: '♫' }[item.op], data: `vm:${run}:${item.op}`,
})), ids);
export function playerCard(v: PlayView, ids: Emoji = {}, queue = false) {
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
    const footer = v.pending.length > 10 ? '<p>Showing the first 10 queued tracks.</p>' :
      v.interrupted ? '<p>Use /reconnect or /skip to move on.</p>' : '';
    return state + cite('Upcoming tracks', ids) + entries + footer +
      (v.run ? buttons(v.run, [{ text: 'Now Playing', icon: 'MUSIC', op: 'now' }], ids) : '');
  }
  if (!first && v.interrupted) return title('Playback interrupted', ids, 'WARN') + cite('Use /reconnect to retry, or /skip to move on', ids, 'WARN') +
    table([['Track', linkedTrack(v.interrupted)], ['Position', format(v.elapsed)], ['Queued', String(v.pending.length)]], ids);
  if (!first && !v.pending.length) return runtimeReply(ids, 'Voice Chat idle', 'Music · This group', 'MUSIC',
    [['Player', v.failed ? 'Stopped unexpectedly' : 'Not playing', 'STATUS'], ['Upcoming', '0', 'QUEUE']], 'Use /play to request a track.');
  if (!first) return playerCard(v, ids, true);
  const watch = trackUrl(first);
  const total = first.seconds && first.seconds > 0 ? first.seconds : undefined;
  const time = total ? format(Math.min(v.elapsed, total)) + ' / ' + format(total) : format(v.elapsed);
  const progress = total ? '<p><b>' + progressIcons(v.elapsed / total * 10) + '</b>  ' + time + '</p>' :
    '<p><b>Elapsed</b>  ' + time + '</p>';
  return title(v.paused ? 'Playback paused' : 'Now Playing', ids) + cite(first.video ? 'VenomMusic · Video Chat' : 'VenomMusic · Voice Chat', ids) +
    '<p><b>' + linkedTrack(first) + '</b></p>' + progress +
    table([...(first.artist ? [['Artist', escape(first.artist)] as [string, string]] : []),
      ['Requested by', `<a href="tg://user?id=${first.requestedBy}">${escape(first.label)}</a>`],
      ['Up next', v.pending[0] ? linkedTrack(v.pending[0]) : 'Queue is empty'], ...(v.loop !== 'off' ? [['Loop', escape(v.loop)] as [string, string]] : []),
      ...(v.votes ? [['Skip votes', v.votes + ' / 3'] as [string, string]] : [])], ids) +
    (v.run ? buttons(v.run, [v.paused ? { text: 'Resume', icon: 'PLAY', op: 'resume', style: 'success' } :
      { text: 'Pause', icon: 'PAUSE', op: 'pause' }, { text: 'Skip', icon: 'SKIP', op: 'skip' },
    { text: 'End', icon: 'STOP', op: 'stop', style: 'danger' }], ids) +
    buttonRow([
      { text: 'Queue', icon: 'QUEUE', symbol: '≡', data: `vm:${v.run}:queue` },
      ...(watch ? [{ text: 'Open video', icon: 'PLAY' as const, symbol: '↗', url: watch }] : []),
    ], ids) : '');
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
    '<p>Your selection is available for two minutes.</p>';
}
export function browseCard(tracks: readonly { source: string; id: string; title: string }[], ids: Emoji) {
  if (!tracks.length) return info('No tracks found', 'Try /search with a different name or link.', ids);
  const rows = tracks.slice(0, 10).map((t, i) => [String(i + 1).padStart(2, '0'),
    linkedTrack(t)] as const);
  return title('Track results', ids, 'SEARCH') + cite('Preview in this chat · Play in a group Voice Chat', ids) + table(rows, ids, ['#', 'TRACK']) +
    '<p>In your group, send <code>/play</code> with the song name or link.</p>';
}
export function startupCard(bot: string | undefined, assistant: string | undefined,
  assistantOnline: boolean, ids: Emoji = {}) {
  const handle = (value: string | undefined) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value) ?
    `<a href="https://t.me/${value}">@${value}</a>` : 'No public username';
  return title('VenomMusic Next · Startup', ids) + cite('Bot and playback assistant', ids) +
    table([['Bot', 'Online · ' + handle(bot)], ['Assistant', assistantOnline ? 'Online · ' + handle(assistant) : 'Offline · local login required'],
      ['Chat access', 'All groups where the bot is a member'],
      ['Music', assistantOnline ? 'Voice Chat client ready' : 'Unavailable until the assistant logs in']], ids);
}

export { helpCard } from './menus.js';
