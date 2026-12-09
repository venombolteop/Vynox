// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { IMAGE_WAIT_MS, ImageDeadline, ImageTimeout } from '../../dist/modules/pampa/ui/image-deadline.js';
import { deliverView } from '../../dist/modules/pampa/ui/cards.js';

test('media steps share one 15 second budget and expired work never starts', async () => {
  assert.equal(IMAGE_WAIT_MS, 15_000);
  let now = 0;
  const deadline = new ImageDeadline(IMAGE_WAIT_MS, () => now);
  assert.equal(await deadline.run(async () => { now += 13_000; return 'gallery'; }), 'gallery');
  assert.equal(deadline.remainingMs, 2_000);
  now = 15_000;
  let started = false;
  await assert.rejects(deadline.run(async () => { started = true; }), ImageTimeout);
  assert.equal(started, false);
});

test('late photo preparation sends one rich text card, with no late send', async () => {
  let resolvePhoto;
  const hangingPhoto = new Promise(resolve => { resolvePhoto = resolve; });
  const deadline = new ImageDeadline(12);
  const sent = [];
  await deliverView({ title: 'Stats', img: 'https://example.com/photo.jpg', imgViaPhoto: true },
    {}, async card => {
      if (card.attachments) await deadline.run(() => hangingPhoto);
      sent.push(card);
    });
  resolvePhoto('late');
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.match(sent[0].content, /Stats/);
  assert.doesNotMatch(sent[0].content, /<img/);
});


test('image provider fallbacks stop when the shared request is aborted', async () => {
  const { fetchWaifu } = await import('../../dist/modules/pampa/media/waifu.js');
  const stop = new AbortController();
  let attempts = 0;
  const image = await fetchWaifu('waifu', async (_url, { signal }) => {
    attempts++;
    stop.abort();
    assert.equal(signal.aborted, true);
    throw new Error('request cancelled');
  }, 8_000, stop.signal);
  assert.equal(image, null);
  assert.equal(attempts, 1);
});
