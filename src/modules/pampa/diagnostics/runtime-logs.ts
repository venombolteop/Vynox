// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { DatabaseSync } from 'node:sqlite';
import type { View } from '../ui/cards.js';
import { describePackLog, type PackLog } from '../stickers/pack-logs.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa');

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
  'report-send': 'Telegram did not confirm report logger delivery',
} as const;
type Event = keyof typeof labels;
type RuntimeEntry = { time: number; event: Event };
type Entry = { time: number; text: string };
const maxRows = 50;
const maxAge = 7 * 86_400_000;
const known = (name: string): name is Event => Object.hasOwn(labels, name);
const validTime = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= 8.64e15;

export class RuntimeLogs {
  private readonly db: DatabaseSync;
  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA busy_timeout=1500; CREATE TABLE IF NOT EXISTS bot_diagnostics (
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, event TEXT NOT NULL
    ) STRICT;`);
  }
  close() { this.db.close(); }
  write(event: Event, now = Date.now()) {
    if (!known(event) || !validTime(now)) return;
    try {
      // A rate limit or failing handler can repeat rapidly; retain distinct recent events.
      const last = this.db.prepare('SELECT ts FROM bot_diagnostics WHERE event=? ORDER BY seq DESC LIMIT 1').get(event) as
        { ts: number } | undefined;
      if (last && last.ts <= now && now - last.ts < 30_000) return;
      this.db.prepare('INSERT INTO bot_diagnostics(ts,event) VALUES(?,?)').run(now, event);
      this.db.prepare(`DELETE FROM bot_diagnostics WHERE ts < ? OR seq NOT IN
        (SELECT seq FROM bot_diagnostics ORDER BY seq DESC LIMIT ?)`).run(now - maxAge, maxRows);
    } catch (error) {
      log.debug('Runtime diagnostic write failed', error);
    }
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
export function reportDiagnostic(event: Event, error?: unknown) {
  sink?.write(event);
  if (event === 'ready' || event === 'update-request') log.info(labels[event], error, { event });
  else if (event === 'moderation') log.error(labels[event], error, { event });
  else log.warn(labels[event], error, { event });
}

export function diagnosticRequest(arg: string): 'file' | number | undefined {
  const input = arg.trim().toLowerCase();
  if (!input || input === 'file') return 'file';
  return /^(?:[1-9]|1[0-5])$/.test(input) ? Number(input) : undefined;
}

export function diagnosticEntries(runtime: Entry[], packs: readonly PackLog[]): Entry[] {
  return [...runtime, ...packs.map(event => ({ time: event.time, text: 'Emoji pack: ' + describePackLog(event) }))]
    .sort((a, b) => b.time - a.time);
}

export function diagnosticsView(entries: readonly Entry[], status: 'ok' | 'usage' | 'unavailable' = 'ok'): View {
  const base: View = { title: 'PampaRobot logs', icon: 'guide', iconEmoji: '🧾', quote: 'Owner-only diagnostics · UTC' };
  if (status === 'usage') return { ...base, rows: [['Download report', '/logs file'], ['Latest events', '/logs 10 (1–15)']] };
  if (status === 'unavailable') return { ...base, featured: 'Could not read a diagnostic store.' };
  return { ...base, featured: entries.length ? undefined : 'No retained events yet.',
    columns: ['TIME (UTC)', 'EVENT'], rows: entries.map(row => [new Date(row.time).toISOString().slice(5, 19).replace('T', ' '), row.text]),
    lines: ['Use /logs file for the full retained diagnostics report.'] };
}

export function diagnosticsFile(entries: readonly Entry[], updaterStatus: string, now = Date.now()): Buffer {
  return Buffer.from([
    'VenomMusic Next diagnostic report',
    `Exported: ${new Date(now).toISOString()}`,
    'Scope: retained bot events and emoji-pack diagnostics (up to 50 each, last 7 days).',
    'No raw journal, message contents, IDs, paths, or credentials.',
    '', 'LATEST UPDATER STATUS', updaterStatus,
    '', 'EVENTS (newest first, UTC)',
    ...(entries.length ? entries.map(row => `${new Date(row.time).toISOString()}  ${row.text}`) : ['No retained events.']),
    '',
  ].join('\n'), 'utf8');
}
