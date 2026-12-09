// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { DatabaseSync } from 'node:sqlite';
import { decodeFilterPayload, type FilterPayload } from './filter-media.js';

export function readNoteKey(input: string): string | null {
  const key = input.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,31}$/.test(key) ? key : null;
}

export function shortText(input: string, max: number): string | null {
  const text = input.replace(/\r\n?/g, '\n').trim();
  if (!text || text.length > max || text.split('\n').length > 18 ||
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text)) return null;
  return text;
}

export type AfkRecord = Readonly<{ reason: string; since: number }>;

export const setupSettingKeys = ['karma.on', 'reports', 'goodbye'] as const;
export type SetupSetting = typeof setupSettingKeys[number];
export type SetupValue = Readonly<{ value: string | null; revision: number }>;
export type SetupSnapshot = Readonly<Record<SetupSetting, SetupValue>>;
export type SetupChange = Readonly<{ key: SetupSetting; before: SetupValue; next: string | null }>;

export class GroupState {
  private readonly db: DatabaseSync;
  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS notes (chat TEXT, key TEXT, text TEXT NOT NULL, PRIMARY KEY(chat,key));
      CREATE TABLE IF NOT EXISTS greetings (chat TEXT, kind TEXT, enabled INTEGER NOT NULL DEFAULT 0, text TEXT, PRIMARY KEY(chat,kind));
      CREATE TABLE IF NOT EXISTS warnings (id INTEGER PRIMARY KEY, chat TEXT NOT NULL, user TEXT NOT NULL, reason TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS warnings_chat_user ON warnings(chat,user,id);
      CREATE TABLE IF NOT EXISTS settings (chat TEXT, key TEXT, value TEXT NOT NULL, PRIMARY KEY(chat,key));
      CREATE TABLE IF NOT EXISTS locks (chat TEXT, lock TEXT, PRIMARY KEY(chat,lock));
      CREATE TABLE IF NOT EXISTS blacklist (chat TEXT, word TEXT, PRIMARY KEY(chat,word));
      CREATE TABLE IF NOT EXISTS filters (chat TEXT, trigger TEXT, reply TEXT NOT NULL, payload TEXT, PRIMARY KEY(chat,trigger));
      CREATE TABLE IF NOT EXISTS approvals (chat TEXT, user TEXT, PRIMARY KEY(chat,user));
      CREATE TABLE IF NOT EXISTS afk (chat TEXT, user TEXT, reason TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY(chat,user));
      CREATE TABLE IF NOT EXISTS karma (chat TEXT, user TEXT, value INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, PRIMARY KEY(chat,user));
      CREATE TABLE IF NOT EXISTS couple (chat TEXT PRIMARY KEY, date TEXT NOT NULL, names TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS setup_revisions (
        chat TEXT NOT NULL, key TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(chat,key)
      );
      CREATE TRIGGER IF NOT EXISTS pampa_setup_setting_insert AFTER INSERT ON settings
        WHEN NEW.key IN ('karma.on','reports') BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (NEW.chat, NEW.key)
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
      CREATE TRIGGER IF NOT EXISTS pampa_setup_setting_update AFTER UPDATE OF value ON settings
        WHEN NEW.key IN ('karma.on','reports') BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (NEW.chat, NEW.key)
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
      CREATE TRIGGER IF NOT EXISTS pampa_setup_setting_delete AFTER DELETE ON settings
        WHEN OLD.key IN ('karma.on','reports') BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (OLD.chat, OLD.key)
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
      CREATE TRIGGER IF NOT EXISTS pampa_setup_greeting_insert AFTER INSERT ON greetings
        WHEN NEW.kind='goodbye' AND NEW.enabled<>0 BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (NEW.chat, 'goodbye')
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
      CREATE TRIGGER IF NOT EXISTS pampa_setup_greeting_update AFTER UPDATE OF enabled ON greetings
        WHEN NEW.kind='goodbye' BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (NEW.chat, 'goodbye')
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
      CREATE TRIGGER IF NOT EXISTS pampa_setup_greeting_delete AFTER DELETE ON greetings
        WHEN OLD.kind='goodbye' AND OLD.enabled<>0 BEGIN
          INSERT INTO setup_revisions(chat,key) VALUES (OLD.chat, 'goodbye')
          ON CONFLICT(chat,key) DO UPDATE SET rev=rev+1;
        END;
    `);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (!this.db.prepare('PRAGMA table_info(filters)').all().some(column => column.name === 'payload')) {
        this.db.exec('ALTER TABLE filters ADD COLUMN payload TEXT');
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  close() { this.db.close(); }
  getNote(chat: number, key: string) {
    return this.db.prepare('SELECT text FROM notes WHERE chat=? AND key=?').get(String(chat), key)?.text as string | undefined;
  }
  listNotes(chat: number, page = 1) {
    return this.db.prepare('SELECT key FROM notes WHERE chat=? ORDER BY key LIMIT 11 OFFSET ?')
      .all(String(chat), (page - 1) * 10).map(row => String(row.key));
  }
  saveNote(chat: number, key: string, text: string) {
    return this.db.prepare(`
      INSERT INTO notes (chat,key,text) SELECT ?,?,?
      WHERE EXISTS (SELECT 1 FROM notes WHERE chat=? AND key=?) OR
        (SELECT count(*) FROM notes WHERE chat=?) < 100
      ON CONFLICT(chat,key) DO UPDATE SET text=excluded.text
    `).run(String(chat), key, text, String(chat), key, String(chat)).changes !== 0;
  }
  /** Add FAQ notes in one transaction without replacing any note or exceeding the cap. */
  importNotesWithoutOverwrite(chat: number, notes: readonly { key: string; text: string }[]) {
    if (!Number.isSafeInteger(chat) || chat >= 0 || notes.length < 1 || notes.length > 5 ||
        notes.some(note => readNoteKey(note.key) !== note.key || shortText(note.text, 1500) !== note.text) ||
        new Set(notes.map(note => note.key)).size !== notes.length) {
      throw new Error('Invalid FAQ notes');
    }

    const added: string[] = [];
    const conflicts: string[] = [];
    const full: string[] = [];
    const id = String(chat);
    const insert = this.db.prepare(`
      INSERT INTO notes(chat,key,text) VALUES (?,?,?) ON CONFLICT(chat,key) DO NOTHING
    `);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      let count = Number(this.db.prepare('SELECT count(*) AS n FROM notes WHERE chat=?').get(id)?.n ?? 0);
      for (const { key, text } of notes) {
        if (this.getNote(chat, key) !== undefined) conflicts.push(key);
        else if (count >= 100) full.push(key);
        else if (insert.run(id, key, text).changes === 1) {
          added.push(key);
          count++;
        } else conflicts.push(key);
      }
      this.db.exec('COMMIT');
      return { added, conflicts, full };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  clearNote(chat: number, key: string) {
    return this.db.prepare('DELETE FROM notes WHERE chat=? AND key=?').run(String(chat), key).changes !== 0;
  }
  greeting(chat: number, kind: 'goodbye') {
    const row = this.db.prepare('SELECT enabled,text FROM greetings WHERE chat=? AND kind=?').get(String(chat), kind);
    return { enabled: row?.enabled === 1, text: typeof row?.text === 'string' ? row.text : undefined };
  }
  setGreeting(chat: number, kind: 'goodbye', enabled: boolean) {
    this.db.prepare(`
      INSERT INTO greetings(chat,kind,enabled) VALUES (?,?,?)
      ON CONFLICT(chat,kind) DO UPDATE SET enabled=excluded.enabled
    `).run(String(chat), kind, Number(enabled));
  }
  setGreetingText(chat: number, kind: 'goodbye', text: string | null) {
    this.db.prepare(`
      INSERT INTO greetings(chat,kind,text) VALUES (?,?,?)
      ON CONFLICT(chat,kind) DO UPDATE SET text=excluded.text
    `).run(String(chat), kind, text);
  }
  addWarn(chat: number, user: number, reason: string) {
    return this.appendWarn(chat, user, reason).warnings;
  }
  appendWarn(chat: number, user: number, reason: string) {
    const result = this.db.prepare(`
      INSERT INTO warnings (chat,user,reason) SELECT ?,?,?
      WHERE (SELECT count(*) FROM warnings WHERE chat=? AND user=?) < 30
    `).run(String(chat), String(user), reason, String(chat), String(user));
    const key = Number(result.lastInsertRowid);
    return { warnings: this.warns(chat, user),
      warningId: result.changes && Number.isSafeInteger(key) && key > 0 ? key : null };
  }
  removeLastWarn(chat: number, user: number, id: number, total: number) {
    // All predicates and deletion are one SQL operation. Automatic warnings
    // added after the card was issued make the old button stale as well.
    return this.db.prepare(`
      DELETE FROM warnings WHERE id=? AND chat=? AND user=?
        AND id=(SELECT max(id) FROM warnings WHERE chat=? AND user=?)
        AND ?=(SELECT count(*) FROM warnings WHERE chat=? AND user=?)
    `).run(id, String(chat), String(user), String(chat), String(user),
      total, String(chat), String(user)).changes === 1;
  }
  warns(chat: number, user: number) {
    const db = this.db;
    const ids = [String(chat), String(user)] as const;
    return {
      total: Number(db.prepare('SELECT count(*) AS n FROM warnings WHERE chat=? AND user=?').get(...ids)?.n ?? 0),
      recent: db.prepare('SELECT reason FROM warnings WHERE chat=? AND user=? ORDER BY id DESC LIMIT 5')
        .all(...ids).map(row => String(row.reason)),
    };
  }
  clearWarns(chat: number, user: number) {
    return this.db.prepare('DELETE FROM warnings WHERE chat=? AND user=?').run(String(chat), String(user)).changes;
  }

  /** Per-chat scalar settings such as flood limits, modes and linked channels. */
  setting(chat: number, key: string) {
    const row = this.db.prepare('SELECT value FROM settings WHERE chat=? AND key=?').get(String(chat), key);
    return typeof row?.value === 'string' ? row.value : undefined;
  }
  setSetting(chat: number, key: string, value: string | null) {
    if (value === null) {
      this.db.prepare('DELETE FROM settings WHERE chat=? AND key=?').run(String(chat), key);
      return;
    }
    this.db.prepare(`
      INSERT INTO settings(chat,key,value) VALUES (?,?,?)
      ON CONFLICT(chat,key) DO UPDATE SET value=excluded.value
    `).run(String(chat), key, value);
  }

  setupSnapshot(chat: number): SetupSnapshot {
    const revisions = new Map(this.db.prepare('SELECT key,rev FROM setup_revisions WHERE chat=?')
      .all(String(chat)).map(row => [row.key, Number(row.rev)]));
    return {
      'karma.on': { value: this.setting(chat, 'karma.on') ?? null, revision: revisions.get('karma.on') ?? 0 },
      reports: { value: this.setting(chat, 'reports') ?? null, revision: revisions.get('reports') ?? 0 },
      goodbye: { value: this.greeting(chat, 'goodbye').enabled ? 'on' : null, revision: revisions.get('goodbye') ?? 0 },
    };
  }

  /** Compare every expected revision before writing any of the allowlisted settings. */
  compareSetupChanges(chat: number, changes: readonly SetupChange[]): SetupSnapshot | null {
    if (!Number.isSafeInteger(chat) || chat >= 0 || !changes.length ||
        new Set(changes.map(change => change.key)).size !== changes.length ||
        changes.some(change => !setupSettingKeys.includes(change.key) ||
          (change.next !== null && typeof change.next !== 'string') ||
          (change.key === 'goodbye' && change.next !== null && change.next !== 'on'))) return null;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.setupSnapshot(chat);
      if (!changes.every(({ key, before }) =>
        current[key].value === before.value && current[key].revision === before.revision)) {
        this.db.exec('ROLLBACK');
        return null;
      }
      for (const { key, next, before } of changes) {
        if (next === before.value) continue;
        if (key === 'goodbye') this.setGreeting(chat, 'goodbye', next === 'on');
        else this.setSetting(chat, key, next);
      }
      const after = this.setupSnapshot(chat);
      this.db.exec('COMMIT');
      return after;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  locks(chat: number) {
    return this.db.prepare('SELECT lock FROM locks WHERE chat=? ORDER BY lock')
      .all(String(chat)).map(row => String(row.lock));
  }
  isLocked(chat: number, lock: string) {
    return this.db.prepare('SELECT 1 AS hit FROM locks WHERE chat=? AND lock=?').get(String(chat), lock) !== undefined;
  }
  setLock(chat: number, lock: string, locked: boolean) {
    if (locked) {
      this.db.prepare('INSERT OR IGNORE INTO locks(chat,lock) VALUES (?,?)').run(String(chat), lock);
    } else {
      this.db.prepare('DELETE FROM locks WHERE chat=? AND lock=?').run(String(chat), lock);
    }
  }

  blacklist(chat: number) {
    return this.db.prepare('SELECT word FROM blacklist WHERE chat=? ORDER BY word')
      .all(String(chat)).map(row => String(row.word));
  }
  addBlacklist(chat: number, words: readonly string[]) {
    const statement = this.db.prepare('INSERT OR IGNORE INTO blacklist(chat,word) VALUES (?,?)');
    let added = 0;
    for (const word of words) added += Number(statement.run(String(chat), word).changes);
    return added;
  }
  removeBlacklist(chat: number, words: readonly string[]) {
    const statement = this.db.prepare('DELETE FROM blacklist WHERE chat=? AND word=?');
    let removed = 0;
    for (const word of words) removed += Number(statement.run(String(chat), word).changes);
    return removed;
  }

  getFilter(chat: number, trigger: string) {
    return this.db.prepare('SELECT reply FROM filters WHERE chat=? AND trigger=?')
      .get(String(chat), trigger)?.reply as string | undefined;
  }
  getFilterRecord(chat: number, trigger: string) {
    const row = this.db.prepare('SELECT reply,payload FROM filters WHERE chat=? AND trigger=?')
      .get(String(chat), trigger);
    if (!row || typeof row.reply !== 'string') return null;
    const payload = decodeFilterPayload(row.payload);
    return payload ? { reply: row.reply, ...payload } : null;
  }
  listFilters(chat: number) {
    return this.db.prepare('SELECT trigger FROM filters WHERE chat=? ORDER BY trigger')
      .all(String(chat)).map(row => String(row.trigger));
  }
  saveFilter(chat: number, trigger: string, reply: string, payload?: FilterPayload) {
    return this.db.prepare(`
      INSERT INTO filters(chat,trigger,reply,payload) SELECT ?,?,?,?
      WHERE EXISTS (SELECT 1 FROM filters WHERE chat=? AND trigger=?) OR
        (SELECT count(*) FROM filters WHERE chat=?) < 150
      ON CONFLICT(chat,trigger) DO UPDATE SET reply=excluded.reply,payload=excluded.payload
    `).run(String(chat), trigger, reply, payload ? JSON.stringify(payload) : null, String(chat), trigger, String(chat)).changes !== 0;
  }
  removeFilter(chat: number, trigger: string) {
    return this.db.prepare('DELETE FROM filters WHERE chat=? AND trigger=?')
      .run(String(chat), trigger).changes !== 0;
  }
  clearFilters(chat: number) {
    return this.db.prepare('DELETE FROM filters WHERE chat=?').run(String(chat)).changes;
  }

  isApproved(chat: number, user: number) {
    return this.db.prepare('SELECT 1 AS hit FROM approvals WHERE chat=? AND user=?')
      .get(String(chat), String(user)) !== undefined;
  }
  approve(chat: number, user: number) {
    return this.db.prepare('INSERT OR IGNORE INTO approvals(chat,user) VALUES (?,?)')
      .run(String(chat), String(user)).changes !== 0;
  }
  disapprove(chat: number, user: number) {
    return this.db.prepare('DELETE FROM approvals WHERE chat=? AND user=?')
      .run(String(chat), String(user)).changes !== 0;
  }
  approvedUsers(chat: number) {
    return this.db.prepare('SELECT user FROM approvals WHERE chat=? ORDER BY user')
      .all(String(chat)).map(row => Number(row.user));
  }
  clearApproved(chat: number) {
    return this.db.prepare('DELETE FROM approvals WHERE chat=?').run(String(chat)).changes;
  }

  setAfk(chat: number, user: number, reason: string, since = Date.now()) {
    this.db.prepare(`
      INSERT INTO afk(chat,user,reason,since) VALUES (?,?,?,?)
      ON CONFLICT(chat,user) DO UPDATE SET reason=excluded.reason, since=excluded.since
    `).run(String(chat), String(user), reason, since);
  }
  afk(chat: number, user: number): AfkRecord | undefined {
    const row = this.db.prepare('SELECT reason,since FROM afk WHERE chat=? AND user=?')
      .get(String(chat), String(user));
    return row ? { reason: String(row.reason), since: Number(row.since) } : undefined;
  }
  hasAfk(chat: number) {
    return this.db.prepare('SELECT 1 FROM afk WHERE chat=? LIMIT 1').get(String(chat)) !== undefined;
  }
  takeAfk(chat: number, user: number): AfkRecord | undefined {
    const row = this.db.prepare('DELETE FROM afk WHERE chat=? AND user=? RETURNING reason,since')
      .get(String(chat), String(user));
    return row ? { reason: String(row.reason), since: Number(row.since) } : undefined;
  }
  clearAfk(chat: number, user: number) {
    return this.db.prepare('DELETE FROM afk WHERE chat=? AND user=?')
      .run(String(chat), String(user)).changes !== 0;
  }

  /** Per-chat karma scores; names are refreshed on every bump. */
  karmaOn(chat: number) {
    return this.setting(chat, 'karma.on') === 'on';
  }
  setKarmaOn(chat: number, on: boolean) {
    this.setSetting(chat, 'karma.on', on ? 'on' : null);
  }
  karma(chat: number, user: number) {
    return Number(this.db.prepare('SELECT value FROM karma WHERE chat=? AND user=?')
      .get(String(chat), String(user))?.value ?? 0);
  }
  bumpKarma(chat: number, user: number, name: string, delta: number) {
    const next = Math.max(-9_999, Math.min(9_999, this.karma(chat, user) + delta));
    this.db.prepare(`
      INSERT INTO karma(chat,user,value,name) VALUES (?,?,?,?)
      ON CONFLICT(chat,user) DO UPDATE SET value=excluded.value, name=excluded.name
    `).run(String(chat), String(user), next, name.slice(0, 64));
    return next;
  }
  topKarma(chat: number, limit = 10) {
    return this.db.prepare('SELECT user, value, name FROM karma WHERE chat=? ORDER BY value DESC, user LIMIT ?')
      .all(String(chat), limit).map(row => ({
        user: Number(row.user), value: Number(row.value), name: String(row.name),
      }));
  }

  /** Daily couple pick; one record per chat, replaced when the UTC date changes. */
  couple(chat: number) {
    const row = this.db.prepare('SELECT date, names FROM couple WHERE chat=?').get(String(chat));
    if (!row) return undefined;
    try { return { date: String(row.date), names: JSON.parse(String(row.names)) as string[] }; }
    catch { return undefined; }
  }
  saveCouple(chat: number, date: string, names: readonly string[]) {
    this.db.prepare(`
      INSERT INTO couple(chat,date,names) VALUES (?,?,?)
      ON CONFLICT(chat) DO UPDATE SET date=excluded.date, names=excluded.names
    `).run(String(chat), date, JSON.stringify(names.slice(0, 2)));
  }

  /** Aggregate counts for /stats. */
  stats() {
    const count = (table: string) =>
      Number(this.db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n ?? 0);
    return {
      chats: Number(this.db.prepare('SELECT count(DISTINCT chat) AS n FROM notes').get()?.n ?? 0),
      notes: count('notes'),
      warnings: count('warnings'),
      filters: count('filters'),
      approvals: count('approvals'),
      karma: count('karma'),
      afk: count('afk'),
    };
  }
}
