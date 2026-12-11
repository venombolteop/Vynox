import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tl } from '@mtcute/node';
import { floodWaitMs, PanelEdits, panelRefreshMs } from '../dist/bot/panel-edits.js';

test('only confirmed render fingerprints match the same chat, artwork, and message', () => {
  const edits = new PanelEdits(() => 0);
  edits.attempt(-1001);
  assert.equal(edits.unchanged(-1001, 10, 'photo1\nmarkup'), false);
  edits.sent(-1001, 10, 'photo1\nmarkup');
  assert.equal(edits.unchanged(-1001, 10, 'photo1\nmarkup'), true);
  assert.equal(edits.unchanged(-1001, 10, 'photo2\nmarkup'), false);
  assert.equal(edits.unchanged(-1001, 10, 'photo1\nchanged'), false);
  assert.equal(edits.unchanged(-1001, 11, 'photo1\nmarkup'), false);
  assert.equal(edits.unchanged(-1002, 10, 'photo1\nmarkup'), false);
});

test('edits have a per-chat floor and background cadence scales with active panels', () => {
  let now = 1;
  const edits = new PanelEdits(() => now);
  edits.attempt(-1001);
  assert.equal(edits.delay(-1001), 1250);
  assert.equal(edits.delay(-1002), 0);
  assert.equal(edits.delay(-1001, 1), 15000);
  assert.equal(edits.delay(-1001, 12), 30000);
  assert.equal(panelRefreshMs(100), 90000);
  now += 1250;
  assert.equal(edits.delay(-1001), 0);
  assert.equal(edits.delay(-1001, 1), 13750);
});

test('real mtcute FLOOD_WAIT errors apply their full server delay without reducing a longer wait', () => {
  let now = 100;
  const edits = new PanelEdits(() => now);
  const flood = n => tl.RpcError.fromTl({ _: 'mt_rpc_error', errorCode: 420, errorMessage: 'FLOOD_WAIT_' + n });
  assert.equal(flood(67).text, 'FLOOD_WAIT_%d');
  assert.equal(floodWaitMs(flood(67)), 67000);
  for (const kind of ['PREMIUM', 'TEST_PHONE']) {
    const err = tl.RpcError.fromTl({ _: 'mt_rpc_error', errorCode: 420, errorMessage: 'FLOOD_' + kind + '_WAIT_42' });
    assert.equal(floodWaitMs(err), 42000);
  }
  assert.equal(floodWaitMs(new Error('FLOOD_WAIT_900')), 0);
  assert.equal(edits.rejected(flood(67)), false);
  now += 5000;
  edits.rejected(flood(4));
  assert.equal(edits.delay(-1001, 1), 62000);
  assert.equal(edits.delay(-1002), 62000);
  now += 62000;
  assert.equal(edits.delay(-1002), 0);
  assert.equal(edits.rejected(new tl.RpcError(400, 'MESSAGE_NOT_MODIFIED')), true);
});
