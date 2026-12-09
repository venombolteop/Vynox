// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Long from 'long';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { parseFilterButtons } from '../../dist/modules/pampa/community/filter-media.js';
import { protectionCommand, guardMessage, FloodBucket } from '../../dist/modules/pampa/moderation/protection.js';

const chat = { type: 'chat', chatType: 'supergroup', id: -10099902, inputPeer: 'group', title: 'Group' };
const alice = { type: 'user', id: 42, firstName: 'Alice', displayName: 'Alice' };
const admin = { status: 'admin', permissions: { deleteMessages: true } };
const message = (more = {}) => ({ id: 8, chat, sender: alice, text: 'test', entities: [], raw: {}, ...more });
const commands = (reply, origin = 'same_chat') => ({
  client: { getChatMember: async () => admin, getReplyTo: async () => reply },
  msg: message({ replyToMessage: { origin, id: 9 } }),
});
const url = (text, url) => ({ _: 'keyboardInlineButton', text, type: { _: 'inlineButtonTypeUrl', url } });
const inputPhoto = { _: 'inputMediaPhoto', id: { _: 'inputPhoto', id: Long.ONE, accessHash: Long.ONE, fileReference: new Uint8Array([1]) } };
const source = (more = {}) => message({ id: 9, text: 'Photo for {first}', media: {
  type: 'photo', get inputMedia() { return { ...inputPhoto }; },
}, raw: { _: 'message', media: { _: 'messageMediaPhoto', spoiler: true } }, ...more });

async function memory(fn) {
  const state = new GroupState(':memory:');
  try { await fn(state); } finally { state.close(); }
}
function trigger(state, supplied, more = {}) {
  const calls = [];
  const result = guardMessage({ tg: { getChatMember: async () => admin, getMessages: async (...args) => {
    calls.push(args);
    return [supplied];
  } }, state, chat, message: message(more), flood: new FloodBucket() });
  return { calls, result };
}

test('explicit filter keyboard parses adjacent rows and rejects unsafe URLs and oversized keyboards', () => {
  const parsed = parseFilterButtons('Hi\n[Help](buttonurl:https://example.org)\n[Rules](buttonurl:https://t.me/rules:same)\n[Docs](buttonurl:https://example.net/docs)');
  assert.equal(parsed.text, 'Hi');
  assert.deepEqual(parsed.buttons.map(row => row.map(button => button.label)), [['Help', 'Rules'], ['Docs']]);
  for (const bad of ['http://example.org', 'javascript:alert(1)', 'https://foo@example.org', 'https://127.0.0.1',
    'https://[::1]', 'https://localhost', 'https://sub.host.internal', 'https://example.org:444', 'https://example.org/ space',
    'https://example.org\\@example.net']) assert.equal(parseFilterButtons(`[Test](buttonurl:${bad})`), null, bad);
  assert.equal(parseFilterButtons(Array(6).fill('[Test](buttonurl:https://example.org)').join('\n')), null);
});

test('replied media preserves caption, spoiler and only regular inline HTTPS buttons on the verified source', async () => memory(async (state) => {
  const original = source({ markup: { type: 'inline', buttons: [[
    url('Help', 'https://example.org/help'),
    { _: 'keyboardInlineButton', text: 'Callback', type: { _: 'inlineButtonTypeCallback', data: Uint8Array.of(1) } },
    { _: 'keyboardInlineButton', text: 'Login', type: { _: 'inlineButtonTypeUrlAuth', url: 'https://example.org' } },
    url('Bad', 'http://example.org'),
  ]] } });
  const { client, msg } = commands(original);
  const result = await protectionCommand(client, state, chat, msg, 'filter', 'test');
  assert.equal(result.title, 'Filter saved');
  const activated = trigger(state, original);
  const response = await activated.result;
  assert.deepEqual(activated.calls, [['group', 9]]);
  assert.deepEqual(response.filterMedia.input.id, inputPhoto.id);
  assert.equal(response.filterMedia.input.spoiler, true);
  assert.equal(response.filterMedia.caption, 'Photo for Alice');
  assert.deepEqual(response.filterMedia.buttons, [[{ label: 'Help', url: 'https://example.org/help' }]]);
  assert.equal(state.getFilterRecord(-100555, 'test'), null);
  const changed = source({ media: { type: 'photo', inputMedia: { ...inputPhoto, id: { ...inputPhoto.id, id: Long.fromInt(123) } } } });
  for (const invalid of [null, source({ id: 10 }), source({ chat: { ...chat, id: -10055 } }),
    source({ isContentProtected: true }), source({ ttlPeriod: 15 }), changed,
    { ...original, text: 'Caption edited' }, { ...original, markup: { type: 'inline', buttons: [[url('Different', 'https://example.org')]] } }]) {
    assert.deepEqual(await trigger(state, invalid).result, {});
  }
}));

test('protected, ephemeral, cross-chat and unsupported sources cannot be saved through /filter', async () => memory(async (state) => {
  for (const [original, origin] of [[source({ isContentProtected: true })],
    [source({ chat: { ...chat, hasContentProtection: true } })], [source({ chat: { ...chat, id: -123 } })],
    [source(), 'other_chat'], [source({ raw: { _: 'message', media: { _: 'messageMediaDocument', ttlSeconds: 15 } } })],
    [source({ media: { type: 'contact', inputMedia: { _: 'inputMediaContact' } } })]]) {
    const { client, msg } = commands(original, origin);
    assert.notEqual((await protectionCommand(client, state, chat, msg, 'filter', 'test')).title, 'Filter saved');
    assert.equal(state.getFilterRecord(chat.id, 'test'), null);
  }
}));

test('sticker captions become an optional follow-up and button-only filters require no source', async () => memory(async (state) => {
  const sticker = source({ media: { type: 'sticker', inputMedia: {
    _: 'inputMediaDocument', id: { ...inputPhoto.id, _: 'inputDocument' },
  } }, raw: { _: 'message' } });
  const { client, msg } = commands(sticker);
  await protectionCommand(client, state, chat, msg, 'filter', 'test hello {first}');
  const response = await trigger(state, sticker).result;
  assert.equal(response.filterMedia.caption, '');
  assert.deepEqual(response.afterFilterMedia.lines, ['hello Alice']);
  const saved = await protectionCommand(client, state, chat, message(), 'filter',
    'test\n[Docs](buttonurl:https://example.org)');
  assert.equal(saved.title, 'Filter saved');
  const textOnly = trigger(state, null);
  assert.equal((await textOnly.result).view.buttons[0][0].label, 'Docs');
  assert.deepEqual(textOnly.calls, []);
  assert.equal((await protectionCommand(client, state, chat, message(), 'stopfilter', '"test"')).title, 'Filter removed');
  assert.equal(state.getFilterRecord(chat.id, 'test'), null);
}));

test('legacy SQLite filters migrate without losing rows; new data survives restart and replacement clears it', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'pampa-filters-'));
  const file = join(tmp, 'test.sqlite');
  try {
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE filters (chat TEXT, trigger TEXT, reply TEXT NOT NULL, PRIMARY KEY(chat,trigger));
      INSERT INTO filters VALUES ('${chat.id}', 'legacy', 'Hello');`);
    db.close();
    let state = new GroupState(file);
    assert.deepEqual(state.getFilterRecord(chat.id, 'legacy'), { reply: 'Hello' });
    state.saveFilter(chat.id, 'test', '', { buttons: [[{ label: 'Docs', url: 'https://example.org' }]] });
    state.close();
    state = new GroupState(file);
    assert.equal(state.getFilterRecord(chat.id, 'test').buttons[0][0].label, 'Docs');
    state.saveFilter(chat.id, 'test', 'Replaced');
    assert.deepEqual(state.getFilterRecord(chat.id, 'test'), { reply: 'Replaced' });
    assert.equal(state.clearFilters(chat.id), 2);
    state.close();
  } finally { await rm(tmp, { recursive: true, force: true }); }
});
