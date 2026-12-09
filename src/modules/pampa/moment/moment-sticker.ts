// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { createRequire } from 'node:module';
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { InputPeerLike, TelegramClient } from '@mtcute/node';
import { momentThemes, momentWatermark, type MomentTheme } from './moment-themes.js';

export const MOMENT_STICKER_MAX = 88;
const MAX_BYTES = 512 * 1024;
const SIZE = 512;
const require = createRequire(import.meta.url);
const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
let engine: Promise<typeof import('@napi-rs/canvas')> | undefined;

function canvasEngine() {
  return engine ??= import('@napi-rs/canvas').then(canvas => {
    const fonts = [
      ['@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff2', 'Pampa Latin'],
      ['@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2', 'Pampa Hindi'],
    ] as const;
    for (const [file, family] of fonts) {
      if (!canvas.GlobalFonts.has(family) && !canvas.GlobalFonts.registerFromPath(require.resolve(file), family)) {
        throw new Error('Moment sticker fonts could not be loaded.');
      }
    }
    return canvas;
  });
}

function fitLines(ctx: SKRSContext2D, text: string, width: number) {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width <= width) { line = next; continue; }
    if (line) lines.push(line);
    line = '';
    if (ctx.measureText(word).width <= width) { line = word; continue; }
    for (const { segment } of segments.segment(word)) {
      if (line && ctx.measureText(line + segment).width > width) { lines.push(line); line = ''; }
      line += segment;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderMomentSticker(quote: string, theme: MomentTheme, username?: string): Promise<Buffer> {
  if (quote.length > 2048) throw new Error('Moment sticker quote is out of bounds.');
  const text = quote.replace(/\s+/gu, ' ').trim();
  if (!text || Array.from(segments.segment(text)).length > MOMENT_STICKER_MAX) {
    throw new Error('Moment sticker quote is out of bounds.');
  }

  const colors = momentThemes[theme];
  const { createCanvas } = await canvasEngine();
  const canvas = createCanvas(SIZE, SIZE);
  const ctx = canvas.getContext('2d');

  // A bold silhouette with true transparent edges; readable on both Telegram themes.
  ctx.beginPath();
  ctx.moveTo(83, 33);
  ctx.arcTo(472, 33, 472, 380, 42);
  ctx.arcTo(472, 420, 394, 420, 44);
  ctx.lineTo(157, 420);
  ctx.lineTo(105, 477);
  ctx.quadraticCurveTo(96, 484, 96, 470);
  ctx.lineTo(96, 420);
  ctx.lineTo(82, 420);
  ctx.arcTo(40, 420, 40, 380, 42);
  ctx.arcTo(40, 33, 83, 33, 42);
  ctx.closePath();
  const body = ctx.createLinearGradient(60, 35, 465, 410);
  body.addColorStop(0, colors.edge);
  body.addColorStop(0.48, colors.surface);
  body.addColorStop(1, '#101016');
  ctx.fillStyle = body;
  ctx.fill();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff4fa';
  ctx.lineWidth = 14;
  ctx.stroke();
  ctx.strokeStyle = colors.accent;
  ctx.lineWidth = 4;
  ctx.stroke();

  ctx.fillStyle = colors.accent;
  ctx.font = '700 63px Pampa Latin';
  ctx.textBaseline = 'middle';
  ctx.fillText('“', 77, 95);
  ctx.fillRect(114, 96, 33, 4);

  const width = 352;
  let lines: string[] = [];
  let fontSize = 54;
  while (fontSize >= 24) {
    ctx.font = `700 ${fontSize}px Pampa Latin, Pampa Hindi, sans-serif`;
    lines = fitLines(ctx, text, width);
    if (lines.length * fontSize * 1.22 <= 214) break;
    fontSize -= 2;
  }
  if (!lines.length || fontSize < 24) throw new Error('Moment sticker quote does not fit.');
  ctx.textAlign = 'center';
  ctx.fillStyle = '#fff7f5';
  const lineHeight = fontSize * 1.22;
  const first = 237 - (lines.length - 1) * lineHeight / 2;
  lines.forEach((line, index) => ctx.fillText(line, 256, first + lineHeight * index, width));

  ctx.fillStyle = colors.soft + '70';
  ctx.fillRect(79, 352, 354, 2);
  ctx.fillStyle = colors.soft;
  ctx.font = '700 20px Pampa Latin';
  ctx.fillText(momentWatermark(username), 256, 380, 352);

  for (const quality of [90, 75, 55]) {
    const output = await canvas.encode('webp', quality);
    if (output.length <= MAX_BYTES) return output;
  }
  throw new Error('Moment sticker exceeds the Telegram file-size limit.');
}

export async function sendMomentSticker(tg: Pick<TelegramClient, 'sendMedia'>, peer: InputPeerLike,
  buffer: Buffer, threadId?: number): Promise<unknown> {
  if (buffer.length < 16 || buffer.length > MAX_BYTES ||
      buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') {
    throw new Error('Invalid Moment sticker payload.');
  }
  // mtcute normalizes this to documentAttributeSticker with inputStickerSetEmpty.
  return tg.sendMedia(peer, { type: 'sticker', file: buffer, fileName: 'pampa-moment.webp',
    fileMime: 'image/webp', alt: '💬' }, { threadId, silent: true });
}
