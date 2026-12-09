// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { freshGreetingEvent, GreetingDedupe, greetingForMember, greetingForService, liveGreetingCard } from '../../dist/modules/pampa/community/greetings.js';
import { deliverAnchored } from '../../dist/modules/pampa/ui/anchored-card.js';
import { greetingCommand, greetingCommands } from '../../dist/modules/pampa/community/community.js';

test('old welcome commands and all join-trigger greetings are disabled', () => {
  assert.ok(greetingCommands.every(command => command.endsWith('goodbye')));
  for (const action of ['users_added', 'user_joined_link', 'user_joined_approved', 'user_joined_community']) {
    assert.equal(greetingForService(action), null);
  }
  assert.equal(greetingForService('user_removed'), null);
  assert.equal(greetingForMember('joined'), null);
  assert.equal(greetingForMember('added'), null);
  assert.equal(greetingForMember('left'), 'goodbye');
  for (const action of ['kicked', 'restricted', 'promoted', 'unrestricted', 'other']) {
    assert.equal(greetingForMember(action), null);
  }
  assert.equal(freshGreetingEvent(new Date(1000), 122000), false);
  assert.equal(freshGreetingEvent(new Date(1000), 2500), true);
});

test('both event sources share dedupe without skipping other chats or members', () => {
  const seen = new GreetingDedupe();
  const date = new Date(123000);
  const a = { id: 1, firstName: 'A', isBot: false, isDeleted: false };
  const b = { id: 2, firstName: 'B', isBot: false, isDeleted: false };
  assert.deepEqual(seen.accept(-1, 'goodbye', date, [a, { ...b, isBot: true }]), [a]);
  assert.deepEqual(seen.accept(-1, 'goodbye', new Date(124000), [a, b]), [b]);
  assert.deepEqual(seen.accept(-2, 'goodbye', date, [a]), [a]);
  assert.deepEqual(seen.accept(-1, 'goodbye', new Date(135000), [a]), [a]);
});

test('membership-only goodbye creates a reply anchor and removes only the anchor', async () => {
  const calls = [];
  await deliverAnchored({
    target: {}, groupWithoutAnchor: true,
    anchor: async () => { calls.push('anchor'); return 10; },
    send: async (target) => { calls.push(target); return 11; },
    cleanup: async (id) => { calls.push(['removed', id]); },
  });
  assert.deepEqual(calls, ['anchor', { replyTo: 10, mustReply: true }, ['removed', 10]]);
});

test('goodbye preview uses the configured template without changing state', async () => {
  const state = {
    greeting: () => ({ enabled: false, text: 'Hi {first} in {chat}!' }),
    setGreeting: () => assert.fail('preview must not enable goodbye'),
  };
  const result = await greetingCommand({}, state, { id: -1, title: 'Lab' },
    { sender: { type: 'user', firstName: 'Ayush' } }, 'goodbye', 'preview');
  assert.equal(result.featured, 'Preview · disabled');
  assert.deepEqual(result.lines, ['Hi Ayush in Lab!']);
  assert.deepEqual(liveGreetingCard('goodbye', 'Hi {first} in {chat}!', 'Ayush', 'Lab').lines, result.lines);
});
