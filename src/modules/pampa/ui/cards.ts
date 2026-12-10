// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { tl } from '@mtcute/core';
import type { Emblems } from './config.js';
import { isEmojiRejected, rpcText } from './anchored-card.js';
import { smallCapsText, styleInterface } from '../../../ui/small-caps.js';
import { displayName as nameMention } from '../../../ui/startup-card.js';
import { pemoji, premiumEmoji } from './emoji-db.js';

export type Card = Readonly<{
  type: 'html'; content: string; skipEntityDetection: true;
  firstHeadingIsData?: boolean;
  rowLabelsAreData?: boolean;
  /** HTTPS artwork or reusable native Telegram photos, keyed by attachment name. */
  attachments?: Record<string, string | tl.RawInputPhoto>;
}>;

export type ButtonStyle = 'primary' | 'success' | 'danger';
export type RichButton = Readonly<{
  label: string; callback?: string; url?: string; style?: ButtonStyle;
  iconEmoji?: string; icon?: keyof Emblems; symbol?: string; labelIsData?: boolean;
}>;
export type ButtonRow = Readonly<RichButton[]>;

export type CardMention = Readonly<{ type: 'mention'; userId: number; label: string }>;
type CardUsernames = Readonly<{ type: 'telegram-usernames'; handles: readonly string[]; context?: string }>;
type CardCode = Readonly<{ type: 'code'; text: string; context: string }>;
type BotDisplay = Readonly<{ type: 'bot-display'; id?: number; displayName: string; username?: string | null }>;
export type CardCell = string | CardMention | CardUsernames | CardCode | BotDisplay;

export function botDisplayCell(bot: Omit<BotDisplay, 'type'>): BotDisplay {
  return { ...bot, type: 'bot-display' };
}

/** Prefer a native mention even for bots without a public username. */
export function renderBotDisplay(bot: Omit<BotDisplay, 'type'>) {
  if (bot.id !== undefined && Number.isSafeInteger(bot.id) && bot.id > 0)
    return nameMention({ id: bot.id, displayName: bot.displayName });
  const label = nameMention({ id: 0, displayName: bot.displayName });
  return bot.username && handlePattern.test(bot.username)
    ? '<a href="https://t.me/' + bot.username + '">' + label + '</a>' : label;
}

const handlePattern = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

/** Link only handles from explicit Telegram fields, never scan arbitrary user-authored text. */
export function telegramUsernames(handles: readonly string[], context?: string): CardCell {
  const names = new Map<string, string>();
  for (const input of handles) {
    const handle = input.replace(/^@/, '');
    if (handlePattern.test(handle) && !names.has(handle.toLowerCase())) names.set(handle.toLowerCase(), handle);
  }
  return names.size ? { type: 'telegram-usernames', handles: [...names.values()], context } : 'Not set';
}

export function telegramUsername(handle: string, context?: string): CardCell {
  return telegramUsernames([handle], context);
}

export function profileMention(user: { id: number; displayName?: string; username?: string | null }): CardMention {
  const name = user.displayName?.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').trim();
  const handle = user.username;
  const label = handle && /^[A-Za-z0-9_]{4,32}$/.test(handle) ? '@' + handle
    : Array.from(name || 'Telegram user').slice(0, 80).join('');
  return { type: 'mention', userId: user.id, label };
}

export type View = {
  title?: string;
  titleIsData?: boolean;
  /** Raw HTML heading (already built with pemoji/smallCaps by the caller). */
  titleHtml?: string;
  titleLevel?: 3 | 4;
  /** Premium emoji prefix for plain titles. */
  iconEmoji?: string;
  quote?: string; img?: string;
  /** A permitted profile photo already hosted by Telegram. */
  nativePhoto?: tl.RawInputPhoto;
  /** Hide the image behind Telegram's native photo spoiler. */
  imgSpoiler?: boolean;
  /** Convert the HTTPS image to an MTProto photo before sending or editing. */
  imgViaPhoto?: boolean;
  /** Label printed above a spoiler image. */
  imgCaption?: string;
  featured?: string;
  featuredIsData?: boolean;
  linesAreData?: boolean;
  interfaceRows?: boolean;
  rowLabelsAreData?: boolean;
  icon?: keyof Emblems;
  /** Escaped key-value pairs with optional Telegram profile mentions. */
  rows?: readonly (readonly [string, CardCell])[];
  columns?: readonly [string, string];
  /** Raw key-value pairs for builder-controlled labels (pemoji etc). */
  rawRows?: readonly (readonly [string, CardCell])[];
  lines?: readonly string[];
  /** Each line becomes its own centered italic quote. */
  noteLines?: readonly string[];
  /** Headed tables below the main content (stats sections etc). */
  sections?: readonly {
    titleHtml: string;
    columns?: readonly [string, string];
    rows: readonly (readonly [string, CardCell])[];
  }[];
  /** Headed sections with escaped values and optional profile mentions. */
  detailSections?: readonly { title: string; iconEmoji?: string; titleStyle?: 'heading' | 'quote';
    columns?: View['columns']; rows: NonNullable<View['rows']> }[];
  buttons?: readonly ButtonRow[];
  linkRows?: readonly (readonly [string, string])[];
};

export function rulesView(group: boolean, rules?: string): View {
  if (!group) return {
    title: 'Group rules', quote: 'Rules live inside each group.', icon: 'guide', iconEmoji: '📖',
    columns: ['INFO', 'DETAIL'],
    rows: [['Where to look', 'Send /rules in your group']],
  };
  return {
    title: 'Group rules', quote: 'Published with /setrules.', icon: 'guide', iconEmoji: '📖',
    rows: [['Status', rules ? 'Published' : 'Not published']],
    linesAreData: !!rules,
    lines: rules ? rules.split('\n').filter((line) => line.trim()) : ['Admins can publish rules with /setrules followed by the text.'],
  };
}

export function escapeHtml(input: string) {
  return input.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    };
    return entities[char] ?? char;
  });
}

function emblem(key: keyof Emblems | undefined, ids: Emblems, fallback = '⚡') {
  const id = key ? ids[key] : undefined;
  return id && /^[1-9]\d{0,18}$/.test(id)
    ? `<img src="tg://emoji?id=${id}"/>`
    : fallback;
}

function renderCell(value: CardCell, interfaceCopy = false): string {
  if (typeof value === 'string') return escapeHtml(interfaceCopy ? smallCapsText(value) : value);
  if (value.type === 'bot-display') return renderBotDisplay(value);
  if (value.type === 'code') return `<code>${escapeHtml(value.text)}</code> · ${escapeHtml(value.context)}`;
  if (value.type === 'telegram-usernames') {
    const links = value.handles.filter(handle => handlePattern.test(handle)).map(handle =>
      `<a href="https://t.me/${handle}">@${handle}</a>`);
    return (value.context ? escapeHtml(value.context) + ' · ' : '') + (links.join(' · ') || 'Not set');
  }
  const label = escapeHtml(value.label);
  return value.type === 'mention' && Number.isSafeInteger(value.userId) && value.userId > 0
    ? `<a href="tg://user?id=${value.userId}">${label}</a>`
    : label;
}

const leadingEmoji = /^(\p{Extended_Pictographic}(?:[\ufe0e\ufe0f]|\p{Emoji_Modifier}|\u200d\p{Extended_Pictographic})*)(?=\s)/u;
const hasPremiumPrefix = /^\s*(?:<tg-emoji\b|<img src="tg:\/\/emoji\?id=)/;
const fieldIcons: readonly (readonly [RegExp, string])[] = [
  [/name|member|actor|owner|admin|reporter|action by|undone by|mention|profile|role|user|group/, '👤'],
  [/^\/|command|action|setting|option/, '⚙'], [/^#|note|rule|text|bio|description/, '📔'],
  [/id|scope|range|key/, '🆔'], [/link|source|channel/, '🔗'],
  [/status|state|verified|approved|support|premium|enabled/, '✅'],
  [/ban|warn|scam|fake|reason|restrict|blocked|protect/, '🛡'],
  [/date|time|age|latency|uptime|handshake|started|seen/, '⏳'],
  [/ram|disk|storage|database/, '💾'], [/cpu|kernel|architecture|platform|core|host/, '💻'],
  [/build|version|release|queue|target/, '📦'], [/bot|mtproto|mtcute|node/, '🤖'],
  [/score|rank|karma|count|total/, '📊'], [/media|image|photo|spoiler/, '🖼'],
];

function themedField(label: string, ids: Emblems, raw: boolean) {
  if (raw && hasPremiumPrefix.test(label)) return label;
  const prefix = raw ? leadingEmoji.exec(label)?.[1] : undefined;
  const glyph = prefix ?? fieldIcons.find(([pattern]) => pattern.test(label.toLowerCase()))?.[1] ?? '🔹';
  const rich = premiumEmoji(glyph, ids.signal ?? ids.core ?? ids.guide);
  if (!rich) return raw ? label : escapeHtml(label);
  return rich + (prefix ? label.slice(prefix.length) : ' ' + (raw ? label : escapeHtml(label)));
}

function table(rows: NonNullable<View['rows']>, columns: NonNullable<View['columns']>, ids: Emblems, interfaceCopy = false) {
  return '<table bordered striped compact><tr>' +
    columns.map((label) => `<th>${escapeHtml(label)}</th>`).join('') + '</tr>' +
    rows.map(([k, v]) => `<tr><td><b>${themedField(k, ids, false)}</b></td><td>${renderCell(v, interfaceCopy)}</td></tr>`).join('') +
    '</table>';
}

function rawTable(rows: NonNullable<View['rawRows']>, columns: readonly [string, string], ids: Emblems) {
  return '<table bordered striped compact><tr>' +
    columns.map((label) => `<th>${label}</th>`).join('') + '</tr>' +
    rows.map(([k, v]) => `<tr><td><b>${themedField(k, ids, true)}</b></td><td>${typeof v === 'string' ? v : renderCell(v)}</td></tr>`).join('') +
    '</table>';
}

const DEFAULT_COLUMNS = ['DETAIL', 'VALUE'] as const;
const MAX_ROWS_PER_TABLE = 20;

function tables(rows: NonNullable<View['rows']>, columns: NonNullable<View['columns']>, ids: Emblems, interfaceCopy = false) {
  const parts: string[] = [];
  for (let offset = 0; offset < rows.length; offset += MAX_ROWS_PER_TABLE) {
    parts.push(table(rows.slice(offset, offset + MAX_ROWS_PER_TABLE), columns, ids, interfaceCopy));
  }
  return parts.join('');
}

function linkRows(rows: NonNullable<View['linkRows']>) {
  return rows.map(([text, url]) => /https?:\/\//.test(url)
    ? `<p>${pemoji('🔗')} <a href="${escapeHtml(url)}">${escapeHtml(text)}</a></p>`
    : `<p>${pemoji('🔗')} ${escapeHtml(text)}</p>`).join('');
}

const TAG_KEEP_RE = /<tg-emoji\s+emoji-id="[^"]+">[\s\S]*?<\/tg-emoji>/g;

/** Escape HTML but keep premium-emoji tags alive (VenomMusic's rich_esc). */
function richEsc(input: string): string {
  const parts: string[] = [];
  let last = 0;
  for (const match of input.matchAll(TAG_KEEP_RE)) {
    const start = match.index ?? 0;
    parts.push(escapeHtml(input.slice(last, start)));
    parts.push(match[0]);
    last = start + match[0].length;
  }
  parts.push(escapeHtml(input.slice(last)));
  return parts.join('');
}

function renderButtonIcon(button: RichButton, ids: Emblems): string {
  if (!button.iconEmoji) return '';
  return (premiumEmoji(button.iconEmoji, button.icon ? ids[button.icon] : undefined) ?? escapeHtml(button.iconEmoji)) + ' ';
}

function lineCopy(value: string, icon: string) {
  const prefix = leadingEmoji.exec(value)?.[1];
  return pemoji(prefix ?? icon) + ' ' + escapeHtml(smallCapsText(prefix ? value.slice(prefix.length).trimStart() : value));
}

function buttonLabel(button: RichButton, ids: Emblems, polished = false): string {
  if (polished) {
    if (button.labelIsData) return escapeHtml(button.label);
    if (hasPremiumPrefix.test(button.label)) return styleInterface(richEsc(button.label));
    const prefix = leadingEmoji.exec(button.label)?.[1];
    const glyph = button.iconEmoji ?? prefix ?? (button.url ? '🔗' : button.style === 'danger' ? '❌' :
      button.style === 'success' ? '✅' : /prev|back/i.test(button.label) ? '⬅️' :
      /next/i.test(button.label) ? '➡️' : /home/i.test(button.label) ? '🏠' : '🔹');
    const mark = premiumEmoji(glyph, button.icon ? ids[button.icon] : undefined)
      ?? escapeHtml(button.symbol ?? glyph);
    return mark + ' ' + escapeHtml(smallCapsText(prefix ? button.label.slice(prefix.length).trimStart() : button.label));
  }
  if (button.symbol) return escapeHtml(button.symbol) + ' ' + richEsc(button.label);
  if (button.iconEmoji) return renderButtonIcon(button, ids) + richEsc(button.label);
  const prefix = leadingEmoji.exec(button.label)?.[1];
  const rich = prefix ? premiumEmoji(prefix, ids.signal ?? ids.core ?? ids.guide) : undefined;
  return rich && prefix ? rich + richEsc(button.label.slice(prefix.length)) : richEsc(button.label);
}

function renderRow(row: ButtonRow, ids: Emblems, polished = false) {
  // Labels keep their premium-emoji tags (the rich parser renders them);
  // richEsc escapes everything else so user-derived text stays safe.
  return '<tg-button-row align="center">' + row.map(button => {
    const style = button.style ?? 'primary';
    const label = buttonLabel(button, ids, polished);
    if (button.url) {
      return `<tg-button type="url" style="${style}" url="${escapeHtml(button.url)}">${label}</tg-button>`;
    }
    return `<tg-button type="callback_data" style="${style}" data="${escapeHtml(button.callback ?? 'noop')}">${label}</tg-button>`;
  }).join('') + '</tg-button-row>';
}

function renderImg(source: string | undefined, attachments: NonNullable<Card['attachments']>,
  caption = '', viaPhoto = false): string {
  if (!source) return '';
  let url: URL;
  try { url = new URL(source); } catch { return ''; }
  if (url.protocol !== 'https:' || url.username || url.password) return '';
  let src = escapeHtml(url.href);
  if (viaPhoto) {
    attachments.art = url.href;
    src = 'tg://photo?id=art';
  }
  return `${caption ? `<p><b>${escapeHtml(caption)}</b></p>` : ''}<figure><img src="${src}" tg-spoiler/></figure>`;
}

export function renderView(view: View, ids: Emblems = {}, polished = false): Card {
  const heading = view.titleHtml ?? escapeHtml(view.title ?? '');
  const level = view.titleLevel ?? 4;
  const icon = view.iconEmoji
    ? premiumEmoji(view.iconEmoji, view.icon ? ids[view.icon] : ids.signal) ?? escapeHtml(view.iconEmoji)
    : emblem(view.icon, ids, pemoji('⚡'));
  const quote = view.quote ? `<aside><i>${escapeHtml(view.quote)}</i></aside>` : '';
  const featured = view.featured ? `<p><b>${(polished && !view.featuredIsData ? lineCopy(view.featured, '✨') : escapeHtml(view.featured))}</b></p>` : '';
  const rows = view.rawRows?.length
    ? rawTable(view.rawRows, view.columns ?? ['DETAIL', 'STATUS'], ids)
    : view.rows?.length
      ? tables(view.rows, view.columns ?? DEFAULT_COLUMNS, ids, polished && view.interfaceRows)
      : '';
  const lines = view.lines?.map((line) => `<p>${(polished && !view.linesAreData ? lineCopy(line, '🔹') : escapeHtml(line))}</p>`).join('') ?? '';
  const noteLines = view.noteLines?.filter(line => line.trim())
    .map(line => `<aside><i>${line}</i></aside>`).join('') ?? '';
  const sections = view.sections?.map(section =>
    `<h4>${section.titleHtml}</h4>` +
    (section.rows.length
      ? rawTable(section.rows, section.columns ?? ['DETAIL', 'STATUS'], ids)
      : '')).join('') ?? '';
  const detailSections = view.detailSections?.filter(section => section.rows.length).map(section => {
    const title = (section.iconEmoji ? pemoji(section.iconEmoji) + ' ' : '') + escapeHtml(section.title);
    const heading = section.titleStyle === 'quote' ? `<aside><i>${title}</i></aside>` : `<h4>${title}</h4>`;
    return heading + tables(section.rows, section.columns ?? DEFAULT_COLUMNS, ids);
  }).join('') ?? '';
  const buttons = view.buttons?.map(row => renderRow(row, ids, polished)).join('') ?? '';
  const attachments: NonNullable<Card['attachments']> = {};
  let img = '';
  if (view.nativePhoto?._ === 'inputPhoto') {
    attachments.profile = view.nativePhoto;
    img = '<figure><img src="tg://photo?id=profile" tg-spoiler/></figure>';
  } else {
    img = renderImg(view.img, attachments, view.imgCaption, view.imgViaPhoto);
  }
  return {
    type: 'html', skipEntityDetection: true,
    ...(view.titleIsData ? { firstHeadingIsData: true } : {}),
    ...(view.rowLabelsAreData ? { rowLabelsAreData: true } : {}),
    ...(Object.keys(attachments).length ? { attachments } : {}),
    content: img +
      `<h${level}>${icon} ${heading}</h${level}>` +
      quote + featured + rows + lines + noteLines + sections + detailSections + linkRows(view.linkRows ?? []) + buttons,
  };
}

function withoutCustomEmoji(card: Card): Card {
  return { ...card, content: card.content.replace(/<tg-emoji\s+emoji-id="\d+">([\s\S]*?)<\/tg-emoji>/g, '$1')
    .replace(/<img src="tg:\/\/emoji\?id=\d+"\/>/g, '⚡') };
}

/** Retry only definite Telegram rejections; never retry an ambiguous send. */
export async function deliverView<T>(view: View, ids: Emblems, send: (card: Card) => Promise<T>, polished = false, keepCustomEmoji = false): Promise<T> {
  let current = view;
  let plain = false;
  for (;;) {
    const card = renderView(current, ids, polished);
    try {
      return await send(plain ? withoutCustomEmoji(card) : card);
    } catch (error) {
      const text = rpcText(error);
      if ((current.nativePhoto || (current.img !== '' && (card.attachments || current.img))) &&
          /\b(PAMPA_BANNER_UNAVAILABLE|RICH_MESSAGE_(?:FILE_ID|PHOTO|DOCUMENT|MEDIA)_INVALID|RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND|FILE_ID_INVALID|FILE_REFERENCE_(?:EXPIRED|INVALID)|PHOTO_(?:INVALID|INVALID_DIMENSIONS|CONTENT_TYPE_INVALID|EXT_INVALID)|MEDIA_INVALID|WEBPAGE_CURL_FAILED|WEBPAGE_MEDIA_EMPTY)\b/.test(text)) {
        current = { ...current, nativePhoto: undefined, img: '' };
        continue;
      }
      if (!keepCustomEmoji && !plain && /<tg-emoji|tg:\/\/emoji/.test(card.content) && isEmojiRejected(error)) {
        plain = true;
        continue;
      }
      throw error;
    }
  }
}
