// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { PackProgressEdits, packProgressView } from '../../dist/modules/pampa/stickers/pack-progress.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

test('segmented progress reflects actual ready count and does not claim publication at 100%', () => {
  const converting = renderView(packProgressView('Example <pack>', { ready: 32, total: 80, stage: 'converting' })).content;
  assert.match(converting, /▰▰▰▰▱▱▱▱▱▱ {2}40%/);
  assert.match(converting, /32 \/ 80/);
  assert.match(packProgressView('Pack', { ready: 29, total: 50, stage: 'converting' }).rows[1][1], /58%$/);
  assert.match(converting, /Example &lt;pack&gt;/);
  const publishing = packProgressView('Example pack', { ready: 80, total: 80, stage: 'publishing' });
  assert.equal(publishing.featured, 'Publishing pack…');
  assert.deepEqual(publishing.rows[1], ['Progress', '▰▰▰▰▰▰▰▰▰▰  100%']);
  assert.equal(publishing.buttons, undefined, 'no result link before Telegram confirms');
});

test('slow edits coalesce and cannot overwrite the final pack card', async () => {
  const seen = [];
  let resolveStart, resolveEdit;
  const started = new Promise(resolve => { resolveStart = resolve; });
  const inFlight = new Promise(resolve => { resolveEdit = resolve; });
  const queue = new PackProgressEdits(async view => {
    seen.push(view.title);
    resolveStart();
    await inFlight;
  }, 3);
  queue.push({ title: 'First' });
  queue.push({ title: 'Latest' });
  // Use a referenced timer because the production queue intentionally uses unref().
  await Promise.race([started, wait(500).then(() => assert.fail('edit did not start'))]);
  assert.deepEqual(seen, ['Latest']);
  queue.push({ title: 'Stale' });
  let closed = false;
  const done = queue.close().then(() => { closed = true; });
  await Promise.resolve();
  assert.equal(closed, false, 'final edit waits for the outstanding progress edit');
  resolveEdit();
  await done;
  queue.push({ title: 'After final result' });
  await wait(10);
  assert.deepEqual(seen, ['Latest']);
});
