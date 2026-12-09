import { DatabaseSync } from 'node:sqlite';

export type PlayMode = 'open' | 'admins';
export class Settings {
  private readonly db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS group_settings (chat INTEGER PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('open','admins'))) STRICT; CREATE TABLE IF NOT EXISTS playback_log_sharing (chat INTEGER PRIMARY KEY, destination INTEGER NOT NULL, approved_by INTEGER NOT NULL) STRICT");
  }
  mode(chat: number): PlayMode {
    const item = this.db.prepare('SELECT mode FROM group_settings WHERE chat=?').get(chat);
    // New groups can request playback until a verified admin changes the mode.
    return item?.mode === 'admins' ? 'admins' : 'open';
  }
  setMode(chat: number, mode: PlayMode) {
    if (!Number.isSafeInteger(chat) || chat >= 0 || !['open', 'admins'].includes(mode)) throw new Error('Invalid group setting.');
    this.db.prepare('INSERT INTO group_settings(chat, mode) VALUES(?, ?) ON CONFLICT(chat) DO UPDATE SET mode=excluded.mode').run(chat, mode);
  }
  logShareOwner(chat: number, destination: number): number | undefined {
    const row = this.db.prepare('SELECT approved_by FROM playback_log_sharing WHERE chat=? AND destination=?').get(chat, destination);
    return typeof row?.approved_by === 'number' ? row.approved_by : undefined;
  }
  setLogShare(chat: number, destination: number, owner?: number) {
    if (!Number.isSafeInteger(chat) || chat >= 0 || !Number.isSafeInteger(destination) || destination >= 0 ||
        (owner !== undefined && (!Number.isSafeInteger(owner) || owner <= 0))) throw new Error('Invalid log sharing setting.');
    if (owner === undefined) this.db.prepare('DELETE FROM playback_log_sharing WHERE chat=?').run(chat);
    else this.db.prepare('INSERT INTO playback_log_sharing(chat,destination,approved_by) VALUES(?,?,?) ' +
      'ON CONFLICT(chat) DO UPDATE SET destination=excluded.destination, approved_by=excluded.approved_by').run(chat, destination, owner);
  }
  close() { this.db.close(); }
}
