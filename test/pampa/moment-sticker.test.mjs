// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { MOMENT_STICKER_MAX, renderMomentSticker, sendMomentSticker } from '../../dist/modules/pampa/moment/moment-sticker.js';

test('Moment sticker has transparent edges, exact WebP dimensions, and bounded file size', async () => {
  for (const text of ['Group dead nahi hai.', 'सब ऑफलाइन हैं क्या?', 'W'.repeat(MOMENT_STICKER_MAX)]) {
    const buffer = await renderMomentSticker(text, 'sapphire', '@PampaRobot');
    assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
    assert.equal(buffer.toString('ascii', 8, 12), 'WEBP');
    assert.ok(buffer.length <= 512 * 1024);
    const decoded = await loadImage(buffer);
    assert.deepEqual([decoded.width, decoded.height], [512, 512]);
    const ctx = createCanvas(512, 512).getContext('2d');
    ctx.drawImage(decoded, 0, 0);
    assert.equal(ctx.getImageData(0, 0, 1, 1).data[3], 0);
    assert.equal(ctx.getImageData(200, 70, 1, 1).data[3], 255);
  }
  await assert.rejects(renderMomentSticker('', 'gold'), /out of bounds/);
  await assert.rejects(renderMomentSticker('a'.repeat(MOMENT_STICKER_MAX + 1), 'gold'), /out of bounds/);
});

test('Moment sticker uses native mtcute media instead of a document or photo', async () => {
  const sticker = await renderMomentSticker('Accha toh yeh baat hai.', 'violet');
  const peer = { _: 'inputPeerChat', chatId: 333 };
  const tg = { sendMedia: async (...args) => args };
  const args = await sendMomentSticker(tg, peer, sticker, 84);
  assert.deepEqual(args, [peer,
    { type: 'sticker', file: sticker, fileName: 'pampa-moment.webp', fileMime: 'image/webp', alt: '💬' },
    { threadId: 84, silent: true }]);
  await assert.rejects(sendMomentSticker(tg, peer, Buffer.from('invalid')), /Invalid Moment sticker/);
});
