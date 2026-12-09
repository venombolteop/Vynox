import type { Operation, PlayView } from '../playback/rooms.js';
import { progressIcons, type EmojiPalette as Emoji, type Icon } from './emoji.js';
import { escape, quote as cite, table, title, buttonRow } from './layout.js';

const format = (seconds: number) => {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
};
export function info(heading: string, description: string, ids: Emoji = {}) {
  const symbol: Icon = /update|reconnect/i.test(heading) ? 'UPDATE' :
    /offline|unavailable|not completed|interrupted/i.test(heading) ? 'ERROR' :
    /wait|busy|one request/i.test(heading) ? 'WARN' : /online|ready/i.test(heading) ? 'OK' :
    /search|found/i.test(heading) ? 'SEARCH' : /settings|control/i.test(heading) ? 'SETTINGS' : 'INFO';
  return title(heading, ids, symbol) + cite(description, ids);
}
type Button = { text: string; icon: Icon; op: Operation | 'queue' | 'now'; style?: 'primary' | 'success' | 'danger' };
const buttons = (run: string, items: Button[], ids: Emoji) => buttonRow(items.map(item => ({
  text: item.text, icon: item.icon, style: item.style,
  symbol: { pause: 'Ⅱ', resume: '▶', skip: '»', stop: '■', queue: '≡', now: '♫' }[item.op], data: `vm:${run}:${item.op}`,
})), ids);
export function playerCard(v: PlayView, ids: Emoji = {}, queue = false) {
  if (!v.current && v.interrupted) return title('Playback interrupted', ids, 'WARN') + cite('Use /reconnect to retry, or /skip to move on', ids, 'WARN') +
    table([['Track', escape(v.interrupted.title)], ['Position', format(v.elapsed)], ['Queued', String(v.pending.length)]], ids);
  if (!v.current && !v.pending.length) return info('Voice Chat', v.failed ? 'Playback stopped unexpectedly.' : 'Not playing. Use /play to queue audio.', ids);
  const first = v.current;
  if (queue || !first) return title('Play queue', ids, 'QUEUE') + cite(first ? 'Now playing · ' + first.title : 'Playback stopped · queued tracks remain', ids) +
    table(v.pending.length ? v.pending.slice(0, 10).map((t, i) => [String(i + 1).padStart(2, '0'), escape(t.title)]) : [['Queue', 'Empty']], ids) +
    (v.run ? buttons(v.run, [{ text: 'Now Playing', icon: 'MUSIC', op: 'now' }], ids) : '');
  const total = first.seconds && first.seconds > 0 ? first.seconds : undefined;
  const time = total ? format(Math.min(v.elapsed, total)) + ' / ' + format(total) : format(v.elapsed);
  const progress = total ? '<p><b>' + progressIcons(v.elapsed / total * 10) + '</b>  ' + time + '</p>' :
    '<p><b>Elapsed</b>  ' + time + '</p>';
  return title(v.paused ? 'Playback paused' : 'Now Playing', ids) + cite(first.video ? 'VenomMusic · Video Chat' : 'VenomMusic · Voice Chat', ids) +
    '<p><b>' + escape(first.title.slice(0, 160)) + '</b></p>' + progress +
    table([...(first.artist ? [['Artist', escape(first.artist)] as [string, string]] : []),
      ['Requested by', `<a href="tg://user?id=${first.requestedBy}">${escape(first.label)}</a>`],
      ['Up next', escape(v.pending[0]?.title ?? 'Queue is empty')], ...(v.loop !== 'off' ? [['Loop', escape(v.loop)] as [string, string]] : []),
      ...(v.votes ? [['Skip votes', v.votes + ' / 3'] as [string, string]] : [])], ids) +
    (v.run ? buttons(v.run, [v.paused ? { text: 'Resume', icon: 'PLAY', op: 'resume', style: 'success' } :
      { text: 'Pause', icon: 'PAUSE', op: 'pause' }, { text: 'Skip', icon: 'SKIP', op: 'skip' },
    { text: 'Stop', icon: 'STOP', op: 'stop', style: 'danger' }], ids) +
    buttons(v.run, [{ text: 'Queue', icon: 'QUEUE', op: 'queue' }], ids) : '');
}
export function lyricsCard(name: string, body: string, ids: Emoji) {
  return title('Lyrics', ids, 'LYRICS') + cite(name, ids) + '<p>' + escape(body).replaceAll('\n', '<br/>') + '</p>';
}

export function searchCard(tracks: { title: string; artist?: string; seconds?: number }[], token: string, ids: Emoji, requested?: string) {
  if (!tracks.length) return info('Search', 'No playable matches found.', ids);
  return title('Search results', ids, 'SEARCH') + cite(requested ? requested + ' · Pick a YouTube match to play' : 'Pick a track to add to the group queue', ids) +
    table(tracks.map((t, i) => [String(i + 1), escape([t.title, t.artist, t.seconds && format(t.seconds)].filter(Boolean).join(' · '))]), ids) +
    buttonRow(tracks.map((_, i) => ({ text: String(i + 1), icon: 'PLAY', data: `vmselect:${token}:${i}` })), ids);
}
export function browseCard(tracks: readonly { source: string; id: string; title: string }[], ids: Emoji) {
  if (!tracks.length) return info('No tracks found', 'Try /search with a different name or link.', ids);
  const rows = tracks.slice(0, 10).map((t, i) => [String(i + 1).padStart(2, '0'),
    t.source === 'api' && /^[a-zA-Z0-9_-]{11}$/.test(t.id) ?
      '<a href="https://www.youtube.com/watch?v=' + t.id + '">' + escape(t.title) + '</a>' : escape(t.title)] as const);
  return title('Track results', ids, 'SEARCH') + cite('Preview in this chat · Play in a group Voice Chat', ids) + table(rows, ids, ['#', 'TRACK']) +
    '<p>In your group, send <code>/play</code> with the song name or link.</p>';
}
export function startupCard(bot: string | undefined, assistant: string | undefined,
  assistantOnline: boolean, restricted: boolean, ids: Emoji = {}) {
  const handle = (value: string | undefined) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value) ?
    `<a href="https://t.me/${value}">@${value}</a>` : 'No public username';
  return title('VenomMusic Next · Startup', ids) + cite('Bot and playback assistant', ids) +
    table([['Bot', 'Online · ' + handle(bot)], ['Assistant', assistantOnline ? 'Online · ' + handle(assistant) : 'Offline · local login required'],
      ['Chat access', restricted ? 'Only configured groups' : 'All groups where the bot is a member'],
      ['Music', assistantOnline ? 'Voice Chat client ready' : 'Unavailable until the assistant logs in']], ids);
}

export { helpCard } from './menus.js';
