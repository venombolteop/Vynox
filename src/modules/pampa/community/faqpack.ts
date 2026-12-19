// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { reportDiagnostic } from '../diagnostics/runtime-logs.js';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { Chat, Message, TelegramClient, User } from '@mtcute/node';
import { escapeHtml, type View } from '../ui/cards.js';
import { chatMode } from '../ui/delivery.js';
import { readNoteKey, shortText, type GroupState } from './group-state.js';
import { mayManageRules } from './rules.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-faq');

export const FAQ_CALLBACK_PREFIX = 'pampa:faq:';
const MAX_NOTES = 5;
const MAX_NOTE_LENGTH = 420;
const MAX_PREVIEW_TEXT = 1600;
const PACK_TTL = 7 * 86_400_000;
const PREVIEW_TTL = 3 * 60_000;
const MAX_PENDING = 192;
const SOURCE_LIMIT = 5;
const GLOBAL_LIMIT = 256;

type Client = Pick<TelegramClient, 'getChatMember'>;
type Note = Readonly<{ key: string; text: string }>;
type Pending = Readonly<{ actor: number; chat: number; expires: number } & (
  | { kind: 'export'; notes: readonly Note[] }
  | { kind: 'import' | 'revoke'; digest: string }
)>;
type Draft = Omit<Extract<Pending, { kind: 'export' }>, 'expires'> | Omit<Extract<Pending, { kind: 'import' | 'revoke' }>, 'expires'>;
type Pack = Readonly<{ notes: readonly Note[]; source: string; expires: number }>;
type Result = { view?: View; toast?: string };
const codePattern = /^FAQ-([A-Za-z0-9_-]{24})$/;
const digestOf = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

function notice(featured: string, rest: Partial<View> = {}): View {
  return { title: 'FAQ packs', quote: 'Share selected group notes', icon: 'guide', iconEmoji: '📚', featured, ...rest };
}

function eligible(notes: readonly Note[]): boolean {
  return notes.length > 0 && notes.length <= MAX_NOTES &&
    new Set(notes.map(note => note.key)).size === notes.length &&
    notes.reduce((total, note) => total + note.text.length, 0) <= MAX_PREVIEW_TEXT &&
    notes.every(note => readNoteKey(note.key) === note.key && shortText(note.text, MAX_NOTE_LENGTH) === note.text &&
      !/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/u.test(note.text));
}

function decode(payload: unknown): readonly Note[] | undefined {
  if (typeof payload !== 'string' || payload.length > 12_000) return;
  try {
    const notes: unknown = JSON.parse(payload);
    if (!Array.isArray(notes) || !notes.every(note => note && typeof note.key === 'string' && typeof note.text === 'string')) return;
    if (eligible(notes)) return notes;
  } catch (error) {
    log.debug('Stored FAQ payload could not be decoded', error);
  }
}

async function authorized(tg: Client, chat: Chat, actor: Message['sender']): Promise<boolean> {
  if (chatMode(chat) !== 'group' || !Number.isSafeInteger(chat.id) || chat.id >= 0 || actor.type !== 'user' ||
      actor.isBot || actor.isDeleted || !Number.isSafeInteger(actor.id) || actor.id <= 0) return false;
  const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor }).catch(error => {
    log.debug('FAQ admin membership lookup failed', error);
    return null;
  });
  return mayManageRules(member?.status) && !member?.permissions?.anonymous;
}

/** Use exact escaped copy, including line breaks; never splice note text into button or link markup. */
function previewRows(notes: readonly Note[], exists: (key: string) => boolean = () => false): View['rawRows'] {
  return notes.map(({ key, text }) => [escapeHtml('#' + key + (exists(key) ? ' · exists, skip' : '')),
    escapeHtml(text).replaceAll('\n', '<br>')]);
}

export class FaqPacks {
  private readonly db: DatabaseSync;
  private readonly pending = new Map<string, Pending>();
  private readonly pruneTimer: ReturnType<typeof setInterval>;

  constructor(private readonly state: GroupState, filename: string, private readonly now = Date.now) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`
      PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON;
      CREATE TABLE IF NOT EXISTS faq_packs (
        digest TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        expires INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS faq_packs_expires ON faq_packs(expires);
      CREATE INDEX IF NOT EXISTS faq_packs_source ON faq_packs(source,expires);
    `);
    this.prune();
    this.pruneTimer = setInterval(() => {
      try { this.prune(); }
      catch (error) { reportDiagnostic('faq-cleanup', error); }
    }, 60 * 60_000);
    this.pruneTimer.unref();
  }

  close() {
    clearInterval(this.pruneTimer);
    this.pending.clear();
    this.db.close();
  }

  private prune() {
    const now = this.now();
    for (const [token, draft] of this.pending) {
      if (draft.expires <= now) this.pending.delete(token);
    }
    this.db.prepare('DELETE FROM faq_packs WHERE expires<=?').run(now);
  }

  private remember(draft: Draft) {
    for (const [token, item] of this.pending) {
      if (item.expires <= this.now() || (item.actor === draft.actor && item.chat === draft.chat)) this.pending.delete(token);
    }
    if (this.pending.size >= MAX_PENDING) {
      const oldest = this.pending.keys().next().value;
      if (oldest !== undefined) this.pending.delete(oldest);
    }
    const token = randomBytes(12).toString('base64url');
    this.pending.set(token, { ...draft, expires: this.now() + PREVIEW_TTL });
    return FAQ_CALLBACK_PREFIX + token;
  }

  private read(digest: string): Pack | undefined {
    const item = this.db.prepare('SELECT source,expires,payload FROM faq_packs WHERE digest=? AND expires>?')
      .get(digest, this.now());
    const notes = decode(item?.payload);
    if (notes && item && typeof item.source === 'string' && typeof item.expires === 'number') {
      return { notes, source: item.source, expires: item.expires };
    }
  }

  private publish(chat: number, notes: readonly Note[]) {
    const code = 'FAQ-' + randomBytes(18).toString('base64url');
    const now = this.now();
    const result = this.db.prepare(`
      INSERT INTO faq_packs(digest,source,expires,payload)
      SELECT ?,?,?,?
      WHERE (SELECT count(*) FROM faq_packs WHERE source=? AND expires>?) < ?
        AND (SELECT count(*) FROM faq_packs WHERE expires>?) < ?
    `).run(digestOf(code), String(chat), now + PACK_TTL, JSON.stringify(notes), String(chat), now, SOURCE_LIMIT, now, GLOBAL_LIMIT);
    return result.changes === 1 ? code : undefined;
  }

  async command(tg: Client, chat: Chat, message: Message, args: string): Promise<View> {
    const actor = message.sender;
    if (!await authorized(tg, chat, actor)) return notice('Only a named group admin can use FAQ packs.');
    const [action, ...values] = args.trim().split(/\s+/u);
    if (action === 'export') {
      if (chat.hasContentProtection) return notice('FAQ packs cannot be exported from a protected group.');
      const keys = values.map(value => readNoteKey(value.replace(/^#/u, '')));
      if (!keys.length || keys.length > MAX_NOTES || new Set(keys).size !== keys.length || keys.some(key => key === null)) {
        return notice('Choose 1–5 different saved notes: /faqpack export rules faq');
      }
      const notes = keys.flatMap(key => {
        if (!key) return [];
        const text = this.state.getNote(chat.id, key);
        return text === undefined ? [] : [{ key, text }];
      });
      if (notes.length !== keys.length) return notice('One or more of those text notes are missing. Use /notes to check the names.');
      if (!eligible(notes)) return notice('Choose shorter plain-text notes: up to 420 characters each and 1,600 total.');
      const callback = this.remember({ kind: 'export', chat: chat.id, actor: actor.id, notes });
      return notice('Publish only FAQs that can be shared outside this group.', {
        quote: 'Export preview · nothing shared yet', columns: ['NOTE', 'EXACT TEXT'], rawRows: previewRows(notes),
        noteLines: ['Anyone with the code can copy this text into a group they administer for seven days.',
          'The code will be visible in this chat. It will not include other notes, settings, or group details.'],
        buttons: [[{ label: 'Publish FAQ pack', iconEmoji: '📦', style: 'success', callback }]],
      });
    }

    if (action === 'import' || action === 'revoke') {
      const code = values.length === 1 && values[0] && codePattern.test(values[0]) ? values[0] : null;
      if (!code) return notice(`Use /faqpack ${action} followed by the exact pack code.`);
      const digest = digestOf(code);
      const pack = this.read(digest);
      if (!pack || (action === 'revoke' && pack.source !== String(chat.id))) {
        return notice('No accessible pack found. Check whether the code has expired or been revoked.');
      }
      const callback = this.remember({ kind: action, chat: chat.id, actor: actor.id, digest });
      if (action === 'revoke') {
        return notice('Revoke this code so it cannot be imported again?', {
          quote: 'Revoke preview', noteLines: ['This does not erase notes that were already imported.'],
          buttons: [[{ label: 'Revoke code', iconEmoji: '🛑', style: 'danger', callback }]],
        });
      }
      return notice('Review the notes before copying them into this group.', {
        quote: 'Import preview · nothing copied yet', columns: ['NOTE', 'EXACT TEXT'],
        rawRows: previewRows(pack.notes, key => this.state.getNote(chat.id, key) !== undefined),
        noteLines: ['Existing notes are never overwritten. Names that already exist are skipped.'],
        buttons: [[{ label: 'Import new notes', iconEmoji: '📥', style: 'success', callback }]],
      });
    }
    return notice('Share only the public FAQ notes you choose.', {
      rows: [['Preview export', '/faqpack export rules faq'], ['Preview import', '/faqpack import <code>'],
        ['Revoke from source chat', '/faqpack revoke <code>']],
    });
  }

  async callback(tg: Client, chat: Chat, actor: User, data: string): Promise<Result> {
    const token = data.startsWith(FAQ_CALLBACK_PREFIX) ? data.slice(FAQ_CALLBACK_PREFIX.length) : '';
    if (!/^[A-Za-z0-9_-]{16}$/.test(token)) return { toast: 'Invalid FAQ pack button.' };
    const draft = this.pending.get(token);
    if (!draft) return { toast: 'Preview expired. Open a new /faqpack preview.' };
    if (draft.chat !== chat.id || draft.actor !== actor.id) return { toast: 'This preview belongs to the admin who requested it.' };
    if (draft.expires <= this.now()) {
      this.pending.delete(token);
      return { toast: 'Preview expired. Open a new /faqpack preview.' };
    }
    if (!await authorized(tg, chat, actor)) return { toast: 'You need to be a current group admin.' };
    if (this.pending.get(token) !== draft || draft.expires <= this.now()) return { toast: 'Preview expired or already used.' };
    this.pending.delete(token);

    if (draft.kind === 'export') {
      if (chat.hasContentProtection) return { toast: 'This group is now protected.', view: notice('This pack was not published.') };
      if (!draft.notes.every(note => this.state.getNote(chat.id, note.key) === note.text)) {
        return { toast: 'A selected note changed.', view: notice('Open a fresh preview before publishing.') };
      }
      this.prune();
      const code = this.publish(chat.id, draft.notes);
      return code ? {
        toast: 'FAQ pack published.',
        view: notice('Share this code only with the intended people.', {
          quote: 'Pack code · valid for seven days', rows: [['Code', code], ['Import', '/faqpack import ' + code]],
          noteLines: ['To disable the code, use /faqpack revoke in this group.'],
        }),
      } : { toast: 'Pack limit reached.', view: notice('This group can keep up to five active packs. Revoke one or wait for it to expire.') };
    }

    if (draft.kind === 'revoke') {
      const changed = this.db.prepare('DELETE FROM faq_packs WHERE digest=? AND source=? AND expires>?')
        .run(draft.digest, String(chat.id), this.now()).changes === 1;
      return { toast: changed ? 'FAQ pack revoked.' : 'Pack unavailable.',
        view: notice(changed ? 'This code can no longer be used.' : 'This pack has already expired or been revoked.') };
    }

    // Serialize the final read with revocation; the notes database separately applies the insert-only transaction.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const pack = this.read(draft.digest);
      if (!pack) {
        this.db.exec('ROLLBACK');
        return { toast: 'Pack unavailable.', view: notice('This pack has expired or been revoked. Nothing was imported.') };
      }
      const result = this.state.importNotesWithoutOverwrite(chat.id, pack.notes);
      this.db.exec('COMMIT');
      return { toast: result.added.length ? 'New FAQ notes imported.' : 'No new notes imported.',
        view: notice(result.added.length ? 'New notes are ready in /notes.' : 'Nothing changed in this group.', {
          quote: 'Import result', rows: [
            ['Added', result.added.map(key => '#' + key).join(', ') || 'None'],
            ['Already exists', result.conflicts.map(key => '#' + key).join(', ') || 'None'],
            ['Group note limit', result.full.map(key => '#' + key).join(', ') || 'None'],
          ],
        }),
      };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}