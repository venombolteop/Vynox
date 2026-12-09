import type { Operation, PlayView } from '../playback/rooms.js';
import { premiumIcon as icon, type EmojiPalette as Emoji, type Icon } from './emoji.js';

const escape = (str: unknown) => String(str).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const cite = (value: string) => `<aside><i>${escape(value)}</i></aside>`;
const rowIcons: Readonly<Record<string, Icon>> = {
  'Progress': 'CLOCK', 'Position': 'CLOCK', 'Requested by': 'USER', 'Up next': 'QUEUE', 'Queue': 'QUEUE',
  'Queued': 'QUEUE', 'Loop': 'UPDATE', 'Skip votes': 'VOTES', 'Recovery': 'UPDATE', 'Lyrics': 'LYRICS',
};
const table = (rows: [string, string][], ids: Emoji = {}) => '<table bordered striped compact><tr><th>DETAIL</th><th>VALUE</th></tr>' +
  rows.map(([key, value]) => `<tr><td>${icon(Object.hasOwn(rowIcons, key) ? rowIcons[key]! : 'MUSIC', ids)} <b>${escape(key)}</b></td><td>${value}</td></tr>`).join('') + '</table>';
const format = (n: number) => Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
const title = (text: string, ids: Emoji, kind: Icon = 'MUSIC') => `<h4>${icon(kind, ids)} ${escape(text)}</h4>`;
export const info = (heading: string, description: string, ids: Emoji = {}) => title(heading, ids, /update/i.test(heading) ? 'UPDATE' : 'MUSIC') + cite(description);
type Button = { text: string; icon: Icon; op: Operation | 'queue' | 'now'; style?: 'primary' | 'success' | 'danger' };
const buttons = (run: string, items: Button[], ids: Emoji) => '<tg-button-row align="center">' + items.map(item =>
  `<tg-button type="callback_data" style="${item.style ?? 'primary'}" data="vm:${run}:${item.op}">${icon(item.icon, ids)} ${escape(item.text)}</tg-button>`).join('') + '</tg-button-row>';
export function playerCard(v: PlayView, ids: Emoji = {}, queue = false) {
  if (!v.current && v.interrupted) return title('Playback interrupted', ids) + cite('Use /reconnect to retry, or /skip to move on') +
    table([['Track', escape(v.interrupted.title)], ['Position', format(v.elapsed)], ['Queued', String(v.pending.length)]], ids);
  if (!v.current && !v.pending.length) return info('Voice Chat', v.failed ? 'Playback stopped unexpectedly.' : 'Not playing. Use /play to queue audio.', ids);
  const first = v.current;
  if (queue || !first) return title('Play queue', ids) + cite(first ? 'Now playing · ' + first.title : 'Playback stopped · queued tracks remain') +
    table(v.pending.length ? v.pending.slice(0, 10).map((t, i) => [String(i + 1).padStart(2, '0'), escape(t.title)]) : [['Queue', 'Empty']], ids) +
    (v.run ? buttons(v.run, [{ text: 'Now Playing', icon: 'MUSIC', op: 'now' }], ids) : '');
  const complete = first.seconds && Math.max(0, Math.min(10, Math.round(v.elapsed / first.seconds * 10)));
  const progress = complete === undefined ? format(v.elapsed) : `${format(Math.min(v.elapsed, first.seconds!))} ${'▰'.repeat(complete)}${'▱'.repeat(10 - complete)} ${format(first.seconds!)}`;
  return title(v.paused ? 'Playback paused' : 'Now Playing', ids) + cite(first.video ? 'VenomMusic · Video Chat' : 'VenomMusic · Voice Chat') +
    table([['Track', escape(first.title)], ...(first.artist ? [['Artist', escape(first.artist)] as [string, string]] : []),
      ['Progress', escape(progress)], ['Requested by', `<a href="tg://user?id=${first.requestedBy}">${escape(first.label)}</a>`],
      ['Up next', escape(v.pending[0]?.title ?? 'Queue is empty')], ...(v.loop !== 'off' ? [['Loop', escape(v.loop)] as [string, string]] : []),
      ...(v.votes ? [['Skip votes', v.votes + ' / 3'] as [string, string]] : [])], ids) +
    (v.run ? buttons(v.run, [v.paused ? { text: 'Resume', icon: 'PLAY', op: 'resume', style: 'success' } :
      { text: 'Pause', icon: 'PAUSE', op: 'pause' }, { text: 'Skip', icon: 'SKIP', op: 'skip' },
    { text: 'Stop', icon: 'STOP', op: 'stop', style: 'danger' }], ids) +
    buttons(v.run, [{ text: 'Queue', icon: 'QUEUE', op: 'queue' }], ids) : '');
}
export function lyricsCard(name: string, body: string, ids: Emoji) {
  return title('Lyrics', ids, 'LYRICS') + cite(name) + '<p>' + escape(body).replaceAll('\n', '<br/>') + '</p>';
}

export function searchCard(tracks: { title: string; artist?: string; seconds?: number }[], token: string, ids: Emoji, requested?: string) {
  if (!tracks.length) return info('Search', 'No playable matches found.', ids);
  return title('Search results', ids) + cite(requested ? requested + ' · Pick a YouTube match to play' : 'Pick a track to add to the group queue') +
    table(tracks.map((t, i) => [String(i + 1), escape([t.title, t.artist, t.seconds && format(t.seconds)].filter(Boolean).join(' · '))]), ids) +
    '<tg-button-row align="center">' + tracks.map((_, i) =>
      `<tg-button type="callback_data" style="primary" data="vmselect:${token}:${i}">${icon('PLAY', ids)} ${i + 1}</tg-button>`).join('') + '</tg-button-row>';
}
export const helpCard = (ids: Emoji) => title('VenomMusic Next', ids) + cite('Telegram Voice Chat · test build') +
  table([['Start', '/play &lt;song or link&gt; · /vplay &lt;clip&gt;'], ['Find', '/search &lt;song&gt;'], ['Playlist', '/playlist &lt;YouTube list&gt;'],
    ['Player', '/now · /queue · /status'], ['Controls', '/pause · /resume · /skip · /stop'], ['Queue tools', '/shuffle · /remove · /clearqueue · /loop'], ['Recovery', '/seek · /reconnect'],
    ['Skip vote', '/voteskip'], ['Lyrics', '/lyrics'], ['Group settings', '/settings · /playmode']], ids) +
  cite('Admins and the current track requester can control playback.');

export function startupCard(bot: string | undefined, assistant: string | undefined,
  assistantOnline: boolean, restricted: boolean, ids: Emoji = {}) {
  const handle = (value: string | undefined) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value) ?
    `<a href="https://t.me/${value}">@${value}</a>` : 'No public username';
  return title('VenomMusic Next · Startup', ids) + cite('Bot and playback assistant') +
    table([['Bot', 'Online · ' + handle(bot)], ['Assistant', assistantOnline ? 'Online · ' + handle(assistant) : 'Offline · local login required'],
      ['Chat access', restricted ? 'Only configured groups' : 'All groups where the bot is a member'],
      ['Music', assistantOnline ? 'Voice Chat client ready' : 'Unavailable until the assistant logs in']], ids);
}
