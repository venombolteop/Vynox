// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { helpQueryView } from '../../dist/modules/pampa/ui/help.js';
import { fixGroupCommand } from '../../dist/modules/pampa/moderation/fixgroup.js';

const admin = { type: 'user', id: 42 };
const group = { type: 'chat', chatType: 'supergroup', id: -10000001234, inputPeer: 'here' };
const log = { type: 'chat', chatType: 'channel', id: -10000002468, inputPeer: 'logger', username: 'NeverRevealLogger' };
const channel = { type: 'chat', chatType: 'channel', id: -10000002469, inputPeer: 'subscription', username: 'PrivateFixtureHandle' };
const role = permissions => ({ status: 'admin', permissions });
const rights = role({ deleteMessages: true, banUsers: true, postMessages: true });
const values = {
  'flood.limit': '7', 'flood.mode': 'tmute', 'flood.value': '30m', 'blacklist': 'mute',
  'fsub.channel': channel.username, 'log.channel.verified': String(log.id), reports: 'on',
};
function fixture({ settings = values, member = role({}), bot = rights, logger = rights, subscriber = rights,
  getChat, locks = ['gif'], terms = ['never expose a keyword'] } = {}) {
  const calls = [];
  const settingReads = [];
  const tg = {
    async getChat(ref) {
      calls.push(['chat', ref]);
      assert.ok(ref === log.id || ref === '@' + channel.username);
      return getChat ? getChat(ref) : ref === log.id ? log : channel;
    },
    async getChatMember({ chatId, userId }) {
      calls.push(['member', chatId, userId === 'me' ? 'me' : userId.id]);
      if (userId !== 'me') return member;
      if (chatId === log.inputPeer) return logger;
      if (chatId === channel.inputPeer) return subscriber;
      assert.equal(chatId, group.inputPeer);
      return bot;
    },
  };
  const state = {
    setting(id, key) { assert.equal(id, group.id); settingReads.push(key); return settings[key]; },
    locks(id) { assert.equal(id, group.id); return locks; },
    blacklist(id) { assert.equal(id, group.id); return terms; },
  };
  return { tg, state, calls, settingReads };
}
const run = ({ tg, state }, chat = group, sender = admin, args) => fixGroupCommand(tg, state, chat, { sender }, args);
const row = (view, title) => view.detailSections.flatMap(section => section.rows).find(item => item[0] === title)?.[1];

test('fixgroup verifies fresh group and destination permissions without writes or publishing destinations', async () => {
  const f = fixture();
  const view = await run(f);
  assert.match(view.featured, /No issues/);
  assert.match(row(view, 'Antiflood'), /Ready · 7 consecutive messages · tmute 30m/);
  assert.match(row(view, 'Force-subscribe'), /Ready · Channel admin/);
  assert.match(row(view, 'Report logger'), /verified. No test post sent/);
  assert.ok(view.detailSections.every(section => section.titleStyle === 'quote'));
  assert.deepEqual(f.calls[0], ['member', group.inputPeer, admin.id]);
  assert.equal(f.calls.length, 6);
  const serialized = JSON.stringify(view);
  for (const secret of [log.id, log.username, channel.username, 'never expose a keyword']) {
    assert.ok(!serialized.includes(String(secret)));
  }
});

test('fixgroup reports the right missing permission for each active feature', async () => {
  const view = await run(fixture({ bot: role({}), logger: role({}) }));
  for (const title of ['Content locks', 'Force-subscribe', 'Blacklist']) {
    assert.match(row(view, title), /Action needed · Enable Delete Messages/);
  }
  assert.match(row(view, 'Antiflood'), /Action needed · Enable Ban Users/);
  assert.match(row(view, 'Report logger'), /Action needed · Enable Post Messages/);
  assert.match(view.featured, /5 need attention/);
});

test('fixgroup requires a named human admin before any settings or linked-chat reads', async () => {
  for (const membership of [{ status: 'member' }, role({ anonymous: true }), null]) {
    const f = fixture({ member: membership });
    assert.equal((await run(f)).detailSections, undefined);
    assert.deepEqual(f.calls, [['member', group.inputPeer, admin.id]]);
    assert.deepEqual(f.settingReads, []);
  }
  for (const [chat, sender] of [[group, { ...admin, isBot: true }], [group, { ...admin, isDeleted: true }],
    [group, { type: 'chat', id: group.id }], [{ type: 'user', id: 42 }, admin]]) {
    const f = fixture();
    assert.equal((await run(f, chat, sender)).detailSections, undefined);
    assert.deepEqual(f.calls, []);
  }
  const f = fixture();
  assert.match((await run(f, group, admin, '@othergroup')).featured, /without arguments/);
  assert.deepEqual(f.settingReads, []);
});

test('fixgroup labels failed lookups unverified, and never probes a mismatched logger', async () => {
  const down = fixture({ getChat: async () => { throw new Error('private connection data'); } });
  const uncertain = await run(down);
  assert.match(row(uncertain, 'Force-subscribe'), /Not verified/);
  assert.match(row(uncertain, 'Report logger'), /Not verified/);
  assert.doesNotMatch(JSON.stringify(uncertain), /private connection data/);
  const mismatch = fixture({ getChat: ref => ref === log.id ? { ...log, id: group.id } : channel });
  assert.match(row(await run(mismatch), 'Report logger'), /Re-link with \/setlog/);
  assert.ok(!mismatch.calls.some(call => call[1] === log.inputPeer));
});

test('fixgroup distinguishes off features, invalid config and legacy-group limits', async () => {
  const disabled = fixture({ settings: { 'log.channel': '@oldLogger' }, locks: [], terms: [] });
  const view = await run(disabled);
  for (const title of ['Content locks', 'Antiflood', 'Blacklist', 'Force-subscribe', 'Member reports']) {
    assert.match(row(view, title), /^Off/);
  }
  assert.match(row(view, 'Report logger'), /Re-link the old logger/);
  assert.equal(disabled.calls.length, 2);
  const legacy = await run(fixture(), { ...group, chatType: 'group' });
  assert.match(row(legacy, 'Antiflood'), /switch to a supergroup/);
  const invalid = await run(fixture({ settings: { 'flood.limit': '2', 'fsub.channel': 'input not a handle',
    'flood.mode': 'tmute', 'blacklist': 'garbage' } }));
  assert.match(row(invalid, 'Antiflood'), /threshold from 4 to 100/);
  assert.match(row(invalid, 'Blacklist'), /Invalid action/);
  assert.match(row(invalid, 'Force-subscribe'), /Re-link a public channel/);
});

test('fixgroup appears in exact help and renders rich quotes and tables', async () => {
  const help = renderView(helpQueryView('fixgroup')).content;
  assert.match(help, /without changing settings/);
  const report = renderView(await run(fixture())).content;
  assert.match(report, /<aside><i>[^]*?Group protection<\/i><\/aside>/);
  assert.equal((report.match(/<table\b/g) ?? []).length, 2);
});
