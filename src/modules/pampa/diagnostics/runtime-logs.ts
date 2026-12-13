// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { mediaFailureRows, playbackCommands, playbackSources, playbackFailureReasons, type MediaDiagnostic, type PlaybackTrace } from '../../../media/failure.js';
import { randomBytes } from 'node:crypto';
import { formatIst } from '../../../ui/clock.js';
import { DatabaseSync } from 'node:sqlite';
import { logFailure, redact } from '../../../log.js';
import type { View } from '../ui/cards.js';
import { describePackLog, type PackLog } from '../stickers/pack-logs.js';

const labels = {
  ready: 'Bot ready over MTProto', startup: 'Telegram startup failed', 'startup-notice': 'Startup notification failed',
  'art-config': 'Startup artwork configuration warning', 'update-config': 'Owner updater configuration rejected',
  'update-request': 'Owner requested an update', 'flood-wait': 'Telegram rate limit wait',
  dispatcher: 'Telegram update handler failed', callback: 'Button acknowledgement failed', moderation: 'Moderation action failed',
  greeting: 'Departure event failed', 'greeting-send': 'Departure message could not be sent',
  karma: 'Karma vote could not be recorded', 'karma-card': 'Karma card delivery failed',
  'moment-card': 'Moment approval card could not be edited', 'pack-card': 'Pack result card delivery failed',
  'faq-cleanup': 'FAQ expiry cleanup failed', 'rewind-cleanup': 'Rewind expiry cleanup failed',
  'rewind-tally': 'Rewind tally could not be recorded',
  'report-link': 'Logger setup could not verify Telegram access',
  'report-route': 'Report delivery blocked: logger unavailable or permissions missing',
  'music-group-command': 'Group /play or /ping reached the music handler',
  'group-ping-bare': 'Telegram delivered plain /ping in a group',
  'group-ping-addressed': 'Telegram delivered /ping@bot in a group',
  'group-play-bare': 'Telegram delivered plain /play in a group',
  'group-play-addressed': 'Telegram delivered /play@bot in a group',
  'group-ping-bare-reply': 'Plain /ping: Telegram confirmed a response',
  'group-ping-addressed-reply': '/ping@bot: Telegram confirmed a response',
  'group-play-bare-reply': 'Plain /play: Telegram confirmed a response',
  'group-play-addressed-reply': '/play@bot: Telegram confirmed a response',
  'group-command-bare': 'Telegram delivered a plain group command',
  'group-command-addressed': 'Telegram delivered an addressed group command',
  'group-command-fsub': 'Configured channel membership gate blocked a delivered group command',
  'group-command-membership': 'A stale update or missing bot membership blocked a music command',
  'group-command-tools-handler': 'A group command reached the Group Tools handler',
  'music-anonymous-sender': 'Music command used the group identity instead of a user account',
  'music-no-reply-target': 'Music reply had no live message to reply to',
  'music-reply-rejected': 'Telegram rejected a music command reply',
  'music-reply-unconfirmed': 'Music command reply delivery was not confirmed',
  'music-command-failed': 'Music command failed before it could complete',
  'report-send': 'Telegram did not confirm report logger delivery',
  'telegram-read-timeout': 'A Telegram lookup timed out before a command or callback could complete',
} as const;
type Event = keyof typeof labels;
type RuntimeEntry = { time: number; event: Event };
export function playbackTrace(command: PlaybackTrace['command'], source: PlaybackTrace['source']): PlaybackTrace {
  return { command, source, reference: 'VM-' + randomBytes(5).toString('hex').toUpperCase() };
}
type PlaybackFailure = { cause?: keyof typeof playbackFailureReasons; media?: MediaDiagnostic; reference?: string;
  trace?: PlaybackTrace; startedMs?: number };
type Entry = { time: number; text: string; section?: 'playback' };
type PlaybackDetail = { chatId?: number; userId?: number; songQuery?: string; resolvedTitle?: string };
type RecentPlaybackDetail = { expires: number; timer: ReturnType<typeof setTimeout>; value: PlaybackDetail };

const detailLifetime = 60 * 60 * 1000;
function safeSongText(raw: string | undefined): string | undefined {
  if (!raw || /:\/\/|(?:^|\s)(?:www\.|t\.me\/|youtu\.be\/)|\b[a-z0-9-]+\.[a-z]{2,}(?:[/?#]|\s|$)/i.test(raw)) return;
  const text = redact(raw, 160).replace(/@[a-z0-9_]+/gi, '[mention]')
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return text || undefined;
}
const commandSteps = {
  received: 'MTProto command received',
  'raw-update': 'Raw playback update observed',
  'parser-accepted': 'Playback command parser accepted',
  'raw-peer-unknown': 'Raw update did not include channel metadata',
  'raw-edit': 'Edit update; edits do not start playback',
  'raw-scheduled': 'Scheduled update; not a normal new message',
  'raw-other-bot': 'Command addressed to a different bot',
  'raw-invalid': 'Playback-like text rejected by command parser',
  'admission-busy': 'Another playback admission already held the group slot',
  music: 'Music handler', tools: 'Group Tools handler', owner: 'Owner handler',
  'fsub-blocked': 'Blocked by channel membership rule', 'membership-blocked': 'Blocked by stale update or bot membership',
  'sender-blocked': 'Sender not eligible', 'owner-only': 'Owner-only command', 'update-blocked': 'Update pending',
  'reply-sent': 'Telegram confirmed a reply', 'reply-edited': 'Telegram confirmed a result edit',
  'temporary-play-reply': 'Reply to temporary emoji confirmed',
  'temporary-play-fallback': 'Temporary emoji unavailable; trying ordinary reply targets',
  'reply-failed': 'Reply not confirmed', 'edit-failed': 'Result edit not confirmed',
  'role-read-failed': 'Telegram membership or permission check failed',
  'source-read-failed': 'Could not read the referenced Telegram message',
  'group-read-failed': 'Telegram group lookup failed',
  'lookup-start': 'Source lookup started',
  'lookup-done': 'Source lookup finished',
  'audio-started': 'Voice transport ready',
  'selection-picked': 'Requester selected a track',
  'call-lookup': 'Telegram Voice Chat lookup',
  'prepare-media': 'Media download and preparation',
  'voice-connect': 'Voice transport connect',
  'voice-retry': 'Voice retry wait and recheck',
  'handler-failed': 'Handler failed', 'playback-failed': 'Playback failed; see PLAYBACK FAILURES',
} as const;
type CommandStep = keyof typeof commandSteps;
const knownRpc = new Set(['CHAT_WRITE_FORBIDDEN', 'CHAT_ADMIN_REQUIRED', 'USER_BANNED_IN_CHANNEL', 'CHANNEL_PRIVATE',
  'PEER_ID_INVALID', 'MESSAGE_ID_INVALID', 'MSG_ID_INVALID', 'REPLY_MESSAGE_ID_INVALID', 'REPLY_TO_INVALID',
  'TOPIC_CLOSED', 'TOPIC_DELETED', 'MESSAGE_NOT_MODIFIED', 'MESSAGE_EDIT_TIME_EXPIRED', 'BUTTON_TYPE_INVALID',
  'ENTITY_BOUNDS_INVALID', 'SEND_AS_PEER_INVALID', 'RICH_MESSAGE_INVALID', 'BOT_METHOD_INVALID',
  'CUSTOM_EMOJI_INVALID', 'CUSTOM_EMOJI_NOT_ALLOWED', 'RICH_MESSAGE_CUSTOM_EMOJI_INVALID', 'RICH_MESSAGE_UNSUPPORTED',
  'RICH_MESSAGE_FORMAT_INVALID', 'PREMIUM_ACCOUNT_REQUIRED']);
const timedRpc = /^(?:FLOOD_(?:PREMIUM_)?WAIT|SLOWMODE_WAIT)(?:_\d{1,8})?$/;
function safeError(error: unknown) {
  const code = error && typeof error === 'object' && 'text' in error && typeof error.text === 'string' ? error.text : '';
  if (knownRpc.has(code) || timedRpc.test(code)) return code;
  if (error instanceof Error && (error.name === 'TimeoutError' || /^(Operation timed out\.|Telegram read timed out\.|MTProto (?:request )?timed out)$/i.test(error.message))) return 'Timeout';
  if (error instanceof Error && error.message === 'No live Telegram reply target remained.') {
    const { precheck, rejected } = error as Error & { precheck?: number; rejected?: number };
    return typeof precheck === 'number' && Number.isInteger(precheck) && precheck >= 0 && precheck <= 7 &&
      typeof rejected === 'number' && Number.isInteger(rejected) && rejected >= 0 && rejected <= 7
      ? 'No live reply target; mtcute precheck missing: ' + precheck + ', Telegram rejected: ' + rejected : 'No live reply target';
  }
  if (error instanceof Error && error.constructor.name === 'MtMessageNotFoundError') return 'mtcute precheck could not read the reply target';
  if (error instanceof Error && error.name === 'AbortError') return 'Cancelled or deadline reached';
  return error === undefined ? '' : 'Unclassified error';
}
const commandRef = /^GC-[A-F0-9]{12}$/;
const commandHeader = /^\/[a-z][a-z0-9_]{0,31} \((?:plain|addressed), (?:with arguments|no arguments)\)$/;
const commandMax = 150;
const commandAge = 2 * 86_400_000;
const maxRows = 50;
const maxAge = 7 * 86_400_000;
const known = (name: string): name is Event => Object.hasOwn(labels, name);
const validTime = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8.64e15;

export class RuntimeLogs {
  private readonly db: DatabaseSync;
  private lastCommandStorageWarning = -Infinity;
  // Never put private fields in SQLite or merge them into the regular export.
  private readonly details = new Map<string, RecentPlaybackDetail>();

  private warnCommandStorage() {
    const now = Date.now();
    if (now - this.lastCommandStorageWarning < 60_000) return;
    this.lastCommandStorageWarning = now;
    logFailure('diagnostics', 'Could not persist a group command trace', new Error('Command trace SQLite write failed.'));
  }
  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=1500; CREATE TABLE IF NOT EXISTS bot_diagnostics (
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, event TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS playback_diagnostics (
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, detail TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS group_command_traces (
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, ref TEXT NOT NULL UNIQUE,
      command TEXT NOT NULL, steps TEXT NOT NULL
    ) STRICT;`);
  }
  close() {
    for (const detail of this.details.values()) clearTimeout(detail.timer);
    this.details.clear();
    this.db.close();
  }
  write(event: Event, now = Date.now()) {
    if (!known(event) || !validTime(now)) return;
    try {
      // A rate limit or failing handler can repeat rapidly; retain distinct recent events.
      const last = this.db.prepare('SELECT ts FROM bot_diagnostics WHERE event=? ORDER BY seq DESC LIMIT 1').get(event) as
        { ts: number } | undefined;
      if (last && last.ts <= now && now - last.ts < (event === 'music-group-command' ? 300_000 : 30_000)) return;
      this.db.prepare('INSERT INTO bot_diagnostics(ts,event) VALUES(?,?)').run(now, event);
      this.db.prepare(`DELETE FROM bot_diagnostics WHERE ts < ? OR seq NOT IN
        (SELECT seq FROM bot_diagnostics ORDER BY seq DESC LIMIT ?)`).run(now - maxAge, maxRows);
    } catch { /* Diagnostics must not break a bot feature. */ }
  }
  writePlaybackFailure(failure: PlaybackFailure, now = Date.now()) {
    if (!validTime(now)) return;
    const reason = failure.cause && Object.hasOwn(playbackFailureReasons, failure.cause)
      ? playbackFailureReasons[failure.cause] : 'Playback request failed';
    const candidate = failure.trace?.reference ?? failure.reference;
    const reference = candidate && /^VM-[A-F0-9]{10}$/.test(candidate) ? candidate : undefined;
    const trace = failure.trace;
    const startedMs = failure.startedMs;
    const detail = ['Playback failed: ' + reason,
      ...(trace && playbackCommands.includes(trace.command) ? ['Command: ' + trace.command] : []),
      ...(trace && playbackSources.includes(trace.source) ? ['Input platform: ' + trace.source] : []),
      ...mediaFailureRows(failure.media).map(([label, value]) => label + ': ' + value),
      ...(typeof startedMs === 'number' && Number.isFinite(startedMs) && startedMs >= 0 && startedMs <= 600_000
        ? ['Startup elapsed: ' + (startedMs / 1000).toFixed(2) + ' s'] : []),
      ...(reference ? ['Ref: ' + reference] : []),
    ].join(' · ');
    try {
      this.db.prepare('INSERT INTO playback_diagnostics(ts,detail) VALUES(?,?)').run(now, detail);
      this.db.prepare(`DELETE FROM playback_diagnostics WHERE ts < ? OR seq NOT IN
        (SELECT seq FROM playback_diagnostics ORDER BY seq DESC LIMIT ?)`).run(now - maxAge, maxRows);
    } catch { /* Reporting is best effort and independent of Telegram delivery. */ }
  }
  beginCommand(ref: string, header: string, now = Date.now(), origin: 'dispatcher' | 'raw' = 'dispatcher') {
    if (!commandRef.test(ref) || !commandHeader.test(header) || !validTime(now)) return;
    try {
      this.db.prepare('INSERT INTO group_command_traces(ts,ref,command,steps) VALUES(?,?,?,?)')
        .run(now, ref, header, origin === 'raw' ? 'Raw playback trace opened' : commandSteps.received);
      this.db.prepare(`DELETE FROM group_command_traces WHERE ts < ? OR seq NOT IN
        (SELECT seq FROM group_command_traces ORDER BY seq DESC LIMIT ?)`).run(now - commandAge, commandMax);
    } catch { this.warnCommandStorage(); /* Never break dispatch. */ }
  }
  markCommand(ref: string, stage: CommandStep, elapsed: number, error?: unknown, stageMs?: number) {
    if (!commandRef.test(ref) || !Object.hasOwn(commandSteps, stage) || stage === 'received' ||
        !Number.isFinite(elapsed) || elapsed < 0 || elapsed > 600_000) return;
    const safe = safeError(error);
    const measured = typeof stageMs === 'number' && Number.isFinite(stageMs) && stageMs >= 0 && stageMs <= 600_000
      ? ' (' + Math.round(stageMs) + ' ms)' : '';
    const line = '\n+' + Math.round(elapsed) + ' ms: ' + commandSteps[stage] + measured + (safe ? ' (' + safe + ')' : '');
    try {
      this.db.prepare(`UPDATE group_command_traces SET steps = steps || ? WHERE ref = ? AND length(steps) + length(?) <= 1000 AND instr(steps, ?) = 0`)
        .run(line, ref, line, ': ' + commandSteps[stage]);
    } catch { this.warnCommandStorage(); /* Never break dispatch. */ }
  }
  rememberPlaybackDetail(ref: string, detail: PlaybackDetail, now = Date.now()): void {
    if (!commandRef.test(ref) || !validTime(now)) return;
    const chatId = Number.isSafeInteger(detail.chatId) && detail.chatId! < 0 ? detail.chatId : undefined;
    const userId = Number.isSafeInteger(detail.userId) && detail.userId! > 0 ? detail.userId : undefined;
    const songQuery = safeSongText(detail.songQuery);
    const resolvedTitle = safeSongText(detail.resolvedTitle);
    const next = { ...(chatId ? { chatId } : {}), ...(userId ? { userId } : {}),
      ...(songQuery ? { songQuery } : {}), ...(resolvedTitle ? { resolvedTitle } : {}) };
    const entry = this.details.get(ref);
    if (entry && entry.expires > now) {
      Object.assign(entry.value, next);
      return;
    }
    // Do not collect a detached title without identifying an actual group.
    if (!chatId) return;
    if (entry) clearTimeout(entry.timer);
    if (this.details.size >= commandMax) {
      const oldest = this.details.keys().next().value;
      if (oldest !== undefined) {
        clearTimeout(this.details.get(oldest)!.timer);
        this.details.delete(oldest);
      }
    }
    const value: RecentPlaybackDetail = {
      value: next, expires: now + detailLifetime,
      timer: setTimeout(() => this.details.delete(ref), detailLifetime).unref(),
    };
    this.details.set(ref, value);
  }
  retainedPrivatePlayback(now = Date.now()): Entry[] {
    return this.retainedCommands(now).flatMap(row => {
      if (row.time < now - detailLifetime || !/^\/v?play \(/.test(row.text)) return [];
      const [headline, ...steps] = row.text.split('\n');
      const ref = / · (GC-[A-F0-9]{12})$/.exec(headline!)?.[1];
      const saved = ref ? this.details.get(ref) : undefined;
      const d = saved && saved.expires > now ? saved.value : undefined;
      return [{ time: row.time, text: [
        headline,
        ...(d?.chatId ? ['Chat ID: ' + d.chatId] : []),
        ...(d?.userId ? ['Requester ID: ' + d.userId] : []),
        ...(d?.songQuery ? ['Song query: ' + d.songQuery] : []),
        ...(d?.resolvedTitle ? ['Matched track: ' + d.resolvedTitle] : []),
        ...steps,
      ].join('\n') }];
    });
  }
  retainedCommands(now = Date.now()): Entry[] {
    const rows = this.db.prepare('SELECT ts AS time, ref, command, steps FROM group_command_traces WHERE ts >= ? ORDER BY seq DESC LIMIT ?')
      .all(now - commandAge, commandMax) as { time: number; ref: string; command: string; steps: string }[];
    return rows.filter(row => validTime(row.time) && commandRef.test(row.ref) && commandHeader.test(row.command) && row.steps.length <= 1000)
      .map(row => ({ time: row.time, text: row.command + ' · ' + row.ref + '\n' + row.steps }));
  }
  retainedPlayback(now = Date.now()): Entry[] {
    const rows = this.db.prepare('SELECT ts AS time,detail FROM playback_diagnostics WHERE ts >= ? ORDER BY seq DESC LIMIT ?')
      .all(now - maxAge, maxRows) as { time: number; detail: string }[];
    return rows.filter(row => validTime(row.time) && row.detail.length <= 800)
      .map(row => ({ time: row.time, text: row.detail, section: 'playback' }));
  }
  retained(now = Date.now()): Entry[] {
    const rows = this.db.prepare('SELECT ts AS time,event FROM bot_diagnostics WHERE ts >= ? ORDER BY seq DESC LIMIT ?')
      .all(now - maxAge, maxRows) as RuntimeEntry[];
    return rows.filter(row => known(row.event) && validTime(row.time))
      .map(row => ({ time: row.time, text: labels[row.event] }));
  }
}

let sink: RuntimeLogs | undefined;
export function setRuntimeLogSink(logs?: RuntimeLogs) { sink = logs; }
export function reportDiagnostic(event: Event) { sink?.write(event); }
export type CommandTraceHandle = Readonly<{ ref: string; started: number }>;
const commandContexts = new WeakMap<object, CommandTraceHandle>();
export const captureCommandTrace = (raw: object) => commandContexts.get(raw);
export function beginCommandTrace(raw: object, word: string, addressed: boolean, hasArgs: boolean, origin: 'dispatcher' | 'raw' = 'dispatcher') {
  if (!sink || commandContexts.has(raw)) return;
  const ref = 'GC-' + randomBytes(6).toString('hex').toUpperCase();
  commandContexts.set(raw, { ref, started: performance.now() });
  sink.beginCommand(ref, '/' + word + ' (' + (addressed ? 'addressed' : 'plain') + ', ' + (hasArgs ? 'with arguments' : 'no arguments') + ')', Date.now(), origin);
}
export function markCapturedCommandTrace(entry: CommandTraceHandle | undefined, stage: CommandStep, error?: unknown, stageMs?: number) {
  if (entry) sink?.markCommand(entry.ref, stage, performance.now() - entry.started, error, stageMs);
}
export function markCommandTrace(raw: object, stage: CommandStep, error?: unknown) {
  markCapturedCommandTrace(captureCommandTrace(raw), stage, error);
}
export function rememberPlaybackDetail(raw: object, detail: PlaybackDetail): void {
  const entry = captureCommandTrace(raw);
  if (entry) {
    try { sink?.rememberPlaybackDetail(entry.ref, detail); }
    catch { /* Optional private details must not affect playback. */ }
  }
}
export function reportPlaybackFailure(failure: PlaybackFailure) { sink?.writePlaybackFailure(failure); }

export function diagnosticRequest(arg: string): 'file' | 'private' | number | undefined {
  const input = arg.trim().toLowerCase();
  if (!input || input === 'file') return 'file';
  if (input === 'private') return 'private';
  return /^(?:[1-9]|1[0-5])$/.test(input) ? Number(input) : undefined;
}

export function diagnosticEntries(runtime: Entry[], packs: readonly PackLog[], playback: Entry[] = []): Entry[] {
  return [...runtime, ...playback, ...packs.map(event => ({ time: event.time, text: 'Emoji pack: ' + describePackLog(event) }))]
    .sort((a, b) => b.time - a.time);
}

export function diagnosticsView(entries: readonly Entry[], status: 'ok' | 'usage' | 'unavailable' = 'ok'): View {
  const base: View = { title: 'Bot logs', icon: 'guide', iconEmoji: '🧾', quote: 'Owner-only diagnostics · IST' };
  if (status === 'usage') return { ...base, rows: [['Download report', '/logs file'], ['Latest events', '/logs 10 (1–15)'], ['Recent playback details', '/logs private']] };
  if (status === 'unavailable') return { ...base, featured: 'Could not read a diagnostic store.' };
  return { ...base, featured: entries.length ? undefined : 'No retained events yet.',
    columns: ['TIME (IST)', 'EVENT'], rows: entries.map(row => [formatIst(row.time), row.text]),
    lines: ['Use /logs file for the full retained diagnostics report.'] };
}

export function diagnosticsFile(entries: readonly Entry[], updaterStatus: string, now = Date.now(), commands: readonly Entry[] = []): Buffer {
  const playback = entries.filter(entry => entry.section === 'playback');
  const runtime = entries.filter(entry => entry.section !== 'playback');
  const routine = runtime.filter(row => row.text === labels.ready || row.text === labels['update-request']);
  const other = runtime.filter(row => !routine.includes(row));
  const lines = (values: readonly Entry[]) => values.map(row => `${formatIst(row.time)}  ${row.text}`);
  return Buffer.from([
    'Bot diagnostic report',
    `Exported: ${formatIst(now)}`,
    'Scope: playback failures, bot events and emoji-pack diagnostics (up to 50 each, last 7 days).',
    'No raw journal, message contents, Telegram IDs, paths, or credentials.',
    '', 'LATEST UPDATER STATUS', updaterStatus,
    '', 'PLAYBACK FAILURES (newest first, IST)',
    ...(playback.length ? playback.map((row, index) => {
      const [headline, ...details] = row.text.split(/ · (?=[^:·\n]{1,35}: )/);
      return [String(index + 1) + '. ' + formatIst(row.time) + '  ' + headline,
        ...details.map(detail => '   ' + detail)].join('\n');
    }).join('\n\n').split('\n') : ['No retained playback failures.']),
    '', 'GROUP COMMAND TRACE (newest first, IST · up to 150, last 2 days)',
    'Raw playback observations and parsed commands received by this process. No arguments, usernames or chat IDs are recorded.',
    ...(commands.length ? commands.map((row, i) => {
      const [headline, ...steps] = row.text.split('\n');
      return [String(i + 1) + '. ' + formatIst(row.time) + '  ' + headline, ...steps.map(step => '   ' + step)].join('\n');
    }).join('\n\n').split('\n') : ['No retained group command traces.']),
    '', 'OTHER EVENTS (newest first, IST)',
    ...(other.length ? lines(other) : ['No other retained events.']),
    '', 'RECENT STARTUPS AND UPDATES (IST)',
    ...(routine.length ? lines(routine.slice(0, 8)) : ['No recent startups or updates.']),
    '',
  ].join('\n'), 'utf8');
}

export function privatePlaybackFile(commands: readonly Entry[], now = Date.now()): Buffer {
  return Buffer.from([
    'Private playback troubleshooting · Owner DM only',
    'Exported: ' + formatIst(now),
    'Last hour, newest first. Private details are kept in process memory only and are lost on restart.',
    'Only playback commands are shown. Missing fields were unavailable or omitted for privacy.',
    '',
    ...(commands.length ? commands.map(({ time, text }, i) => (i + 1) + '. ' + formatIst(time) + '  ' +
      text.split('\n').join('\n   ')) : ['No recent playback traces.']),
    '',
  ].join('\n'), 'utf8');
}
