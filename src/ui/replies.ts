import { linkedTrack, type TrackLabel } from './track-link.js';
import type { PlayView } from '../playback/rooms.js';
import type { EmojiPalette, Icon } from './emoji.js';
import { escape, quote, table, title } from './layout.js';

type Field = readonly [string, string | TrackLabel, Icon?];
export const timeLabel = (seconds: number) => {
  const n = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
};
const asMarkup = (rows: readonly Field[]) => rows.map(([label, value, icon]) => [label, typeof value === 'string' ? escape(value) : linkedTrack(value), icon] as const);
const note = (value?: string) => value ? '<aside><i>' + escape(value) + '</i></aside>' : '';
export function runtimeReply(ids: EmojiPalette, heading: string, context: string, symbol: Icon,
  rows: readonly Field[], next?: string) {
  return title(heading, ids, symbol) + quote(context, ids) +
    (rows.length ? table(asMarkup(rows), ids, ['DETAIL', 'RESULT']) : '') + note(next);
}

export function botHealth(ids: EmojiPalette, assistant: boolean, uptime: number, context = 'Music · Connection') {
  return runtimeReply(ids, 'Bot online', context, 'OK', [
    ['Telegram', 'Connected via MTProto', 'OK'],
    ['Assistant', assistant ? 'Online' : 'Offline', assistant ? 'OK' : 'WARN'],
    ['Uptime', timeLabel(uptime), 'CLOCK'],
  ], assistant ? undefined : 'Playback needs the assistant. See /status.');
}

export function requestMode(ids: EmojiPalette, mode: 'admins' | 'open', changed: boolean) {
  return runtimeReply(ids, changed ? 'Play mode updated' : 'Playback settings', 'Music · Group requests', 'SETTINGS', [
    ['Mode', mode === 'admins' ? 'Admins only' : 'Open to members', 'GROUP'],
    ['Applies to', 'New song and playlist requests in this group', 'MUSIC'],
    ['Saved', 'Persists after restart', 'OK'],
  ], 'Admins can switch with /playmode open or /playmode admins.');
}

const loopLabel = { off: 'Off', track: 'Current track', queue: 'Entire queue' } as const;
export function loopStatus(ids: EmojiPalette, view: PlayView, invalid = false) {
  return runtimeReply(ids, invalid ? 'Choose a loop mode' : 'Current loop mode', 'Music · Queue control', 'UPDATE',
    [['Mode', loopLabel[view.loop], 'UPDATE'], ['Upcoming', String(view.pending.length), 'QUEUE']],
    'Use /loop off, /loop track or /loop queue.');
}

const actionTitles = {
  pause: 'Playback paused', resume: 'Playback resumed', skip: 'Track skipped', end: 'Music ended',
  seek: 'Position updated', reconnect: 'Playback restored', loop: 'Loop mode updated',
  shuffle: 'Queue shuffled', remove: 'Queue item removed', clearqueue: 'Upcoming queue cleared',
} as const;
type PlayerAction = keyof typeof actionTitles;
export function actionReceipt(ids: EmojiPalette, action: PlayerAction, view: PlayView, detail?: string) {
  const active = view.current ?? view.interrupted;
  const actionIcon = action === 'pause' ? 'PAUSE' : action === 'end' ? 'STOP' : action === 'seek' ? 'CLOCK' :
    ['shuffle','remove','clearqueue','loop'].includes(action) ? 'QUEUE' : 'PLAY';
  const state = view.current ? view.paused ? 'Paused' : 'Playing' : view.interrupted ? 'Interrupted' : 'Idle';
  const rows: Field[] = [];
  if (active) {
    rows.push(['Track', active, 'MUSIC']);
    if (action === 'pause' || action === 'resume' || action === 'seek' || action === 'reconnect')
      rows.push(['Position', timeLabel(view.elapsed), 'CLOCK']);
  }
  rows.push(['Player', state, state === 'Interrupted' ? 'WARN' : 'STATUS']);
  if (action === 'loop') rows.push(['Loop', loopLabel[view.loop], 'UPDATE']);
  if (action === 'remove' && detail) rows.push(['Removed position', detail, 'QUEUE']);
  rows.push(['Upcoming', String(view.pending.length), 'QUEUE']);
  return runtimeReply(ids, actionTitles[action], 'Music · ' + (['loop','shuffle','remove','clearqueue'].includes(action) ? 'Queue control' : 'Playback control'),
    actionIcon, rows, action === 'end' ? 'This group’s music queue is cleared. The Telegram Voice Chat stays open.' :
      state === 'Interrupted' ? 'Use /reconnect to retry, or /skip to move on.' : undefined);
}

export function voteReceipt(ids: EmojiPalette, track: string | TrackLabel, count: number, skipped: boolean) {
  return runtimeReply(ids, skipped ? 'Skip vote passed' : 'Skip vote recorded', 'Music · Group vote', 'VOTES',
    [['Track', track, 'MUSIC'], ['Unique votes', count + ' / 3', 'VOTES']],
    skipped ? 'The player moved past this track.' : 'Each member can vote once per track.');
}
