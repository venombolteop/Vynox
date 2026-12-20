// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { stickerByteLimit, transcodeSticker } from '../../dist/modules/pampa/stickers/sticker-transcode.js';

const enabled = (() => {
  try { return /libvpx-vp9/.test(execFileSync(process.env.PAMPA_FFMPEG || 'ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' })); }
  catch { return false; }
})();
const motion = (format) => execFileSync(process.env.PAMPA_FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error',
  '-f', 'lavfi', '-i', 'testsrc2=size=96x80:rate=12:duration=0.75',
  '-threads', '1', ...(format === 'webm' ? ['-c:v', 'libvpx-vp9', '-an'] : ['-loop', '0']), '-f', format, 'pipe:1']);
const render = () => {
  const canvas = createCanvas(160, 80);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#f02357';
  ctx.fillRect(0, 0, 160, 80);
  return canvas.toBuffer('image/png');
};
const tgs = (overrides = {}) => gzipSync(JSON.stringify({ v: '5.7.4', fr: 30, ip: 0, op: 21, w: 512, h: 512,
  layers: [{ ddd: 0, ind: 1, ty: 1, nm: 'sample', sr: 1, sc: '#ff0000', sw: 100, sh: 100,
    ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [128, 128, 0] },
      a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
    ao: 0, ip: 0, op: 21, st: 0, bm: 0 }], ...overrides }));

test('static sticker, PNG conversion and free rotation operate on actual image bytes', { skip: !enabled }, async () => {
  const source = render();
  const sticker = await transcodeSticker(source, 'image', 'kang');
  assert.equal(sticker.kind, 'staticSticker');
  const image = await loadImage(sticker.data);
  assert.deepEqual([image.width, image.height], [512, 512]);
  assert.equal(sticker.data.toString('ascii', 8, 12), 'WEBP');
  const converted = await transcodeSticker(sticker.data, 'static', 'convert');
  assert.equal(converted.data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const vertical = await transcodeSticker(sticker.data, 'static', 'rotate', 90);
  const originalCanvas = createCanvas(512, 512).getContext('2d');
  originalCanvas.drawImage(image, 0, 0);
  const rotatedCanvas = createCanvas(512, 512).getContext('2d');
  rotatedCanvas.drawImage(await loadImage(vertical.data), 0, 0);
  assert.ok(originalCanvas.getImageData(20, 256, 1, 1).data[3] > 230);
  assert.equal(rotatedCanvas.getImageData(20, 256, 1, 1).data[3], 0);
  assert.ok(rotatedCanvas.getImageData(256, 20, 1, 1).data[3] > 230);
  const highRes = createCanvas(1600, 800);
  const highCtx = highRes.getContext('2d');
  highCtx.fillStyle = '#f02357';
  highCtx.fillRect(160, 0, 1280, 800);
  const emoji = await transcodeSticker(highRes.toBuffer('image/png'), 'image', 'kang', 0, { customEmoji: true });
  const emojiImage = await loadImage(emoji.data);
  assert.deepEqual([emojiImage.width, emojiImage.height], [100, 100]);
  const preview = createCanvas(100, 100).getContext('2d');
  preview.drawImage(emojiImage, 0, 0);
  assert.equal(preview.getImageData(50, 10, 1, 1).data[3], 0, 'the aspect-ratio padding is transparent');
  assert.equal(preview.getImageData(2, 50, 1, 1).data[3], 0, 'source alpha survives');
  assert.deepEqual([...preview.getImageData(50, 50, 1, 1).data], [240, 35, 87, 255]);
});

test('phone-size JPEG auto-fits without cropping into a custom emoji', { skip: !enabled }, async () => {
  const ctx = createCanvas(4000, 3000).getContext('2d');
  ctx.fillStyle = '#f02357';
  ctx.fillRect(0, 0, 2000, 3000);
  ctx.fillStyle = '#35a4f0';
  ctx.fillRect(2000, 0, 2000, 3000);
  const result = await transcodeSticker(ctx.canvas.toBuffer('image/jpeg'), 'image', 'kang', 0, { customEmoji: true });
  const image = await loadImage(result.data);
  assert.deepEqual([image.width, image.height], [100, 100]);
  const preview = createCanvas(100, 100).getContext('2d');
  preview.drawImage(image, 0, 0);
  assert.equal(preview.getImageData(50, 10, 1, 1).data[3], 0);
  assert.equal(preview.getImageData(50, 90, 1, 1).data[3], 0);
  assert.ok(preview.getImageData(10, 50, 1, 1).data[0] > 210);
  assert.ok(preview.getImageData(90, 50, 1, 1).data[2] > 210);
});

test('GIF creates bounded VP9 video sticker; rotation keeps motion; video converts to MP4', { skip: !enabled }, async () => {
  const result = await transcodeSticker(motion('gif'), 'gif', 'kang', 0, { customEmoji: true });
  assert.equal(result.kind, 'videoSticker');
  const header = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', 'pipe:0'],
    { input: result.data, encoding: 'utf8' }));
  assert.equal(header.streams.length, 1);
  assert.deepEqual([header.streams[0].codec_name, header.streams[0].width, header.streams[0].height], ['vp9', 100, 100]);
  assert.ok(result.data.length <= 64 * 1024);
  const original = motion('webm');
  const rotated = await transcodeSticker(original, 'webm', 'rotate', 33.5);
  assert.equal(rotated.data.subarray(0, 4).toString('hex'), '1a45dfa3');
  const converted = await transcodeSticker(original, 'webm', 'convert');
  assert.equal(converted.data.toString('ascii', 4, 8), 'ftyp');
  const fromPhone = await transcodeSticker(converted.data, 'video', 'kang');
  assert.equal(fromPhone.kind, 'videoSticker');
  assert.deepEqual([fromPhone.width, fromPhone.height], [512, 512]);
});

test('restricted resource-free animated TGS encodes to GIF and keeps motion when rotated', { skip: !enabled }, async () => {
  const encoded = await transcodeSticker(tgs(), 'tgs', 'convert');
  assert.equal(encoded.kind, 'gif');
  assert.match(encoded.data.toString('ascii', 0, 6), /^GIF8[79]a$/);
  const rotated = await transcodeSticker(tgs(), 'tgs', 'rotate', 45);
  assert.equal(rotated.kind, 'videoSticker');
  assert.equal(rotated.data.subarray(0, 4).toString('hex'), '1a45dfa3');
  await assert.rejects(transcodeSticker(tgs({ assets: [{ id: 'x', p: 'http://example.com/a.png' }] }), 'tgs', 'convert'), /could not be rendered/);
});

test('rejects oversized, mislabelled and unsafe containers or angles before conversion', async () => {
  await assert.rejects(transcodeSticker(Buffer.alloc(13 * 1024 * 1024), 'video', 'kang'), /12 MB/);
  await assert.rejects(transcodeSticker(render(), 'static', 'rotate', -1), /0 to 360/);
  await assert.rejects(transcodeSticker(Buffer.from('#EXTM3U\nhttp://example.invalid/a.mp4'), 'video', 'kang'), /supported/);
  await assert.rejects(transcodeSticker(render(), 'video', 'convert'), /supported/);
});

test('busy three-second video is recompressed for custom emoji without losing its loop duration', { skip: !enabled }, async () => {
  assert.deepEqual([stickerByteLimit(true, true), stickerByteLimit(true, false),
    stickerByteLimit(false, true), stickerByteLimit(false, false)], [64, 256, 128, 512].map(kib => kib * 1024));
  const source = execFileSync(process.env.PAMPA_FFMPEG || 'ffmpeg', ['-hide_banner', '-loglevel', 'error',
    '-filter_threads', '1', '-f', 'lavfi', '-i', 'testsrc2=size=100x100:rate=24:duration=3,noise=alls=90:allf=t+u',
    '-c:v', 'libvpx-vp9', '-threads', '1', '-lossless', '1', '-an', '-f', 'webm', 'pipe:1'], { maxBuffer: 4 * 1024 * 1024 });
  const result = await transcodeSticker(source, 'webm', 'kang', 0, { customEmoji: true });
  assert.equal(result.kind, 'videoSticker');
  assert.ok(result.data.length <= 65_536);
  const { streams, packets, format } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams',
    '-show_packets', '-show_format', '-of', 'json', 'pipe:0'], { input: result.data, encoding: 'utf8' }));
  assert.deepEqual(streams.map(s => [s.codec_name, s.width, s.height]), [['vp9', 100, 100]]);
  assert.ok(packets.length >= 30, 'the result remains animated');
  const duration = Number(format.duration);
  const last = packets.at(-1);
  const lastFrameEnd = Number(last.pts_time) + Number(last.duration_time);
  assert.ok(duration >= 2.9 && duration <= 3.001, `expected a three-second loop, got ${duration}s`);
  assert.ok(lastFrameEnd >= 2.9 && lastFrameEnd <= 3.001, `last frame ended at ${lastFrameEnd}s`);
});
