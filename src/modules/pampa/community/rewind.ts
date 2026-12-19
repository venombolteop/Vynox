// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { reportDiagnostic } from '../diagnostics/runtime-logs.js';
import { DatabaseSync } from 'node:sqlite';
import type { Chat, Message, TelegramClient } from '@mtcute/node';
import { profileMention, type View } from '../ui/cards.js';
import { chatMode } from '../ui/delivery.js';
import { mayManageRules } from './rules.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-rewind');

const dayMs = 86_400_000;
const windowDays = 7;
const retentionDays = 14;
const utcDay = (now: number) => Math.floor(now / dayMs);
const dateLabel = (day: number) => new Date(day * dayMs).toISOString().slice(0, 10);

type Member = Readonly<{ id: number; displayName: string }>;
type Spotlight = Member & { points: number };
type Recap = {
  period: string;
  boosts: number;
  dips: number;
  bestDay: { day: string; boosts: number } | null;
  received?: Spotlight;
  gave?: Spotlight;
};

export class RewindStore {
  private readonly db: DatabaseSync;
  private readonly pruneTimer: ReturnType<typeof setInterval>;
  private lastPruned?: number;

  constructor(filename: string, private readonly clock = Date.now) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;
      PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS rewind_enabled (chat INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS rewind_day (
        chat INTEGER NOT NULL REFERENCES rewind_enabled(chat) ON DELETE CASCADE,
        day INTEGER NOT NULL, boosts INTEGER NOT NULL, dips INTEGER NOT NULL, PRIMARY KEY(chat, day)
      );
      CREATE INDEX IF NOT EXISTS rewind_days_expiry ON rewind_day(day);
      CREATE TABLE IF NOT EXISTS rewind_member (
        chat INTEGER NOT NULL REFERENCES rewind_enabled(chat) ON DELETE CASCADE,
        day INTEGER NOT NULL, user INTEGER NOT NULL, name TEXT NOT NULL,
        received INTEGER NOT NULL, gave INTEGER NOT NULL, PRIMARY KEY(chat, day, user)
      );
      CREATE INDEX IF NOT EXISTS rewind_members_expiry ON rewind_member(day);
    `);
    this.prune(utcDay(this.clock()));
    this.pruneTimer = setInterval(() => {
      try { this.prune(utcDay(this.clock())); }
      catch (error) { reportDiagnostic('rewind-cleanup', error); }
    }, 60 * 60 * 1000);
    this.pruneTimer.unref();
  }

  close() {
    clearInterval(this.pruneTimer);
    this.db.close();
  }

  enabled(chatId: number) {
    return this.db.prepare('SELECT 1 FROM rewind_enabled WHERE chat=?').get(chatId) !== undefined;
  }

  setEnabled(chatId: number, enabled: boolean) {
    if (enabled) this.db.prepare('INSERT OR IGNORE INTO rewind_enabled (chat) VALUES (?)').run(chatId);
    else this.db.prepare('DELETE FROM rewind_enabled WHERE chat=?').run(chatId);
  }

  private prune(day: number) {
    if (this.lastPruned === day) return;
    const cutoff = day - retentionDays + 1;
    this.db.prepare('DELETE FROM rewind_day WHERE day < ?').run(cutoff);
    this.db.prepare('DELETE FROM rewind_member WHERE day < ?').run(cutoff);
    this.lastPruned = day;
  }

  /** Capture an opted-in score change only, never the message or member's session data. */
  record(chatId: number, voter: Member, target: Member, delta: 1 | -1) {
    if (!Number.isSafeInteger(chatId) || chatId >= 0 || (delta !== 1 && delta !== -1) || voter.id === target.id ||
        ![voter.id, target.id].every(id => Number.isSafeInteger(id) && id > 0) || !this.enabled(chatId)) return;
    const day = utcDay(this.clock());
    this.prune(day);
    const up = delta === 1;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      // Check again under the write lock so a concurrent opt-out never leaves new history.
      if (this.enabled(chatId)) {
        this.db.prepare(`
          INSERT INTO rewind_day (chat,day,boosts,dips) VALUES (?,?,?,?)
          ON CONFLICT(chat,day) DO UPDATE SET boosts=boosts+excluded.boosts, dips=dips+excluded.dips
        `).run(chatId, day, up ? 1 : 0, up ? 0 : 1);
        const tally = this.db.prepare(`
          INSERT INTO rewind_member (chat,day,user,name,received,gave) VALUES (?,?,?,?,?,?)
          ON CONFLICT(chat,day,user) DO UPDATE SET name=excluded.name,
            received=received+excluded.received, gave=gave+excluded.gave
        `);
        const name = (member: Member) => profileMention(member).label;
        tally.run(chatId, day, target.id, name(target), delta, 0);
        if (up) tally.run(chatId, day, voter.id, name(voter), 0, 1);
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  recap(chatId: number, share: boolean): Recap {
    const end = utcDay(this.clock());
    this.prune(end);
    const start = end - windowDays + 1;
    const dates = this.db.prepare(`
      SELECT day, boosts, dips FROM rewind_day WHERE chat=? AND day BETWEEN ? AND ?
      ORDER BY boosts DESC, day DESC
    `).all(chatId, start, end);
    const best = dates[0];
    const recap: Recap = {
      period: `${dateLabel(start)} → ${dateLabel(end)} · UTC`,
      boosts: dates.reduce((sum, row) => sum + Number(row.boosts), 0),
      dips: dates.reduce((sum, row) => sum + Number(row.dips), 0),
      bestDay: best && Number(best.boosts) > 0 ? { day: dateLabel(Number(best.day)), boosts: Number(best.boosts) } : null,
    };
    // Share cards never read identity rows. They can be rendered only from counts.
    if (share) return recap;
    const top = (field: 'received' | 'gave'): Spotlight | undefined => {
      const row = this.db.prepare(`
        WITH top_member AS (
          SELECT user, SUM(${field}) AS points, MAX(day) AS last_day
          FROM rewind_member WHERE chat=? AND day BETWEEN ? AND ?
          GROUP BY user HAVING SUM(${field}) > 0 ORDER BY points DESC, user ASC LIMIT 1
        )
        SELECT m.user, m.name, t.points FROM top_member t
        JOIN rewind_member m ON m.chat=? AND m.day=t.last_day AND m.user=t.user
      `).get(chatId, start, end, chatId);
      return row ? { id: Number(row.user), displayName: String(row.name), points: Number(row.points) } : undefined;
    };
    recap.received = top('received');
    recap.gave = top('gave');
    return recap;
  }
}

type Client = Pick<TelegramClient, 'getChatMember'>;
const notice = (summary: string): View => ({ title: 'Pampa Rewind', quote: 'Weekly group recap', featured: summary,
  icon: 'guide', iconEmoji: '⏪' });

export async function rewindCommand(tg: Client, store: RewindStore, chat: Chat, message: Message,
  args: string, botUsername?: string): Promise<View> {
  if (chat.type !== 'chat' || chatMode(chat) !== 'group') return notice('Use /rewind in a group.');
  const arg = args.trim().toLowerCase();
  if (arg === 'on' || arg === 'off') {
    const actor = message.sender;
    if (actor.type !== 'user' || actor.isBot || actor.isDeleted) return notice('Use your own admin account, not anonymous mode.');
    const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor.inputPeer }).catch(error => {
      log.debug('Rewind admin membership lookup failed', error);
      return null;
    });
    if (!mayManageRules(member?.status)) return notice('Only a verified group admin can change this.');
    store.setEnabled(chat.id, arg === 'on');
    return notice(arg === 'on'
      ? 'Rewind is on. New karma changes will count. No messages are saved and no recap is posted automatically.'
      : 'Rewind is off and its history was cleared. Existing karma scores were not changed.');
  }
  if (arg !== '' && arg !== 'share') return notice('Use /rewind or /rewind share. Admins: /rewind on or /rewind off.');
  if (!store.enabled(chat.id)) return notice('Rewind is off. A group admin can enable it with /rewind on.');

  const share = arg === 'share';
  const { period, boosts, dips, bestDay, received, gave } = store.recap(chat.id, share);
  const net = boosts - dips;
  const username = botUsername?.replace(/^@/, '');
  const milestone = boosts < 10 ? 10 : boosts < 25 ? 25 : boosts < 50 ? 50 : boosts < 100 ? 100 : (Math.floor(boosts / 100) + 1) * 100;
  const activity = bestDay ? `${bestDay.day} · ${bestDay.boosts} boost${bestDay.boosts === 1 ? '' : 's'}` : 'No boosts yet';
  const spotlight: View['rows'] = [
    ['Most karma gained', received ? profileMention(received) : 'No positive net score yet'],
    ...(received ? [['Net karma gained', `+${received.points}`] as const] : []),
    ['Most boosts given', gave ? profileMention(gave) : 'No boosts given yet'],
    ...(gave ? [['Boosts given', String(gave.points)] as const] : []),
  ];

  return {
    ...notice(boosts + dips === 0 ? 'No karma activity recorded in these seven UTC dates yet.' : `${boosts + dips} karma changes in this recap`),
    title: share ? 'Pampa Rewind · Share' : 'Pampa Rewind',
    quote: period,
    columns: ['METRIC', '7-DAY TOTAL'],
    rows: [
      ['📈 Karma boosts', String(boosts)], ['📉 Karma dips', String(dips)],
      ['⚡ Net change', `${net > 0 ? '+' : ''}${net}`], ['🔥 Best boost day', activity],
      ['🏆 Next milestone', `${boosts} / ${milestone} boosts`],
    ],
    detailSections: !share && boosts + dips > 0
      ? [{ title: 'Member spotlight', titleStyle: 'quote', iconEmoji: '💎', columns: ['SPOTLIGHT', 'RESULT'], rows: spotlight }]
      : undefined,
    noteLines: share
      ? ['No group or member names in this card. Telegram may still show its forwarding source.']
      : ['Use /rewind share for a card without group or member names.'],
    buttons: share && username && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(username)
      ? [[{ label: 'Add PampaRobot', url: `https://t.me/${username}?startgroup=true`, icon: 'guide', iconEmoji: '➕', style: 'success' }]]
      : undefined,
  };
}