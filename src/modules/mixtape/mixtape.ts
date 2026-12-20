import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { RoomEvent } from '../../playback/rooms.js';
import type { EmojiPalette } from '../../ui/emoji.js';
import { buttonRow, escape, quote, table, title } from '../../ui/layout.js';
import { linkedTrack } from '../../ui/track-link.js';
import { timeLabel } from '../../ui/replies.js';

export type MixTrack = Readonly<{ id: string; source: 'api'; title: string; seconds?: number }>;
export type Mix = Readonly<{ code: string; name: string; tracks: readonly MixTrack[] }>;
type OfferContext = { chatId: number; actorId: number };
type ExactContext = OfferContext & { messageId: number };
type Ticket = OfferContext & { code: string; until: number; messageId?: number };
const maxTracks = 12;
const historyTtl = 24 * 60 * 60_000;
const shareTtl = 7 * 24 * 60 * 60_000;
const ticketTtl = 15 * 60_000;
const replayCooldown = 60_000;
const codes = /^[a-f0-9]{16}$/;
const videoId = /^[A-Za-z0-9_-]{11}$/;
const groupId = (v: number) => Number.isSafeInteger(v) && v < 0;
const positiveId = (v: number) => Number.isSafeInteger(v) && v > 0;
const newCode = () => randomBytes(8).toString('hex');
const cleanText = (text: string, max: number) =>
  Array.from(text.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
const cleanName = (name: string) =>
  cleanText(name.replace(/(?:https?:\/\/|tg:\/\/|www\.|\bt\.me\/)[^\s]+|@[A-Za-z0-9_]+/gi, ''), 64) || 'Voice Chat Mixtape';
function cleanTrack(value: unknown): MixTrack | undefined {
  if (!value || typeof value !== 'object') return;
  const { source, id, title, seconds } = value as Partial<MixTrack>;
  if (source !== 'api' || typeof id !== 'string' || !videoId.test(id) || typeof title !== 'string') return;
  const normalized = cleanText(title, 120);
  if (!normalized) return;
  return { source, id, title: normalized, ...(typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 && seconds <= 86400
    ? { seconds: Math.ceil(seconds) } : {}) };
}

export function parseMixCode(value: string) {
  const match = /^(?:mix_)?([a-f0-9]{16})$/i.exec(value.trim());
  return match?.[1]?.toLowerCase();
}

export class Mixtapes {
  private readonly db: DatabaseSync;
  private readonly tickets = new Map<string, Ticket>();
  private readonly replaying = new Map<string, number>();
  constructor(path = ':memory:', private readonly now = Date.now) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS mixtape (
          code TEXT PRIMARY KEY, name TEXT NOT NULL, tracks TEXT NOT NULL, expires INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS mixtape_expiry ON mixtape(expires);
        CREATE TABLE IF NOT EXISTS mixtape_recent (
          chat_id INTEGER NOT NULL, track_id TEXT NOT NULL, title TEXT NOT NULL,
          seconds INTEGER, played_at INTEGER NOT NULL, PRIMARY KEY (chat_id, track_id)
        );
        CREATE INDEX IF NOT EXISTS mixtape_recent_chat_time ON mixtape_recent(chat_id, played_at);
        CREATE INDEX IF NOT EXISTS mixtape_recent_time ON mixtape_recent(played_at);
      `);
      this.purgeRecent(this.now());
    } catch (error) { this.db.close(); throw error; }
  }
  private purgeRecent(now: number) {
    this.db.prepare('DELETE FROM mixtape_recent WHERE played_at < ?').run(now - historyTtl);
  }

  observe(event: RoomEvent) {
    if (event.phase !== 'started' || !groupId(event.chatId)) return;
    const track = cleanTrack(event.track);
    if (!track) return;
    const now = this.now();
    // Keep bounded recent history on this host across restarts. Only public track
    // metadata is stored here; no requester, chat name, or Telegram attachments.
    this.db.prepare('INSERT OR REPLACE INTO mixtape_recent VALUES (?, ?, ?, ?, ?)')
      .run(event.chatId, track.id, track.title, track.seconds ?? null, now);
    this.purgeRecent(now);
    this.db.prepare(`
      DELETE FROM mixtape_recent WHERE rowid IN (
        SELECT rowid FROM mixtape_recent WHERE chat_id = ?
        ORDER BY played_at DESC, rowid DESC LIMIT -1 OFFSET ?
      )`).run(event.chatId, maxTracks);
    this.db.prepare(`
      DELETE FROM mixtape_recent WHERE rowid IN (
        SELECT rowid FROM mixtape_recent ORDER BY played_at DESC, rowid DESC LIMIT -1 OFFSET ?
      )`).run(128 * maxTracks);
  }
  forget(chatId: number) {
    for (const [key, ticket] of this.tickets) if (ticket.chatId === chatId) this.tickets.delete(key);
    this.db.prepare('DELETE FROM mixtape_recent WHERE chat_id = ?').run(chatId);
  }
  create(chatId: number, name = ''): Mix | undefined {
    if (!groupId(chatId)) return;
    const now = this.now();
    this.purgeRecent(now);
    const rows = this.db.prepare(`
      SELECT track_id, title, seconds FROM mixtape_recent WHERE chat_id = ?
      ORDER BY played_at DESC, rowid DESC LIMIT ?`).all(chatId, maxTracks);
    const tracks = rows.reverse().flatMap(row =>
      cleanTrack({ source: 'api', id: row.track_id, title: row.title, seconds: row.seconds }) ?? []);
    if (!tracks.length) return;
    const mix = { code: newCode(), name: cleanName(name), tracks };
    this.db.prepare('DELETE FROM mixtape WHERE expires <= ?').run(now);
    this.db.prepare('INSERT INTO mixtape VALUES (?, ?, ?, ?)').run(mix.code, mix.name, JSON.stringify(tracks), now + shareTtl);
    this.db.exec('DELETE FROM mixtape WHERE code IN (SELECT code FROM mixtape ORDER BY expires DESC, rowid DESC LIMIT -1 OFFSET 256);');
    return mix;
  }
  get(code: string): Mix | undefined {
    if (!codes.test(code)) return;
    const row = this.db.prepare('SELECT name, tracks FROM mixtape WHERE code = ? AND expires > ?').get(code, this.now());
    if (!row || typeof row.name !== 'string' || typeof row.tracks !== 'string' || row.tracks.length > 12000) return;
    try {
      const values: unknown = JSON.parse(row.tracks);
      if (!Array.isArray(values) || !values.length || values.length > maxTracks) return;
      const tracks = values.map(cleanTrack);
      if (!tracks.every((track): track is MixTrack => !!track) || new Set(tracks.map(t => t.id)).size !== tracks.length) return;
      return { code, name: cleanName(row.name), tracks };
    } catch { return; }
  }
  offer(code: string, context: OfferContext) {
    if (!groupId(context.chatId) || !positiveId(context.actorId) || !this.get(code)) return;
    const now = this.now();
    for (const [key, item] of this.tickets) if (item.until <= now) this.tickets.delete(key);
    if (this.tickets.size >= 256) this.tickets.delete(this.tickets.keys().next().value!);
    const ticket = newCode();
    this.tickets.set(ticket, { ...context, code, until: now + ticketTtl });
    return ticket;
  }
  bind(ticket: string, messageId: number) {
    const item = this.tickets.get(ticket);
    if (item && item.messageId === undefined && positiveId(messageId)) item.messageId = messageId;
  }
  discard(ticket: string) { this.tickets.delete(ticket); }
  claim(data: string, context: ExactContext) {
    const key = /^vmmix:([a-f0-9]{16})$/.exec(data)?.[1];
    if (!key || !positiveId(context.messageId)) return;
    const item = this.tickets.get(key);
    const now = this.now();
    if (!item || item.until <= now || item.chatId !== context.chatId || item.actorId !== context.actorId ||
        item.messageId !== context.messageId) return;
    const mix = this.get(item.code);
    if (!mix) { this.tickets.delete(key); return; }
    const lease = context.chatId + ':' + item.code;
    for (const [active, expires] of this.replaying) if (expires <= now) this.replaying.delete(active);
    if (this.replaying.has(lease) || this.replaying.size >= 256) return;
    this.replaying.set(lease, Number.POSITIVE_INFINITY);
    let finished = false;
    return {
      mix,
      finish: (applied: boolean) => {
        if (finished) return;
        finished = true;
        if (applied) {
          this.tickets.delete(key);
          this.replaying.set(lease, this.now() + replayCooldown);
        } else this.replaying.delete(lease);
      },
    };
  }
  close() { this.db.close(); }
}

export function mixCard(mix: Mix, ids: EmojiPalette, options: { botUsername?: string; inGroup: boolean; ticket?: string }) {
  const duration = mix.tracks.reduce((sum, track) => sum + (track.seconds ?? 0), 0);
  const unknown = mix.tracks.some(track => track.seconds === undefined);
  const rows = mix.tracks.map((track, index) =>
    [String(index + 1).padStart(2, '0'), linkedTrack(track) + (track.seconds ? '<br/>' + timeLabel(track.seconds) : ''), 'MUSIC'] as const);
  const username = options.botUsername && /^[a-z][a-z0-9_]{2,31}$/i.test(options.botUsername) ? options.botUsername : undefined;
  const dm = username ? `https://t.me/${username}?start=mix_${mix.code}` : undefined;
  const share = username ? `https://t.me/${username}?startgroup=mix_${mix.code}` : undefined;
  return title('Voice Chat Mixtape', ids, 'MUSIC') + quote('Public setlist · Replay in any group', ids, 'QUEUE') +
    table([['Mix', escape(mix.name), 'MUSIC'], ['Tracks', String(mix.tracks.length), 'QUEUE'],
      ['Duration', duration ? (unknown ? '≥ ' : '') + timeLabel(duration) : 'Unknown', 'CLOCK'],
      ['Code', '<code>' + escape(mix.code) + '</code>', 'INFO']], ids) +
    quote('Track order', ids, 'QUEUE') + table(rows, ids, ['#', 'TRACK']) +
    (options.inGroup && options.ticket && codes.test(options.ticket)
      ? buttonRow([{ text: 'Play This Mix', icon: 'PLAY', style: 'success', data: 'vmmix:' + options.ticket }], ids) : '') +
    (share && dm ? buttonRow([{ text: 'Open in DM', icon: 'USER', url: dm }, { text: 'Open in Another Group', icon: 'GROUP', url: share }], ids) : '') +
    quote('Admins can replay the mix. The share code expires after 7 days.', ids, 'INFO');
}
