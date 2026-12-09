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

export async function renderMomentPoster(quote: string, theme: MomentTheme = 'crimson', username?: string): Promise<Buffer> {
  if (!quote.trim() || quote.length > 2048 || Array.from(segment.segment(quote)).length > 220) {
    throw new Error('Moment quote is out of bounds.');
  }
  const { createCanvas } = await canvasEngine();
  const canvas = createCanvas(size, size);
  const ctx = canvas.getContext('2d');
  const colors = momentThemes[theme];

  const background = ctx.createLinearGradient(0, 50, size, size);
  background.addColorStop(0, colors.surface);
  background.addColorStop(0.52, '#101016');
  background.addColorStop(1, colors.edge);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, size, size);
  const glow = ctx.createRadialGradient(1000, 90, 1, 1000, 90, 590);
  glow.addColorStop(0, colors.glow + 'b3');
  glow.addColorStop(1, colors.glow + '00');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = colors.soft + '16';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 36; x < size; x += 56) {
    ctx.moveTo(x, 0); ctx.lineTo(x, size);
    ctx.moveTo(0, x); ctx.lineTo(size, x);
  }
  ctx.stroke();
  ctx.strokeStyle = colors.accent + '69';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(44, 44, 992, 992, 32);
  ctx.stroke();

  ctx.textBaseline = 'middle';
  ctx.fillStyle = colors.accent;
  ctx.fillRect(94, 109, 42, 5);
  ctx.fillStyle = colors.soft;
  ctx.font = '700 25px Pampa Latin';
  ctx.fillText('PAMPA MOMENT', 154, 113);

  ctx.fillStyle = colors.surface;
  ctx.strokeStyle = colors.soft + '43';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(92, 197, 896, 673, 36);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = colors.accent;
  ctx.font = '700 142px Pampa Latin';
  ctx.fillText('“', 134, 324);

  let fontSize = 82;
  let lines: string[] = [];
  while (fontSize >= 30) {
    ctx.font = quoteFont.replace('SIZE', String(fontSize));
    lines = wrap(ctx, quote, 805);
    const last = lines.at(-1) ?? '';
    const orphan = fontSize > 52 && lines.length >= 3 && ctx.measureText(last).width < 220;
    if (lines.length * fontSize * 1.29 <= 413 && !orphan) break;
    fontSize -= 3;
  }
  if (!lines.length || fontSize < 30) throw new Error('Moment quote does not fit the poster.');
  const lineHeight = fontSize * 1.29;
  const first = 592 - (lines.length - 1) * lineHeight / 2;
  ctx.fillStyle = '#fff5f3';
  lines.forEach((line, index) => ctx.fillText(line, 137, first + index * lineHeight, 805));

  ctx.strokeStyle = colors.soft + '4d';
  ctx.beginPath();
  ctx.moveTo(93, 929);
  ctx.lineTo(987, 929);
  ctx.stroke();
  ctx.fillStyle = colors.soft;
  ctx.font = '700 26px Pampa Latin';
  ctx.fillText(momentWatermark(username), 95, 973, 520);
  ctx.textAlign = 'right';
  ctx.fillStyle = colors.soft;
  ctx.fillText('/moment', 985, 973);
  return canvas.encode('png');
}
