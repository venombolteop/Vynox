// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { createRequire } from 'node:module';
import type { SKRSContext2D } from '@napi-rs/canvas';
import { momentThemes, momentWatermark, type MomentTheme } from './moment-themes.js';

const require = createRequire(import.meta.url);
const size = 1080;
const segment = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const quoteFont = '700 SIZEpx Pampa Latin, Pampa Hindi, sans-serif';

let engine: Promise<typeof import('@napi-rs/canvas')> | undefined;
function canvasEngine() {
  return engine ??= import('@napi-rs/canvas').then(canvas => {
    const fonts = [
      ['@fontsource/noto-sans/files/noto-sans-latin-700-normal.woff2', 'Pampa Latin'],
      ['@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff2', 'Pampa Hindi'],
    ] as const;
    for (const [file, family] of fonts) {
      if (!canvas.GlobalFonts.has(family) && !canvas.GlobalFonts.registerFromPath(require.resolve(file), family)) {
        throw new Error('Moment fonts could not be loaded.');
      }
    }
    return canvas;
  });
}

function wrap(ctx: SKRSContext2D, quote: string, maxWidth: number): string[] {
  const lines: string[] = [];
  let line = '';
  const fits = (value: string) => ctx.measureText(value).width <= maxWidth;
  for (const word of quote.split(' ')) {
    if (!word) continue;
    const next = line ? line + ' ' + word : word;
    if (fits(next)) { line = next; continue; }
    if (line) { lines.push(line); line = ''; }
    if (fits(word)) { line = word; continue; }
    // Break an unspaced token only between visible characters.
    for (const { segment: part } of segment.segment(word)) {
      if (line && !fits(line + part)) { lines.push(line); line = ''; }
      line += part;
    }
  }
  if (line) lines.push(line);
  return lines;
}

export async function renderMomentRemix(setup: string, punchline: string, theme: MomentTheme = 'crimson', username?: string): Promise<Buffer> {
  const quotes = [setup, punchline].map(line => line.replace(/\s+/gu, ' ').trim());
  if (quotes.some(line => !line || line.length > 2048 || Array.from(segment.segment(line)).length > 110)) {
    throw new Error('Moment remix quote is out of bounds.');
  }
  const { createCanvas } = await canvasEngine();
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const colors = momentThemes[theme];
  const bg = ctx.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, colors.surface);
  bg.addColorStop(0.55, '#101016');
  bg.addColorStop(1, colors.edge);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = colors.soft + '22';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -size; x < size; x += 72) {
    ctx.moveTo(x, 0); ctx.lineTo(x + size, size);
  }
  ctx.stroke();
  ctx.strokeStyle = colors.accent + '75';
  ctx.beginPath();
  ctx.roundRect(40, 40, 1000, 1000, 36);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = colors.accent;
  ctx.fillRect(93, 100, 38, 5);
  ctx.font = '700 27px Pampa Latin';
  ctx.fillText('MOMENT REMIX', 153, 104);

  quotes.forEach((quote, i) => {
    const x = i ? 172 : 92, y = i ? 555 : 172;
    const w = 816, h = 335;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 29);
    ctx.fillStyle = i ? colors.edge : colors.surface;
    ctx.strokeStyle = colors.accent + (i ? 'bd' : '69');
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    const tail = i ? x + w - 80 : x + 80;
    ctx.moveTo(tail - 20, y + h - 2);
    ctx.lineTo(tail + (i ? 24 : -24), y + h + 19);
    ctx.lineTo(tail + 20, y + h - 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.font = '700 27px Pampa Latin';
    ctx.fillStyle = i ? colors.soft : colors.accent;
    ctx.fillText(i ? '02   PUNCHLINE' : '01   SETUP', x + 37, y + 50);
    let fontSize = 74;
    let lines: string[] = [];
    while (fontSize >= 29) {
      ctx.font = quoteFont.replace('SIZE', String(fontSize));
      lines = wrap(ctx, quote, w - 78);
      if (lines.length * fontSize * 1.25 <= 212) break;
      fontSize -= 3;
    }
    if (!lines.length || fontSize < 29) throw new Error('Moment remix quote does not fit the poster.');
    ctx.fillStyle = '#fff5f3';
    const start = y + 195 - (lines.length - 1) * fontSize * 1.25 / 2;
    lines.forEach((line, index) => ctx.fillText(line, x + 37, start + index * fontSize * 1.25, w - 78));
  });

  ctx.fillStyle = colors.soft;
  ctx.font = '700 25px Pampa Latin';
  ctx.fillText(momentWatermark(username), 93, 977, 510);
  ctx.textAlign = 'right';
  ctx.fillText('/moment remix', 987, 977);
  return canvas.encode('png');
}
