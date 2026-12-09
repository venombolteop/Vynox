import { DatabaseSync } from 'node:sqlite';

export type PlayMode = 'open' | 'admins';
export class Settings {
  private readonly db: DatabaseSync;
  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec("PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS group_settings (chat INTEGER PRIMARY KEY, mode TEXT NOT NULL CHECK(mode IN ('open','admins'))) STRICT");
  }
  mode(chat: number): PlayMode {
    const item = this.db.prepare('SELECT mode FROM group_settings WHERE chat=?').get(chat);
    // Default stays compatible, but commands only run in the operator's allowlisted groups.
    return item?.mode === 'admins' ? 'admins' : 'open';
  }
  setMode(chat: number, mode: PlayMode) {
    if (!Number.isSafeInteger(chat) || chat >= 0 || !['open', 'admins'].includes(mode)) throw new Error('Invalid group setting.');
    this.db.prepare('INSERT INTO group_settings(chat, mode) VALUES(?, ?) ON CONFLICT(chat) DO UPDATE SET mode=excluded.mode').run(chat, mode);
  }
  close() { this.db.close(); }
}
