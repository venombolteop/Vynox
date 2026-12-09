// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { tl } from '@mtcute/core';
import type { Chat, Message } from '@mtcute/node';

export type FilterButton = Readonly<{ label: string; url: string }>;
export type FilterButtons = readonly FilterButton[][];
export type FilterPayload = Readonly<{
  buttons?: FilterButtons;
  source?: { id: number; mediaKey?: string; copiedText?: boolean; copiedButtons?: boolean };
}>;
export type FilterMediaReply = Readonly<{
  input: tl.RawInputMediaPhoto | tl.RawInputMediaDocument;
  caption: string;
  buttons: FilterButtons;
}>;

const unsafeText = /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;

export function filterButton(label: string, value: string): FilterButton | null {
  label = label.trim();
  if (!label || [...label].length > 48 || unsafeText.test(label) || value.length > 1024 ||
      /[\s\\]/u.test(value) || unsafeText.test(value) || !/^https:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z][a-z\d-]*$/i.test(host) ||
        /\.(?:local|localhost|internal|test|invalid|example|onion)$/i.test(host)) return null;
    return url.href.length <= 1024 ? { label, url: url.href } : null;
  } catch { return null; }
}

export function parseFilterButtons(text: string): { text: string; buttons: FilterButton[][] } | null {
  const lines: string[] = [];
  const buttons: FilterButton[][] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*\[([^\]\r\n]+)\]\(buttonurl:(\S+)\)\s*$/u.exec(line);
    if (!match) {
      if (/\]\(buttonurl:/i.test(line)) return null;
      lines.push(line);
      continue;
    }
    const same = match[2]!.endsWith(':same');
    const button = filterButton(match[1]!, same ? match[2]!.slice(0, -5) : match[2]!);
    if (!button) return null;
    const row = same ? buttons.at(-1) : undefined;
    if (row) {
      if (row.length >= 3) return null;
      row.push(button);
    } else {
      if (buttons.length >= 5) return null;
      buttons.push([button]);
    }
  }
  return { text: lines.join('\n').trim(), buttons };
}

/** Never treat URI auth/web-app/profile/callback buttons as a URL. */
export function sourceFilterButtons(source: Message): FilterButton[][] {
  if (source.markup?.type !== 'inline') return [];
  return source.markup.buttons.slice(0, 5).map(row => row.flatMap(raw => {
    if (raw._ !== 'keyboardInlineButton' || raw.type._ !== 'inlineButtonTypeUrl') return [];
    const button = filterButton(raw.text, raw.type.url);
    return button ? [button] : [];
  }).slice(0, 3)).filter(row => row.length > 0);
}

export function validFilterSource(source: Message | null | undefined, chat: Chat, id: number): source is Message {
  return !!source && Number.isSafeInteger(id) && id > 0 && source.id === id &&
    source.chat.type === 'chat' && source.chat.id === chat.id &&
    !source.isService && !source.isContentProtected && !source.chat.hasContentProtection && !chat.hasContentProtection &&
    !source.ttlPeriod && !source.isForwardedPremiumMedia &&
    !(source.raw._ === 'message' &&
      ((source.raw.media?._ === 'messageMediaPhoto' || source.raw.media?._ === 'messageMediaDocument') &&
        !!source.raw.media.ttlSeconds));
}

export function copyableFilterMedia(source: Message) {
  const { media } = source;
  if (!media || !('inputMedia' in media)) return null;
  if (media.type !== 'photo' && media.type !== 'video' && media.type !== 'audio' &&
      media.type !== 'voice' && media.type !== 'document' && media.type !== 'sticker') return null;
  const input = media.inputMedia;
  if ((input._ !== 'inputMediaPhoto' || input.id._ !== 'inputPhoto') &&
      (input._ !== 'inputMediaDocument' || input.id._ !== 'inputDocument')) return null;
  const raw = source.raw._ === 'message' ? source.raw.media : undefined;
  if (raw?._ === 'messageMediaPhoto' || raw?._ === 'messageMediaDocument') input.spoiler = raw.spoiler;
  return { input, key: `${input._}:${input.id.id.toString()}`,
    canCaption: media.type !== 'sticker' && !(media.type === 'video' && media.isRound) };
}

export function decodeFilterPayload(raw: unknown): FilterPayload | null {
  if (raw === null) return {};
  if (typeof raw !== 'string' || raw.length > 20_000) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const result: { buttons?: FilterButton[][]; source?: FilterPayload['source'] } = {};
    if (data.source !== undefined) {
      if (!data.source || !Number.isSafeInteger(data.source.id) || data.source.id < 1 ||
          (data.source.copiedText !== undefined && typeof data.source.copiedText !== 'boolean') ||
          (data.source.copiedButtons !== undefined && typeof data.source.copiedButtons !== 'boolean') ||
          (data.source.mediaKey !== undefined &&
            (typeof data.source.mediaKey !== 'string' || !/^inputMedia(?:Photo|Document):-?\d{1,20}$/.test(data.source.mediaKey)))) return null;
      result.source = { id: data.source.id, mediaKey: data.source.mediaKey,
        copiedText: data.source.copiedText, copiedButtons: data.source.copiedButtons };
    }
    if (data.buttons !== undefined) {
      if (!Array.isArray(data.buttons) || data.buttons.length > 5) return null;
      result.buttons = [];
      for (const row of data.buttons) {
        if (!Array.isArray(row) || row.length < 1 || row.length > 3) return null;
        const buttons: FilterButton[] = [];
        for (const item of row) {
          if (typeof item?.label !== 'string' || typeof item.url !== 'string') return null;
          const button = filterButton(item.label, item.url);
          if (!button) return null;
          buttons.push(button);
        }
        result.buttons.push(buttons);
      }
    }
    return result;
  } catch { return null; }
}
