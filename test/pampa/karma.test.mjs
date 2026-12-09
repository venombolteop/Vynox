// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { applyKarma, karmaCommand, karmaDelta } from '../../dist/modules/pampa/community/karma.js';

const chat = { type: 'chat', chatType: 'supergroup', id: -1001, inputPeer: { _: 'p' } };
const alice = { type: 'user', id: 42, isBot: false, isDeleted: false, displayName: 'Alice' };
const bob = { type: 'user', id: 51, isBot: false, isDeleted: false, displayName: 'Bob' };
const bot = { type: 'user', id: 99, isBot: true, isDeleted: false, displayName: 'HelperBot' };
const adminMember = { status: 'admin', permissions: { banUsers: true } };
const regularMember = { status: 'member' };

function mock(replied, member = adminMember) {
  const client = {
    getReplyTo: async () => replied ?? null,
    getChatMember: async ({ userId }) => userId?.id === 42 ? member : regularMember,
  };
  return client;
}

async function withState(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-karma-'));
  try { return await run(new GroupState(join(dir, 's.sqlite')), dir); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test('karma deltas classify praise, trash and neutral text', () => {
  assert.equal(karmaDelta(' + '), 1);
  assert.equal(karmaDelta('-'), -1);
  assert.equal(karmaDelta('a + b'), 0);
  assert.equal(karmaDelta('- a list item'), 0);
  assert.equal(karmaDelta('thanks a lot'), 1);
  assert.equal(karmaDelta('++'), 1);
  assert.equal(karmaDelta('+1 mate'), 1);
  assert.equal(karmaDelta('noob move'), -1);
  assert.equal(karmaDelta('--'), -1);
  assert.equal(karmaDelta('the weather is fine today'), 0, 'plain talk scores nothing');
  assert.equal(karmaDelta('badminton'), 0, 'words containing keywords do not count');
});

test('applyKarma scores replied members only when enabled and eligible', async () => {
  await withState(async (state) => {
    const client = mock({ chat, id: 90, sender: bob, isService: false });
    const message = { sender: alice, replyToMessage: { origin: 'same_chat', id: 90 }, text: 'thanks!' };
    assert.equal(await applyKarma(client, state, chat, message), undefined);
    assert.equal(state.karma(chat.id, 51), 0, 'karma off by default');
    state.setKarmaOn(chat.id, true);
    await applyKarma(client, state, chat, message);
    assert.equal(state.karma(chat.id, 51), 1);
    await applyKarma(client, state, chat, { ...message, text: 'noob' });
    assert.equal(state.karma(chat.id, 51), 0);
    const up = renderView(await applyKarma(client, state, chat, { ...message, text: '+' })).content;
    assert.match(up, /Karma increased/);
    assert.match(up, /<aside><i>Group reputation<\/i><\/aside>/);
    assert.match(up, /<table bordered striped compact>/);
    assert.match(up, /tg:\/\/user\?id=51/);
    assert.match(up, /tg:\/\/user\?id=42/);
    assert.match(up, /0 → 1/);
    const down = renderView(await applyKarma(client, state, chat, { ...message, text: '-' })).content;
    assert.match(down, /Karma decreased/);
    assert.match(down, /1 → 0/);
    assert.equal(await applyKarma(client, state, chat, { ...message, text: 'hello' }), undefined);
    assert.equal(await applyKarma(client, state, chat, { sender: bob, replyToMessage: { origin: 'same_chat', id: 90 }, text: 'thanks' }), undefined);
    assert.equal(state.karma(chat.id, 51), 0, 'self-karma is blocked');
    const botReply = mock({ chat, id: 91, sender: bot, isService: false });
    await applyKarma(botReply, state, chat, { sender: alice, replyToMessage: { origin: 'same_chat', id: 91 }, text: 'thanks' });
    assert.equal(state.topKarma(chat.id).length, 1, 'bots never score');
    await applyKarma(client, state, chat, { sender: alice, text: 'thanks', replyToMessage: null });
    assert.equal(state.karma(chat.id, 51), 0, 'needs a reply');
  });
});

test('karma command gates the toggle on admins and shows the leaderboard', async () => {
  await withState(async (state) => {
    const admin = mock(null, adminMember);
    const regular = mock(null, regularMember);
    const denied = await karmaCommand(regular, state, chat, { sender: alice }, 'karma', 'on');
    assert.match(denied.featured, /admin/);
    assert.equal(state.karmaOn(chat.id), false);
    await karmaCommand(admin, state, chat, { sender: alice }, 'karma', 'on');
    assert.equal(state.karmaOn(chat.id), true);
    const status = await karmaCommand(admin, state, chat, { sender: alice }, 'karma', '');
    assert.match(status.featured, /Karma is on/);

    state.bumpKarma(chat.id, 51, 'Bob', 5);
    state.bumpKarma(chat.id, 42, 'Alice', 2);
    const board = await karmaCommand(admin, state, chat, { sender: alice }, 'karmastat', '');
    assert.equal(board.rows[0][0], '1. Bob');
    assert.equal(board.rows[0][1], '5');
    const personal = await karmaCommand(mock({ chat, id: 90, sender: alice, isService: false }), state, chat,
      { sender: bob, replyToMessage: { origin: 'same_chat', id: 90 } }, 'karmastat', '');
    assert.match(personal.featured, /Alice has 2 karma/);
  });
});

test('members can explicitly vote via a verified same-chat reply and get a rich score', async () => {
  await withState(async (state) => {
    const target = { chat, id: 90, sender: bob, isService: false };
    const message = { sender: alice, replyToMessage: { origin: 'same_chat', id: 90 } };
    const vote = (arg, original = target, input = message) =>
      karmaCommand(mock(original, regularMember), state, chat, input, 'karma', arg);

    assert.match((await vote('+1')).featured, /off/);
    state.setKarmaOn(chat.id, true);
    const up = await vote('+1');
    assert.match(renderView(up).content, /tg:\/\/user\?id=51/);
    assert.deepEqual(up.rows.slice(2), [['Change', '+1'], ['Score', '0 → 1']]);
    assert.deepEqual((await vote('-1')).rows.slice(2), [['Change', '−1'], ['Score', '1 → 0']]);
    assert.match((await vote('+1', { ...target, sender: alice })).featured, /yourself/);
    for (const invalid of [{ ...target, id: 91 }, { ...target, chat: { ...chat, id: -1002 } },
      { ...target, sender: bot }, { ...target, isService: true }]) {
      assert.match((await vote('+1', invalid)).featured, /Reply to a member/);
    }
    assert.match((await vote('+1', target, { sender: alice })).featured, /Reply to a member/);
    assert.equal(state.karma(chat.id, bob.id), 0);
  });
});

test('a vote at the score cap does not produce a score-change card', async () => {
  await withState(async (state) => {
    state.setKarmaOn(chat.id, true);
    state.bumpKarma(chat.id, bob.id, 'Bob', 9999);
    const client = mock({ chat, id: 90, sender: bob, isService: false }, regularMember);
    const message = { sender: alice, text: '+', replyToMessage: { origin: 'same_chat', id: 90 } };
    assert.equal(await applyKarma(client, state, chat, message), undefined);
    assert.match((await karmaCommand(client, state, chat, message, 'karma', '+1')).featured, /limit/);
    assert.equal(state.karma(chat.id, bob.id), 9999);
  });
});

test('a missing reply does not silently substitute a leaderboard for a member’s score', async () => {
  await withState(async (state) => {
    state.bumpKarma(chat.id, bob.id, 'Bob', 5);
    const view = await karmaCommand(mock(null), state, chat, {
      sender: alice, replyToMessage: { origin: 'same_chat', id: 90 },
    }, 'karmastat', '');
    assert.match(view.featured, /Could not verify/);
  });
});

test('karma scores persist per chat across reopen', async () => {
  await withState(async (state, dir) => {
    state.setKarmaOn(-1001, true);
    state.bumpKarma(-1001, 51, 'Bob', 3);
    state.bumpKarma(-1002, 51, 'Bob', -4);
    const reopened = new GroupState(join(dir, 's.sqlite'));
    assert.equal(reopened.karma(-1001, 51), 3);
    assert.equal(reopened.karma(-1002, 51), -4);
    assert.equal(reopened.karmaOn(-1001), true);
    assert.equal(reopened.karmaOn(-1002), false);
    reopened.close();
  });
});
