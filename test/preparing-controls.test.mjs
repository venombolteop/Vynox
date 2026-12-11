import test from 'node:test';
import assert from 'node:assert/strict';
import { preparingControl } from '../dist/bot/preparing-controls.js';

test('pause and resume during startup reply immediately without enqueuing a mutation', async () => {
  const unused = () => assert.fail('no control or permission RPC needed for an informational reply');
  for (const op of ['pause', 'resume']) {
    const reply = await preparingControl(op, { run: 'one', requestedBy: 2 }, false, unused, unused);
    assert.match(reply.join(' '), /starting/i);
    assert.match((await preparingControl(op, undefined, true, unused, unused)).join(' '), /starting/i);
  }
  assert.equal(await preparingControl('stop', { run: 'one', requestedBy: 2 }, false, unused, unused), undefined);
  assert.equal(await preparingControl('pause', undefined, false, unused, unused), undefined);
});

test('a preparation skip requires the verified requester or admin and cancels only the captured run', async () => {
  const prep = { run: 'captured-run', requestedBy: 4 };
  const denied = await preparingControl('skip', prep, false, async () => false, () => assert.fail('must not skip'));
  assert.match(denied.join(' '), /admin or the requester/);
  const accepted = await preparingControl('skip', prep, false, async id => id === 4,
    run => { assert.equal(run, prep.run); return true; });
  assert.match(accepted.join(' '), /next queued track/);
  const raced = await preparingControl('skip', prep, false, async () => true, () => false);
  assert.match(raced.join(' '), /Playback changed/);
});
