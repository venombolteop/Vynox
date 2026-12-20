import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveMixtape } from '../dist/bot/resolve-mixtape.js';

test('mixtape replay resolves exact public IDs in order, skipping unavailable and substituted results', async () => {
  const ids = ['AbcDef12345', 'XyzAbc67890', 'XyzAbc67891', 'XyzAbc67892', 'XyzAbc67893'];
  const order = [];
  const tracks = await resolveMixtape(ids, async url => {
    const id = new URL(url).searchParams.get('v');
    order.push(id);
    if (id === ids[1]) return [{ source: 'api', id: ids[0], title: 'Wrong video' }];
    if (id === ids[3]) throw Error('Unavailable');
    return [{ id, source: 'api', title: 'Actual track', artist: 'Artist', telegram: { chat: -100, message: 12 }, seconds: 30 }];
  });
  assert.deepEqual(order, ids);
  assert.deepEqual(tracks.map(t => t.id), [ids[0], ids[2], ids[4]]);
  assert.ok(tracks.every(t => !Object.hasOwn(t, 'telegram')));
});

test('mixtape replay is bounded and stops on process cancellation', async () => {
  const abort = new AbortController();
  let called = 0;
  const search = async () => { called++; abort.abort(); return []; };
  assert.deepEqual(await resolveMixtape(Array(16).fill('AbcDef12345'), search), []);
  assert.equal(called, 0);
  assert.deepEqual(await resolveMixtape(Array(8).fill('AbcDef12345'), search, abort.signal), []);
  assert.equal(called, 4);
});
