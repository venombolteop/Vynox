import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackAdmissions, waitForAdmission } from '../dist/playback/admission.js';
import { Rooms } from '../dist/playback/rooms.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
const track = id => ({ id, title: id, source: 'sample', requestedBy: 42, label: 'Fixture' });

test('stopping one pending source lookup does not affect a coalesced read in another group', async () => {
  const admissions = new PlaybackAdmissions();
  const a = admissions.begin(-1, 42);
  const b = admissions.begin(-2, 43);
  const shared = Promise.withResolvers();
  const first = assert.rejects(waitForAdmission(a, () => shared.promise), /cancelled/);
  const other = waitForAdmission(b, () => shared.promise);
  assert.equal(admissions.cancel(-1, a), true);
  await first;
  assert.equal(b.signal.aborted, false);
  admissions.finish(-1, a);
  const fresh = admissions.begin(-1, 44);
  assert.equal(admissions.cancel(-1, a), false);
  admissions.finish(-1, a);
  assert.equal(admissions.get(-1), fresh);
  shared.resolve('Late source result');
  assert.equal(await other, 'Late source result');
});

test('a finished lookup cannot mutate a room when cancelled while waiting for the room lock', async () => {
  const started = [];
  const held = Promise.withResolvers();
  const rooms = new Rooms({
    async start(_id, song) { started.push(song.id); if (song.id === 'hold') await held.promise; },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  });
  const admissions = new PlaybackAdmissions();
  const a = admissions.begin(-1, 42);
  const live = rooms.enqueue(-1, track('hold'));
  await tick();
  const result = await waitForAdmission(a, async () => [track('from-lookup')]);
  const waiting = assert.rejects(rooms.enqueueMany(-1, result, undefined, a.signal), /cancelled/);
  assert.equal(admissions.cancel(-1, a), true);
  held.resolve();
  await Promise.all([waiting, live]);
  assert.deepEqual(started, ['hold']);
  assert.equal(rooms.view(-1).pending.length, 0);
  await rooms.close();
});
