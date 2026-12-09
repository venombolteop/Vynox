import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';

export const standard = {
  MUSIC: '🎧', PAUSE: '⏸', PLAY: '▶️', SKIP: '⏭', STOP: '⏹', QUEUE: '📋',
  USER: '👤', CLOCK: '⏳', LYRICS: '🎙', UPDATE: '🔄', VOTES: '🗳',
  HOME: '🏠', HELP: '📖', GROUP: '👥', BOT: '🤖', SOURCE: '🎼', SEARCH: '🔎', SETTINGS: '⚙️',
  BACK: '⬅️', NEXT: '➡️', STATUS: '📊', INFO: 'ℹ️', OK: '✅', WARN: '⚠️', ERROR: '❌',
  PROGRESS_ON: '🟩', PROGRESS_OFF: '⬛',
} as const;
export type Icon = keyof typeof standard;
type Entry = Readonly<{ glyph: string; id: string }>;
export type EmojiPalette = Readonly<Partial<Record<Icon, string | Entry>>>;
const aliases: Partial<Record<Icon, readonly string[]>> = {
  MUSIC: ['🎵', '🎶', '🎼'], PAUSE: ['⏯', '⏸️'], PLAY: ['⏯', '🎵'], SKIP: ['⏩', '⏭️'],
  STOP: ['🛑', '⏹️'], QUEUE: ['📜', '📝', '📑'], USER: ['👥', '🪪'], CLOCK: ['🕒', '⏱'],
  LYRICS: ['🎤', '📝'], UPDATE: ['⬆️', '♻️', '⚙️'], VOTES: ['✅', '☑️'],
  HOME: ['🏡', '🏘️'], HELP: ['📚', '❓'], GROUP: ['👤', '🫂'], BOT: ['💻', '⚡'],
  SOURCE: ['🎶', '🎧'], SEARCH: ['🔍', '🧭'], SETTINGS: ['🔧', '🛠'], BACK: ['◀️', '🔙'], NEXT: ['▶️', '⏩'],
  STATUS: ['💻', '📈'], INFO: ['✨', '🔹'], OK: ['☑️', '✔️'], WARN: ['❗', '🚨'], ERROR: ['🚫', '⛔'],
};
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const key = (glyph: string) => glyph.replace(/[\ufe0e\ufe0f]/g, '');
const validGlyph = (glyph: string) => glyph.length <= 40 &&
  !/[\s<>&"'\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(glyph) &&
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u20e3]/u.test(glyph) &&
  [...segmenter.segment(glyph)].length === 1;
export const validEmojiId = (id: unknown): id is string =>
  typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n;
const bytes = 8 * 1024 * 1024;

export function makePalette(raw: unknown, explicit: EmojiPalette = {}): { palette: EmojiPalette; entries: number } {
  const db = new Map<string, Entry>();
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [glyph, entry] of Object.entries(raw).slice(0, 10_000)) {
      if (!validGlyph(glyph) || !entry || typeof entry !== 'object' || Array.isArray(entry) ||
          !('ids' in entry) || !Array.isArray(entry.ids)) continue;
      // Reject JSON numbers: document IDs can exceed JS safe integer range.
      const id = entry.ids.slice(0, 64).find(validEmojiId);
      if (id && !db.has(key(glyph))) db.set(key(glyph), Object.freeze({ id, glyph }));
    }
  }
  const stable = ['🔹', '⚡', '✨', '🎵'].map(glyph => db.get(key(glyph))).find(Boolean) ??
    [...db].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)[0]?.[1];
  const palette: Partial<Record<Icon, string | Entry>> = {};
  for (const role of Object.keys(standard) as Icon[]) {
    const exact = db.get(key(standard[role]));
    const nearby = aliases[role]?.map(glyph => db.get(key(glyph))).find(Boolean);
    const manual = explicit[role];
    const selected = exact ?? nearby ?? (validEmojiId(manual) ? manual : role.startsWith('PROGRESS_') ? undefined : stable);
    if (selected) palette[role] = selected;
  }
  return { entries: db.size, palette: Object.freeze(palette) };
}

export async function readEmojiCatalog(path: string | undefined): Promise<unknown> {
  let file;
  try {
    file = await open(resolve(path || 'smart_emoji_db.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const size = await file.stat();
    if (!size.isFile() || size.size < 2 || size.size > bytes) return undefined;
    const data = Buffer.alloc(size.size + 1);
    const read = await file.read(data, 0, data.length, 0);
    if (read.bytesRead !== size.size) return undefined;
    return JSON.parse(data.subarray(0, read.bytesRead).toString('utf8')) as unknown;
  } catch { return undefined; }
  finally { await file?.close().catch(() => {}); }
}

export async function loadEmojiPalette(path: string | undefined, explicit: EmojiPalette = {}) {
  return makePalette(await readEmojiCatalog(path), explicit);
}

export function premiumIcon(role: Icon, palette: EmojiPalette = {}) {
  const chosen = palette[role];
  if (typeof chosen === 'object' && chosen && validEmojiId(chosen.id) && validGlyph(chosen.glyph)) {
    return `<tg-emoji emoji-id="${chosen.id}">${chosen.glyph}</tg-emoji>`;
  }
  const glyph = standard[role];
  return validEmojiId(chosen) ? `<tg-emoji emoji-id="${chosen}">${glyph}</tg-emoji>` : glyph;
}

/** A progress bar must not use the same fallback emoji for filled and empty cells. */
export function progressIcons(filled: number, palette: EmojiPalette) {
  const on = palette.PROGRESS_ON, off = palette.PROGRESS_OFF;
  const idOf = (v: typeof on) => typeof v === 'object' ? v.id : v;
  const a = idOf(on), b = idOf(off);
  const count = Math.min(10, Math.max(0, Math.round(filled)));
  return validEmojiId(a) && validEmojiId(b) && a !== b ?
    premiumIcon('PROGRESS_ON', palette).repeat(count) + premiumIcon('PROGRESS_OFF', palette).repeat(10 - count) :
    '▰'.repeat(count) + '▱'.repeat(10 - count);
}
