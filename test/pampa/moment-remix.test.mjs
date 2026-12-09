// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MomentRequests } from '../../dist/modules/pampa/moment/moment.js';
import { renderMomentRemix } from '../../dist/modules/pampa/moment/moment-remix-poster.js';

function fixture() {
  const chat = { type: 'chat', chatType: 'supergroup', id: -1000, isForum: true, inputPeer: {} };
  const author = id => ({ type: 'user', id, displayName: 'Author ' + id });
  const one = author(1), two = author(2), stranger = author(3);
  const reply = (id, threadId = 14) => ({ origin: 'same_chat', id, threadId, isForumTopic: true });
  const setup = { id: 21, chat, sender: one, text: 'Group dead hai?', entities: [], replyToMessage: reply(14) };
  const punchline = { id: 22, chat, sender: two, text: 'Sab seen se attendance laga rahe hain. @PrivateUser', entities: [], replyToMessage: reply(21) };
  const command = { id: 23, chat, sender: stranger, replyToMessage: reply(22) };
  const tg = { getReplyTo: async message => message.id === 23 ? punchline : setup,
    getMessages: async (_peer, ids) => Array.isArray(ids) ? ids.map(id => id === 21 ? setup : punchline) : [punchline] };
  return { chat, one, two, stranger, setup, punchline, command, tg, moments: new MomentRequests() };
}

test('both quoted authors approve before the punchline author can choose one color', async () => {
  const f = fixture();
  const req = await f.moments.request(f.tg, f.chat, f.command, 'remix');
  assert.ok(req.token);
  f.moments.bind(req.token, 50);
  const yes = req.view.buttons[0][0].callback;
  const gold = yes.replace(':yes:', ':gold:');
  const tap = (actor, data) => f.moments.resolve(f.tg, f.chat, actor, 50, data);
  assert.equal((await tap(f.stranger, yes)).status, 'denied');
  assert.equal((await tap(f.two, gold)).status, 'denied');
  assert.equal((await tap(f.two, yes)).status, 'waiting');
  assert.equal((await tap(f.two, yes)).status, 'denied');
  assert.equal((await tap(f.one, yes)).status, 'palette');
  assert.equal((await tap(f.one, gold)).status, 'denied');
  const [result, replay] = await Promise.all([tap(f.two, gold), tap(f.two, gold)]);
  assert.deepEqual(result, { status: 'approved', quote: 'Group dead hai?', secondQuote: 'Sab seen se attendance laga rahe hain.',
    format: 'remix', theme: 'gold', threadId: 14 });
  assert.equal(replay.status, 'expired');
});

test('other topics, edited setup, and decline block Remix posting', async () => {
  for (const mode of ['topic', 'edit', 'decline']) {
    const f = fixture();
    if (mode === 'topic') f.setup.replyToMessage.threadId = 17;
    const req = await f.moments.request(f.tg, f.chat, f.command, 'remix');
    if (mode === 'topic') { assert.equal(req.token, undefined); continue; }
    f.moments.bind(req.token, 50);
    const yes = req.view.buttons[0][0].callback;
    const tap = (actor, data) => f.moments.resolve(f.tg, f.chat, actor, 50, data);
    assert.equal((await tap(f.one, yes)).status, 'waiting');
    assert.equal((await tap(f.two, mode === 'decline' ? yes.replace(':yes:', ':no:') : yes)).status,
      mode === 'decline' ? 'declined' : 'palette');
    if (mode === 'edit') f.setup.text = 'Updated setup.';
    assert.equal((await tap(f.two, yes.replace(':yes:', ':gold:'))).status, mode === 'edit' ? 'changed' : 'expired');
  }
});

test('Moment sticker is a single-quote mode with a short text cap', async () => {
  const f = fixture();
  const req = await f.moments.request(f.tg, f.chat, f.command, 'sticker');
  f.moments.bind(req.token, 50);
  const [yes] = req.view.buttons[0];
  assert.equal(yes.label, 'Approve sticker');
  const palette = await f.moments.resolve(f.tg, f.chat, f.two, 50, yes.callback);
  const result = await f.moments.resolve(f.tg, f.chat, f.two, 50, palette.view.buttons[0][0].callback);
  assert.equal(result.format, 'sticker');
  const long = fixture();
  long.punchline.text = 'a'.repeat(89);
  assert.equal((await long.moments.request(long.tg, long.chat, long.command, 'sticker')).token, undefined);
});

test('Remix renderer emits a square PNG and fits both 110-grapheme panels', async () => {
  for (const [first, second] of [['Group dead hai?', 'Attendance seen se lag rahi hai.'], ['W'.repeat(110), 'क'.repeat(110)]]) {
    const poster = await renderMomentRemix(first, second, 'violet');
    assert.equal(poster.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(poster.readUInt32BE(16), 1080);
    assert.equal(poster.readUInt32BE(20), 1080);
  }
});
