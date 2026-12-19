// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';


import { validEmojiId as validId } from '../../../ui/emoji.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-emoji');
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const normalize = (glyph: string) => glyph.replace(/[\ufe0e\ufe0f]/g, '');
const isGlyph = (glyph: string) => glyph.length <= 40 && !/[\s<>&"'\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(glyph) &&
  [...segmenter.segment(glyph)].length === 1 &&
  /[\p{Extended_Pictographic}\p{Emoji_Presentation}\u20e3]/u.test(glyph);
const general = ['🔹', '⚡', '✨', '📌', '🛡'];
const similar: Readonly<Record<string, readonly string[]>> = {
  '↩': ['🔄', '⬅', '🔙'], '🛡': ['🔐', '✅'], '🔐': ['🔒', '🛡'], '👤': ['👥', '🪪'],
  '🆔': ['🪪', '👤'], '📎': ['🔗', '📌'], '📔': ['📚', '📝'], '⚙': ['🧩', '🛠'],
  '🖥': ['💻', '📊'], '🧠': ['⚙', '💻'], '💾': ['🗃', '📦'], '📡': ['🛰', '🌐'],
  '⏳': ['⏱', '🕒'], '✅': ['☑', '✔'], '⚠': ['🚨', '❗'], '💗': ['❤️', '💖'],
};

let db = new Map<string, { glyph: string; id: string }>();
let fallbackKey: string | undefined;

/** Loads the local premium-emoji database (same shape as VenomMusic's). */
export function loadSmartEmojiDb(path?: string): number {
  const filename = path?.trim() ? resolve(path.trim()) : resolve('smart_emoji_db.json');
  try {
    return setSmartEmojiEntries(JSON.parse(readFileSync(filename, 'utf8')) as unknown);
  } catch (error) {
    log.debug('Local smart emoji database could not be loaded', error);
    return setSmartEmojiEntries({});
  }
}

/** Internal: install entries directly (used by tests). */
export function setSmartEmojiEntries(raw: unknown): number {
  db = new Map();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  for (const [glyph, entry] of Object.entries(raw as object).slice(0, 10_000)) {
    if (!isGlyph(glyph) || !entry || typeof entry !== 'object') continue;
    const id = Array.isArray(entry.ids) ? entry.ids.slice(0, 64).find(validId) : undefined;
    const key = normalize(glyph);
    if (typeof id === 'string' && !db.has(key)) db.set(key, { glyph, id });
  }
  fallbackKey = [...db.keys()].sort()[0];
  return db.size;
}

/** Exact catalog icon, nearby catalog icon, configured emblem, or a stable catalog fallback. */
export function premiumEmoji(em: string, emblemId?: string): string | undefined {
  if (!isGlyph(em)) return undefined;
  const key = normalize(em);
  const exact = db.get(key);
  if (exact) return `<tg-emoji emoji-id="${exact.id}">${em}</tg-emoji>`;
  for (const candidate of similar[key] ?? []) {
    const found = db.get(normalize(candidate));
    if (found) return `<tg-emoji emoji-id="${found.id}">${found.glyph}</tg-emoji>`;
  }
  if (emblemId && validId(emblemId)) return `<tg-emoji emoji-id="${emblemId}">${em}</tg-emoji>`;
  for (const candidate of [...general, fallbackKey]) {
    const found = candidate && db.get(normalize(candidate));
    if (found) return `<tg-emoji emoji-id="${found.id}">${found.glyph}</tg-emoji>`;
  }
  return undefined;
}

export function pemoji(em: string): string {
  return premiumEmoji(em) ?? em;
}
