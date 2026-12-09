// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { applyKarma, karmaCommand } from '../../dist/modules/pampa/community/karma.js';

test('both command and natural-reply karma votes can feed the same recap observer', async () => {
  const state = new GroupState(':memory:');
  try {
    const group = { id: -10050 };
    const voter = { type: 'user', id: 121, displayName: 'Dawn' };
    const target = { type: 'user', id: 122, displayName: 'Nila' };
    const message = { sender: voter, replyToMessage: { origin: 'same_chat', id: 42 }, text: '+' };
    const tg = { getReplyTo: async () => ({ chat: group, id: 42, sender: target }) };
    const captured = [];
    const observe = (chatId, sender, member, delta) => captured.push([chatId, sender.id, member.id, delta]);
    await applyKarma(tg, state, group, message, observe);
    assert.deepEqual(captured, [], 'no recap event for ignored votes');
    state.setKarmaOn(group.id, true);
    await applyKarma(tg, state, group, message, observe);
    await karmaCommand(tg, state, group, message, 'karma', '-1', observe);
    assert.deepEqual(captured, [[-10050, 121, 122, 1], [-10050, 121, 122, -1]]);
    assert.equal(state.karma(group.id, target.id), 0);
  } finally {
    state.close();
  }
});
