import test from 'node:test';
import assert from 'node:assert/strict';
import { isVerifiedGroupMember, publicPlaybackStartError } from '../dist/modules/music/access.js';

test('skip votes accept restricted members only when membership is verified', () => {
  for (const status of ['member', 'admin', 'creator']) assert.equal(isVerifiedGroupMember({ status }), true);
  assert.equal(isVerifiedGroupMember({ status: 'restricted', isMember: true }), true);
  for (const member of [null, { status: 'left' }, { status: 'restricted' }, { status: 'restricted', isMember: false }]) {
    assert.equal(isVerifiedGroupMember(member), false);
  }
});

test('playback start cards keep known hints but hide raw errors', () => {
  const known = 'This would exceed the 30-track queue.';
  assert.equal(publicPlaybackStartError(new Error(known)), known);
  for (const unsafe of ['Media API: /private/internal.log', known + ' private suffix']) {
    assert.equal(publicPlaybackStartError(new Error(unsafe)), 'Playback could not start. Try again or use /reconnect.');
  }
});
