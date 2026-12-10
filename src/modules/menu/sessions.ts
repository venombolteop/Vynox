import { randomBytes } from 'node:crypto';
import { mayOpenMenuPage, validPage, type MenuPage } from '../../ui/menus.js';

type Session = { chat: number; actor: number; message?: number; until: number; busy?: boolean };
export class MenuSessions {
  private sessions = new Map<string, Session>();
  constructor(private readonly now = Date.now, private readonly max = 128, private readonly ttlMs = 20 * 60_000) {}
  open(chat: number, actor: number) {
    const now = this.now();
    for (const [key, item] of this.sessions) if (item.until <= now) this.sessions.delete(key);
    if (this.sessions.size >= this.max) this.sessions.delete(this.sessions.keys().next().value!);
    const token = randomBytes(8).toString('hex');
    this.sessions.set(token, { chat, actor, until: now + this.ttlMs });
    return token;
  }
  bind(token: string, message: number) {
    const item = this.sessions.get(token);
    if (item && item.message === undefined) item.message = message;
  }
  discard(token: string) { this.sessions.delete(token); }
  claim(data: string, context: { chat: number; actor: number; message: number; owner: boolean; privateStatus?: boolean }):
    { token: string; page: MenuPage; release(): void } | null {
    const match = /^vmnav:([a-f0-9]{16}):([a-z_]+)$/.exec(data);
    if (!match || !validPage(match[2]!)) return null;
    const token = match[1]!, page = match[2]!;
    const item = this.sessions.get(token);
    if (!item || item.busy || item.until <= this.now() || item.chat !== context.chat ||
        item.actor !== context.actor || item.message !== context.message || !mayOpenMenuPage(page, context)) return null;
    item.busy = true;
    return { token, page, release: () => { item.busy = false; } };
  }
}
