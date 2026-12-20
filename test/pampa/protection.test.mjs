// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import {
  FloodBucket, formatAfkDuration, guardMessage, guardSubscription as runSubscriptionGate, isLockName, lockNames, lockedKind,
  matchesTrigger, parseList, parsePunish, protectionCommand, punishLabel, renderFilter,
} from '../../dist/modules/pampa/moderation/protection.js';

const guardSubscription = (ctx) => runSubscriptionGate({ publish: async () => {}, ...ctx });

const chat = { type: 'chat', chatType: 'supergroup', id: -1001, title: 'Test Group', inputPeer: { _: 'peer' } };
const alice = { type: 'user', id: 42, isBot: false, isDeleted: false, displayName: 'Alice', firstName: 'Alice', lastName: null, username: 'alice' };
const bob = { type: 'user', id: 51, isBot: false, isDeleted: false, displayName: 'Bob', firstName: 'Bob', lastName: null, username: null };
const regularMember = { status: 'member' };
const adminMember = { status: 'admin', permissions: { deleteMessages: true, banUsers: true, pinMessages: true, inviteUsers: true, addAdmins: false } };
const creatorMember = { status: 'creator' };

function fakeMessage(overrides = {}) {
  return {
    id: 100, isOutgoing: false, isService: false, chat,
    sender: alice, text: 'hello', media: null, entities: [], forward: null, viaBot: null,
    raw: {}, replyToMessage: null, ...overrides,
  };
}

function mockClient(options = {}) {
  const calls = { deleted: [], restricted: [], banned: [], kicked: [], sent: [], ranks: [], rights: [], unpinnedAll: 0 };
  const userMembership = options.member ?? regularMember;
  const botMembership = options.bot ?? adminMember;
  const channelMember = Object.hasOwn(options, 'channelMember') ? options.channelMember : regularMember;
  const client = {
    getChatMember: async ({ chatId, userId }) => {
      if (chatId === 'joinhere' || chatId === -100555 || chatId?._ === 'channel-peer') {
        if (options.channelModerator && userId?.id === alice.id) return options.channelModerator;
        if (options.channelThrows) throw new Error('CHANNEL_PRIVATE');
        return userId === 'me' ? { status: 'admin', permissions: { banUsers: true, postMessages: options.channelCanPost ?? false } }
          : typeof channelMember === 'function' ? channelMember() : channelMember;
      }
      if (userId === 'me') return botMembership;
      return userId?.id === 42 ? userMembership : (options.otherMember ?? regularMember);
    },
    getChat: async () => ({ type: 'chat', chatType: 'channel', id: -100555, username: 'joinhere', title: 'Join Here', inputPeer: { _: 'channel-peer' } }),
    getUser: async () => bob,
    getReplyTo: async () => options.replied ?? null,
    getMessages: async () => [],
    deleteMessages: async (messages) => { calls.deleted.push(messages.map(m => m.id)); },
    deleteMessagesById: async (_chatId, ids) => { calls.deleted.push(ids); },
    restrictChatMember: async (params) => { calls.restricted.push(params); },
    banChatMember: async (params) => { calls.banned.push(params); },
    kickChatMember: async (params) => { calls.kicked.push(params); },
    editChatMemberRank: async (params) => { calls.ranks.push(params); },
    editAdminRights: async (params) => { calls.rights.push(params); },
    exportInviteLink: async () => ({ link: 'https://t.me/+abc123' }),
    iterHistory: async function* () {
      for (const id of options.history ?? []) yield { id };
    },
    unpinAllMessages: async () => { calls.unpinnedAll += 1; },
  };
  return { client, calls };
}

async function withState(run) {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-protection-'));
  try { return await run(new GroupState(join(dir, 'state.sqlite')), dir); }
  finally { await rm(dir, { recursive: true, force: true }); }
}

test('punishment parsing accepts old VenomRobot modes and durations', () => {
  assert.deepEqual(parsePunish('del'), { mode: 'delete' });
  assert.deepEqual(parsePunish('warn'), { mode: 'warn' });
  assert.deepEqual(parsePunish('tban 2h'), { mode: 'tban', value: '2h' });
  assert.equal(parsePunish('tban'), null);
  assert.equal(parsePunish('nonsense'), null);
  assert.equal(punishLabel({ mode: 'tmute', value: '30m' }), 'tmute 30m');
  assert.equal(punishLabel({ mode: 'ban' }), 'ban');
});

test('trigger matching is whole-word and case-insensitive', () => {
  assert.ok(matchesTrigger('hey SPAM please', 'spam'));
  assert.ok(matchesTrigger('spam', 'spam'));
  assert.ok(!matchesTrigger('spammed', 'spam'));
  assert.ok(!matchesTrigger('clean text', 'spam'));
});

test('filter templates render placeholders and %%% variants', () => {
  const rendered = renderFilter('Hi {first}, welcome to {chatname} (#{id})', bob, chat);
  assert.equal(rendered, 'Hi Bob, welcome to Test Group (#51)');
  assert.equal(renderFilter('@{username}', bob, chat), '@Bob');
  const picked = new Set();
  let n = 0;
  for (let i = 0; i < 40; i += 1) picked.add(renderFilter('a%%%b', bob, chat, (min, max) => min + (n++ % (max - min))));
  assert.deepEqual([...picked].sort(), ['a', 'b']);
});

test('parse list dedupes, lowercases, bounds input', () => {
  assert.deepEqual(parseList('Spam\nspam\n Ads \n'), ['spam', 'ads']);
  assert.deepEqual(parseList('x'.repeat(70)), []);
  assert.deepEqual(parseList(Array.from({ length: 30 }, (_, i) => `w${i}`).join('\n')).length, 20);
});

test('lock names and message kinds agree', () => {
  assert.ok(isLockName('gif'));
  assert.ok(!isLockName('button'));
  assert.deepEqual([...lockNames].length, 21);
  assert.ok(lockedKind(fakeMessage({ media: { type: 'photo' } }), 'photo'));
  assert.ok(lockedKind(fakeMessage({ media: { type: 'video', isAnimation: true } }), 'gif'));
  assert.ok(lockedKind(fakeMessage({ media: { type: 'video', isRound: true } }), 'videonote'));
  assert.ok(lockedKind(fakeMessage({ media: { type: 'video' } }), 'video'));
  assert.ok(!lockedKind(fakeMessage({ media: { type: 'video', isAnimation: true } }), 'video'));
  assert.ok(lockedKind(fakeMessage({ entities: [{ kind: 'url' }] }), 'url'));
  assert.ok(lockedKind(fakeMessage({ viaBot: { id: 9 } }), 'inline'));
  assert.ok(lockedKind(fakeMessage({ forward: { sender: { type: 'chat', id: -100 } } }), 'forwardchannel'));
});

test('flood bucket counts consecutive messages per user and chat', () => {
  const flood = new FloodBucket();
  assert.ok(!flood.hit(-1001, 42, 3));
  assert.ok(!flood.hit(-1001, 42, 3));
  assert.ok(!flood.hit(-1001, 42, 3));
  assert.ok(flood.hit(-1001, 42, 3), 'the message after the limit trips the bucket');
  assert.ok(!flood.hit(-1001, 42, 3));
  assert.ok(!flood.hit(-1002, 42, 3));
  assert.ok(!flood.hit(-1001, 0, 0));
});

test('group state persists protection data per chat across reopen', async () => {
  await withState(async (state, dir) => {
    state.setSetting(-1001, 'flood.limit', '5');
    state.setLock(-1001, 'photo', true);
    state.addBlacklist(-1001, ['spam']);
    state.saveFilter(-1001, 'hi', 'Hello!');
    state.approve(-1001, 42);
    state.setAfk(-1001, 42, 'brb', 1000);
    state.setSetting(-1002, 'flood.limit', '9');
    const reopened = new GroupState(join(dir, 'state.sqlite'));
    assert.equal(reopened.setting(-1001, 'flood.limit'), '5');
    assert.equal(reopened.setting(-1002, 'flood.limit'), '9');
    assert.deepEqual(reopened.locks(-1001), ['photo']);
    assert.deepEqual(reopened.blacklist(-1001), ['spam']);
    assert.equal(reopened.getFilter(-1001, 'hi'), 'Hello!');
    assert.ok(reopened.isApproved(-1001, 42));
    assert.ok(!reopened.isApproved(-1002, 42));
    assert.deepEqual(reopened.afk(-1001, 42), { reason: 'brb', since: 1000 });
    assert.ok(reopened.removeFilter(-1001, 'hi'));
    assert.equal(reopened.removeBlacklist(-1001, ['spam']), 1);
    assert.ok(reopened.setLock(-1001, 'photo', false) === undefined);
    assert.deepEqual(reopened.locks(-1001), []);
    reopened.close();
  });
});

test('guard deletes blacklisted words and honours the configured action', async () => {
  await withState(async (state) => {
    state.addBlacklist(chat.id, ['spam']);
    const { client, calls } = mockClient();
    const result = await guardMessage({ tg: client, state, chat, message: fakeMessage({ text: 'total spam here' }), flood: new FloodBucket() });
    assert.deepEqual(calls.deleted, [[100]]);
    assert.equal(result.view, undefined);
    assert.equal(result.blocked, true);
    state.setSetting(chat.id, 'blacklist', 'warn');
    const warned = await guardMessage({ tg: client, state, chat, message: fakeMessage({ id: 101, text: 'SPAM again' }), flood: new FloodBucket() });
    assert.equal(warned.view.title, 'Blacklist hit');
    assert.equal(state.warns(chat.id, 42).total, 1);
    assert.deepEqual(calls.deleted, [[100], [101]]);
  });
});

test('guard answers saved filters with rendered text', async () => {
  await withState(async (state) => {
    state.saveFilter(chat.id, 'rules', 'Read the pinned rules, {first}!');
    const { client, calls } = mockClient();
    const result = await guardMessage({ tg: client, state, chat, message: fakeMessage({ text: 'what are the rules here' }), flood: new FloodBucket() });
    assert.deepEqual(result.view.lines, ['Read the pinned rules, Alice!']);
    assert.deepEqual(calls.deleted, []);
  });
});

test('guard applies the flood action after the limit', async () => {
  await withState(async (state) => {
    state.setSetting(chat.id, 'flood.limit', '2');
    state.setSetting(chat.id, 'flood.mode', 'ban');
    const { client, calls } = mockClient();
    const flood = new FloodBucket();
    await guardMessage({ tg: client, state, chat, message: fakeMessage({ id: 1, text: 'one' }), flood });
    await guardMessage({ tg: client, state, chat, message: fakeMessage({ id: 2, text: 'two' }), flood });
    const third = await guardMessage({ tg: client, state, chat, message: fakeMessage({ id: 3, text: 'three' }), flood });
    assert.equal(third.view.title, 'Anti-flood');
    assert.equal(third.blocked, true);
    assert.equal(calls.banned.length, 1);
    assert.deepEqual(calls.deleted, []);
  });
});

test('guard deletes locked media and stays silent', async () => {
  await withState(async (state) => {
    state.setLock(chat.id, 'photo', true);
    const { client, calls } = mockClient();
    const result = await guardMessage({ tg: client, state, chat, message: fakeMessage({ media: { type: 'photo' } }), flood: new FloodBucket() });
    assert.deepEqual(result, { blocked: true });
    assert.deepEqual(calls.deleted, [[100]]);
  });
});

test('guard bypasses admins and approved members', async () => {
  await withState(async (state) => {
    state.addBlacklist(chat.id, ['spam']);
    state.setLock(chat.id, 'photo', true);
    const adminRun = mockClient({ member: adminMember });
    const adminResult = await guardMessage({ tg: adminRun.client, state, chat, message: fakeMessage({ text: 'spam', media: { type: 'photo' } }), flood: new FloodBucket() });
    assert.deepEqual(adminResult, {});
    assert.deepEqual(adminRun.calls.deleted, []);
    state.approve(chat.id, 42);
    const approvedRun = mockClient();
    const approvedResult = await guardMessage({ tg: approvedRun.client, state, chat, message: fakeMessage({ text: 'spam' }), flood: new FloodBucket() });
    assert.deepEqual(approvedResult, {});
  });
});

test('guard surfaces AFK status with seconds when replying to an away member', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 200_000 });
  await withState(async (state) => {
    state.setAfk(chat.id, 51, 'sleeping', Date.now() - 122_000);
    const { client } = mockClient({ replied: { chat, id: 90, sender: bob } });
    const result = await guardMessage({
      tg: client, state, chat,
      message: fakeMessage({ replyToMessage: { origin: 'same_chat', id: 90 } }),
      flood: new FloodBucket(),
    });
    assert.equal(result.view.title, 'AFK status');
    assert.deepEqual(result.view.rows.find(([key]) => key === 'Away'), ['Away', '2m 2s']);
    assert.equal(result.blocked, undefined);
    assert.ok(result.view.rows.some(([key, value]) => key === 'Reason' && value === 'sleeping'));
  });
});

test('guard clears own AFK on the next message and sends one return card', async () => {
  await withState(async (state) => {
    state.setAfk(chat.id, 42, 'brb', Date.now() - 75_000);
    state.setAfk(-10099, 42, 'elsewhere');
    const { client } = mockClient();
    const run = () => guardMessage({ tg: client, state, chat, message: fakeMessage({ text: 'back' }), flood: new FloodBucket() });
    const results = await Promise.all([run(), run()]);
    const returned = results.map(result => result.afkReturn).filter(Boolean);
    assert.equal(returned.length, 1);
    assert.equal(returned[0].title, 'Welcome back');
    assert.ok(returned[0].rows.some(([key, value]) => key === 'Time away' && value === '1m 15s'));
    assert.match(renderView(returned[0]).content, /tg:\/\/user\?id=42/);
    assert.equal(state.afk(chat.id, 42), undefined);
    assert.equal(state.afk(-10099, 42)?.reason, 'elsewhere');
    assert.deepEqual(await run(), {});
  });
});

test('AFK elapsed time includes seconds and all explicit clear commands work without admin access', async () => {
  assert.equal(formatAfkDuration(0, 12_000), '12s');
  assert.equal(formatAfkDuration(0, 60_000), '1m 0s');
  assert.equal(formatAfkDuration(0, 72_912), '1m 12s');
  assert.equal(formatAfkDuration(0, 3_672_000), '1h 1m 12s');
  await withState(async state => {
    const { client } = mockClient({ member: regularMember });
    for (const [cmd, arg] of [['back', ''], ['unafk', ''], ['afk', 'off']]) {
      state.setAfk(chat.id, 42, 'brb');
      state.setAfk(chat.id, 51, 'unrelated');
      const cleared = await protectionCommand(client, state, chat, fakeMessage(), cmd, arg);
      assert.equal(cleared.title, 'Welcome back');
      assert.equal(state.afk(chat.id, 42), undefined);
      assert.equal(state.afk(chat.id, 51)?.reason, 'unrelated');
    }
    const twice = await protectionCommand(client, state, chat, fakeMessage(), 'back', '');
    assert.equal(twice.title, 'AFK off');
  });
});

test('fsub deletes only confirmed nonmembers and rechecks a newly joined member', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 10_000 });
  await withState(async (state) => {
    state.setSetting(chat.id, 'fsub.channel', 'joinhere');
    let joined = false;
    let checks = 0;
    const { client, calls } = mockClient({
      channelMember: () => { checks++; return joined ? regularMember : null; },
    });
    const forum = { ...chat, isForum: true };
    const run = (id) => guardSubscription({
      tg: client, state, chat: forum, message: fakeMessage({ id, chat: forum, replyToMessage: { threadId: 7 } }),
      publish: async (peer, view, thread) => { calls.sent.push({ peer, thread, html: renderView(view).content }); },
    });
    const first = await run(1);
    assert.equal(first.delete, true);
    assert.equal(calls.sent.length, 0, 'nudge waits until deletion succeeds');
    await first.afterDelete();
    assert.equal(calls.sent.length, 1);
    assert.equal(calls.sent[0].peer, chat.inputPeer);
    assert.equal(calls.sent[0].thread, 7);
    assert.match(calls.sent[0].html, /<table bordered striped compact>/);
    assert.match(calls.sent[0].html, /href="tg:\/\/user\?id=42"/);
    assert.match(calls.sent[0].html, /url="https:\/\/t.me\/joinhere"/);
    const repeat = await run(2);
    assert.equal(repeat.delete, true);
    await repeat.afterDelete();
    assert.equal(checks, 1, 'reuses a brief negative check');
    assert.equal(calls.sent.length, 1, 'does not repeat the nudge immediately');

    joined = true;
    t.mock.timers.tick(2_001);
    assert.deepEqual(await run(3), {}, 'messages work after joining without an unmute');
    assert.equal(checks, 2);
    assert.deepEqual(calls.restricted, []);
  });
});

test('fsub checks slash commands and slash-prefixed text without normal guard side effects', async () => {
  await withState(async (state) => {
    state.setSetting(chat.id, 'fsub.channel', 'joinhere');
    state.setAfk(chat.id, alice.id, 'away');
    const { client, calls } = mockClient({ channelMember: null });
    for (const text of ['/notes', '/random-slash-text']) {
      const result = await guardSubscription({ tg: client, state, chat, message: fakeMessage({ text }) });
      assert.equal(result.delete, true);
      assert.ok(state.afk(chat.id, alice.id), 'fsub gate must not run AFK/flood/filter logic');
    }
    const admin = mockClient({ member: adminMember, channelMember: null });
    assert.deepEqual(await guardSubscription({
      tg: admin.client, state, chat, message: fakeMessage({ text: '/fsub off' }),
    }), {}, 'group admins are not subject to the subscription gate');
    assert.deepEqual(calls.restricted, []);
  });
});

test('fsub fails open when membership is unknown and does not penalize restricted channel members', async () => {
  await withState(async (state) => {
    state.setSetting(chat.id, 'fsub.channel', 'joinhere');
    for (const options of [{ channelThrows: true }, { channelMember: { status: 'restricted', isMember: true } }]) {
      const { client, calls } = mockClient(options);
      assert.deepEqual(await guardSubscription({
        tg: client, state, chat, message: fakeMessage(),
      }), {});
      assert.deepEqual(calls.restricted, []);
      assert.deepEqual(calls.deleted, []);
      assert.deepEqual(calls.sent, []);
    }
  });
});

test('fsub restart and disabling never leave or clear a Telegram mute', async () => {
  await withState(async (state, dir) => {
    state.setSetting(chat.id, 'fsub.channel', 'joinhere');
    const before = mockClient({ channelMember: null });
    const pending = await guardSubscription({
      tg: before.client, state, chat, message: fakeMessage(),
    });
    assert.equal(pending.delete, true);
    state.close();
    const reopened = new GroupState(join(dir, 'state.sqlite'));
    try {
      const after = mockClient({ channelMember: regularMember });
      assert.deepEqual(await guardSubscription({
        tg: after.client, state: reopened, chat, message: fakeMessage(),
      }), {}, 'nothing needs recovery after a bot restart');

      const creator = mockClient({ member: creatorMember });
      await protectionCommand(creator.client, reopened, chat, fakeMessage(), 'fsub', 'off');
      assert.equal(reopened.setting(chat.id, 'fsub.channel'), undefined);
      const nonmember = mockClient({ channelMember: null });
      assert.deepEqual(await guardSubscription({
        tg: nonmember.client, state: reopened, chat, message: fakeMessage(),
      }), {});
      for (const run of [before, after, creator, nonmember]) assert.deepEqual(run.calls.restricted, []);
    } finally { reopened.close(); }
  });
});

test('protection commands enforce admin rights and persist state', async () => {
  await withState(async (state) => {
    const outsider = mockClient({ member: regularMember });
    const denied = await protectionCommand(outsider.client, state, chat, fakeMessage(), 'setflood', '5');
    assert.equal(denied.title, 'Admin needed');

    const adminRun = mockClient({ member: adminMember });
    const locked = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'lock', 'gif');
    assert.equal(locked.title, 'Locked');
    assert.deepEqual(state.locks(chat.id), ['gif']);
    const unlocked = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'unlock', 'gif');
    assert.equal(unlocked.title, 'Unlocked');
    assert.deepEqual(state.locks(chat.id), []);
    const bad = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'lock', 'button');
    assert.equal(bad.title, 'Lock types');

    await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'addblacklist', 'spam\nScam');
    assert.deepEqual(state.blacklist(chat.id), ['scam', 'spam']);
    const mode = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'blacklistmode', 'tban 1h');
    assert.ok(mode.featured.includes('tban 1h'));
    assert.equal(state.setting(chat.id, 'blacklist'), 'tban 1h');

    await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'filter', 'hi Hello {first}');
    assert.equal(state.getFilter(chat.id, 'hi'), 'Hello {first}');
    const blocked = await protectionCommand(outsider.client, state, chat, fakeMessage(), 'stop', 'hi');
    assert.equal(blocked.title, 'Admin needed');
    assert.equal(state.getFilter(chat.id, 'hi'), 'Hello {first}');
    const stopped = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'stop', 'hi');
    assert.equal(stopped.title, 'Filter removed');
    assert.equal(state.getFilter(chat.id, 'hi'), undefined);

    const flood = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'setflood', '7');
    assert.ok(flood.featured.includes('7'));
    assert.equal(state.setting(chat.id, 'flood.limit'), '7');
    const badFlood = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'setflood', '2');
    assert.equal(badFlood.title, 'Anti-flood');

    const afk = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'afk', 'lunch');
    assert.equal(afk.title, 'AFK on');
    assert.equal(state.afk(chat.id, 42)?.reason, 'lunch');
  });
});

test('approvals, fsub and destructive resets gate on role and confirmation', async () => {
  await withState(async (state) => {
    const adminRun = mockClient({ member: adminMember, replied: { chat, id: 90, sender: bob } });
    const approved = await protectionCommand(adminRun.client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 90 } }), 'approve', '');
    assert.equal(approved.title, 'Member approved');
    assert.ok(state.isApproved(chat.id, 51));
    const status = await protectionCommand(adminRun.client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 90 } }), 'approval', '');
    assert.equal(status.title, 'Approval status');

    const fsubDenied = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'fsub', 'joinhere');
    assert.equal(fsubDenied.title, 'Group creator only');

    const creatorRun = mockClient({ member: creatorMember });
    const noDeleteRights = mockClient({ member: creatorMember, bot: { status: 'admin', permissions: {} } });
    const noDelete = await protectionCommand(noDeleteRights.client, state, chat, fakeMessage(), 'fsub', 'joinhere');
    assert.equal(noDelete.title, 'Delete messages permission needed');
    assert.equal(state.setting(chat.id, 'fsub.channel'), undefined);
    const fsub = await protectionCommand(creatorRun.client, state, chat, fakeMessage(), 'fsub', 'https://t.me/joinhere');
    assert.equal(fsub.title, 'Force-subscribe');
    assert.equal(state.setting(chat.id, 'fsub.channel'), 'joinhere');

    state.saveFilter(chat.id, 'a', 'x');
    state.saveFilter(chat.id, 'b', 'y');
    const preview = await protectionCommand(creatorRun.client, state, chat, fakeMessage(), 'removeallfilters', '');
    assert.equal(preview.title, 'Clear filters');
    assert.deepEqual(state.listFilters(chat.id), ['a', 'b']);
    const cleared = await protectionCommand(creatorRun.client, state, chat, fakeMessage(), 'removeallfilters', 'confirm');
    assert.equal(cleared.title, 'Filters cleared');
    assert.deepEqual(state.listFilters(chat.id), []);

    const creatorOnly = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'unapproveall', 'confirm');
    assert.equal(creatorOnly.title, 'Group creator only');
  });
});

test('reports stay off until enabled and require a reply', async () => {
  await withState(async (state) => {
    const adminRun = mockClient({ member: adminMember, replied: { chat, id: 90, sender: bob } });
    const off = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'report', 'bad user');
    assert.equal(off.title, 'Reports');
    await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'reports', 'on');
    const noReply = await protectionCommand(adminRun.client, state, chat, fakeMessage(), 'report', '');
    assert.equal(noReply.title, 'Reports');
    const filed = await protectionCommand(adminRun.client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 90 } }), 'report', 'flooding');
    assert.equal(filed.title, 'Report filed');
  });
});



test('reports publish a rich log only to the same configured channel', async () => {
  await withState(async state => {
    state.setSetting(chat.id, 'reports', 'on');
    state.setSetting(chat.id, 'log.channel.verified', '-100555');
    const { client } = mockClient({ channelCanPost: true,
      replied: fakeMessage({ id: 81, sender: bob, link: 'https://t.me/c/2390002222/81' }) });
    client.getChatMember = async ({ userId }) => {
      assert.equal(userId, 'me', 'ordinary reports do not look up the reporter’s admin role');
      return { status: 'admin', permissions: { postMessages: true } };
    };
    const sent = [];
    const view = await protectionCommand(client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 81 } }), 'report', 'Spam <tag>',
      async (peer, card) => { sent.push({ peer, html: renderView(card).content }); });
    assert.equal(view.title, 'Report filed');
    assert.equal(sent.length, 1);
    assert.deepEqual(sent[0].peer, { _: 'channel-peer' });
    assert.match(sent[0].html, /https:\/\/t\.me\/c\/2390002222\/81/);
    assert.doesNotMatch(renderView(view).content, /Spam|2390002222/);
    assert.match(sent[0].html, /<table bordered striped compact>/);
    assert.match(sent[0].html, /Spam &lt;tag&gt;/);
    assert.match(sent[0].html, /href="tg:\/\/user\?id=42"/);
    assert.doesNotMatch(sent[0].html, /<tag>/);
  });
});

test('blacklist off keeps the triggers but does not delete matching messages', async () => {
  await withState(async state => {
    state.addBlacklist(chat.id, ['spam']);
    state.setSetting(chat.id, 'blacklist', 'off');
    const { client, calls } = mockClient();
    const result = await guardMessage({ tg: client, state, chat, message: fakeMessage({ text: 'spam' }), flood: new FloodBucket() });
    assert.deepEqual(result, {});
    assert.deepEqual(calls.deleted, []);
    assert.deepEqual(state.blacklist(chat.id), ['spam']);
  });
});

test('filter and blacklist triggers respect non-Latin word boundaries', () => {
  assert.ok(matchesTrigger('यह नमस्ते है!', 'नमस्ते'));
  assert.ok(!matchesTrigger('नमस्तेघर', 'नमस्ते'));
  assert.ok(!matchesTrigger('élaboré', 'labor'));
});

test('AFK commands do not require a membership lookup, and admins see AFK replies too', async () => {
  await withState(async state => {
    const { client } = mockClient({ member: adminMember, replied: { chat, id: 90, sender: bob } });
    client.getChatMember = async () => assert.fail('AFK alone must not make a membership RPC');
    const afk = await protectionCommand(client, state, chat, fakeMessage(), 'afk', 'brb');
    assert.equal(afk.title, 'AFK on');
    assert.equal((await protectionCommand(client, state, chat, fakeMessage(), 'back', '')).title, 'Welcome back');
    state.setAfk(chat.id, bob.id, 'sleeping');
    state.setLock(chat.id, 'photo', true);
    client.getChatMember = async () => adminMember;
    const result = await guardMessage({ tg: client, state, chat,
      message: fakeMessage({ replyToMessage: { origin: 'same_chat', id: 90 } }), flood: new FloodBucket() });
    assert.equal(result.view.title, 'AFK status');
  });
});

test('typed filter replies can be saved in topics without treating the topic header as source media', async () => {
  await withState(async state => {
    const { client } = mockClient({ member: adminMember });
    client.getReplyTo = async () => assert.fail('topic header is not a filter source');
    const result = await protectionCommand(client, state, { ...chat, isForum: true }, fakeMessage({
      replyToMessage: { origin: 'same_chat', id: 7, threadId: 7, isForumTopic: true },
    }), 'filter', 'hello Welcome to Pampa');
    assert.equal(result.title, 'Filter saved');
    assert.equal(state.getFilterRecord(chat.id, 'hello').reply, 'Welcome to Pampa');
  });
});

test('report channels require authority in both chats and use a verified fixed destination', async () => {
  await withState(async state => {
    const message = fakeMessage();
    const tryLink = async opts => protectionCommand(mockClient({ member: adminMember, ...opts }).client,
      state, chat, message, 'setlog', '@joinhere');
    assert.equal((await tryLink({ channelCanPost: true })).title, 'Logger admin needed');
    assert.equal((await tryLink({ channelModerator: adminMember })).title, 'Logger admin needed');
    assert.equal(state.setting(chat.id, 'log.channel.verified'), undefined);
    assert.equal((await tryLink({ channelModerator: adminMember, channelCanPost: true })).title, 'Report log');
    assert.equal(state.setting(chat.id, 'log.channel.verified'), '-100555');
  });
});

test('legacy report-channel links must be verified again before any delivery', async () => {
  await withState(async state => {
    state.setSetting(chat.id, 'reports', 'on');
    state.setSetting(chat.id, 'log.channel', 'joinhere');
    const { client } = mockClient({ member: adminMember, replied: fakeMessage({ id: 81, sender: bob }) });
    const view = await protectionCommand(client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 81 } }), 'report', 'Spam',
      async () => assert.fail('unverified legacy destination must not be used'));
    assert.equal(view.title, 'Report not delivered');
    const status = await protectionCommand(client, state, chat, fakeMessage(), 'logchannel', '');
    assert.match(status.featured, /Re-link/);
  });
});


test('setlog links private logger groups by verified chat ID and sends reports there', async () => {
  await withState(async state => {
    const message = fakeMessage();
    const { client } = mockClient({ member: adminMember, replied: fakeMessage({ id: 81, sender: bob }) });
    const logger = { ...chat, id: -100555, title: 'Private logger', inputPeer: { _: 'logger' } };
    client.getChat = async peer => {
      assert.equal(peer, logger.id);
      return logger;
    };
    const defaultMembership = client.getChatMember;
    let loggerActor = regularMember;
    let loggerBot = adminMember;
    client.getChatMember = async options => options.chatId === logger.inputPeer
      ? options.userId === 'me' ? loggerBot : loggerActor : defaultMembership(options);
    const link = () => protectionCommand(client, state, chat, message, 'setlog', String(logger.id));
    assert.equal((await link()).title, 'Logger admin needed', 'requires an admin of both groups');
    loggerActor = adminMember;
    loggerBot = regularMember;
    assert.equal((await link()).title, 'Logger admin needed', 'requires the bot to be admin in the logger group');
    loggerBot = adminMember;
    const linked = await link();
    assert.match(linked.featured, /this group/);
    assert.match(linked.featured, /reports are off.*\/reports on/i);
    assert.deepEqual(linked.rows, [['Destination type', 'Group'], ['Member reports', 'Off']]);
    state.setSetting(chat.id, 'reports', 'on');
    const sent = [];
    await protectionCommand(client, state, chat,
      fakeMessage({ replyToMessage: { origin: 'same_chat', id: 81 } }), 'report', 'spam',
      async (peer, card) => { sent.push([peer, card.title]); });
    assert.deepEqual(sent, [[logger.inputPeer, 'Group report']]);
    assert.match((await protectionCommand(client, state, chat, message, 'unsetlog', '')).featured, /unlinked/);
    assert.equal(state.setting(chat.id, 'log.channel.verified'), undefined);
  });
});

test('setlog rejects the source group, invalid IDs, and chats outside the allowed kind', async () => {
  await withState(async state => {
    const { client } = mockClient({ member: adminMember });
    client.getChat = async () => chat;
    const link = target => protectionCommand(client, state, chat, fakeMessage(), 'setlog', target);
    assert.match((await link('@sourcegroup')).featured, /separate group/);
    assert.match((await link('100000')).featured, /negative/);
    assert.match((await link('-100555')).featured, /did not verify/, 'do not store a different ID');
    client.getChat = async () => ({ id: 55, type: 'user' });
    assert.match((await link('@notagroup')).featured, /did not verify/);
    assert.equal(state.setting(chat.id, 'log.channel.verified'), undefined);
  });
});


test('setlog accepts a replied forward using its verified Telegram peer and never stores a wrong chat', async () => {
  await withState(async state => {
    const logger = { type: 'chat', chatType: 'channel', id: -100555, title: 'Private logger',
      inputPeer: { _: 'channel-peer' } };
    const replied = fakeMessage({ id: 83, forward: { sender: logger } });
    const message = fakeMessage({ replyToMessage: { origin: 'same_chat', id: 83 } });
    const { client } = mockClient({ member: adminMember, channelModerator: adminMember, channelCanPost: true, replied });
    const requested = [];
    client.getChat = async peer => { requested.push(peer); return logger; };
    const view = await protectionCommand(client, state, chat, message, 'setlog', '');
    assert.match(view.featured, /linked for this group/);
    assert.deepEqual(requested, [logger.inputPeer]);
    assert.equal(state.setting(chat.id, 'log.channel.verified'), String(logger.id));
    assert.doesNotMatch(renderView(view).content, /Private logger|100555/);

    client.getChat = async () => ({ ...logger, id: -100666 });
    assert.match((await protectionCommand(client, state, chat, message, 'setlog', '')).featured, /did not verify/);
    assert.equal(state.setting(chat.id, 'log.channel.verified'), String(logger.id), 'a failed relink preserves the prior destination');
  });
});

test('report fallback fetches only an exact same-chat reply and never follows a cross-chat quote', async () => {
  await withState(async state => {
    state.setSetting(chat.id, 'reports', 'on');
    const { client } = mockClient();
    let requested = 0;
    client.getMessages = async (peer, ids) => {
      requested++;
      assert.equal(peer, chat.inputPeer);
      assert.deepEqual(ids, [81]);
      return [fakeMessage({ id: 81, sender: bob })];
    };
    const report = replyToMessage => protectionCommand(client, state, chat, fakeMessage({ replyToMessage }), 'report', 'Spam');
    assert.equal((await report({ origin: 'other_chat', id: 81 })).title, 'Reports');
    assert.equal((await report({ origin: 'same_chat', id: 81, raw: { replyToPeerId: { _: 'peerChannel', channelId: 444 } } })).title, 'Reports');
    assert.equal(requested, 0);
    assert.equal((await report({ origin: 'same_chat', id: 81, threadId: 7, isForumTopic: true })).title, 'Report filed');
    assert.equal(requested, 1);
  });
});

test('report never sends to a logger that lost permissions or changed while being checked', async () => {
  await withState(async state => {
    state.setSetting(chat.id, 'reports', 'on');
    state.setSetting(chat.id, 'log.channel.verified', '-100555');
    const { client } = mockClient({ replied: fakeMessage({ id: 81, sender: bob }) });
    const message = fakeMessage({ replyToMessage: { origin: 'same_chat', id: 81 } });
    const report = () => protectionCommand(client, state, chat, message, 'report', 'Sensitive details',
      async () => assert.fail('invalid destination must never receive a report'));
    const missing = await report();
    assert.equal(missing.title, 'Report not delivered');
    assert.doesNotMatch(renderView(missing).content, /Sensitive details/);

    client.getChatMember = async () => {
      state.setSetting(chat.id, 'log.channel.verified', '-100666');
      return { status: 'admin', permissions: { postMessages: true } };
    };
    const changed = await report();
    assert.equal(changed.title, 'Report not delivered');
    assert.match(changed.featured, /logger changed/);
  });
});

test('an unconfirmed report send is not retried or displayed as success', async () => {
  await withState(async state => {
    state.setSetting(chat.id, 'reports', 'on');
    state.setSetting(chat.id, 'log.channel.verified', '-100555');
    const { client } = mockClient({ channelCanPost: true, replied: fakeMessage({ id: 81, sender: bob }) });
    const message = fakeMessage({ replyToMessage: { origin: 'same_chat', id: 81 } });
    let attempts = 0;
    const outcome = await protectionCommand(client, state, chat, message, 'report', 'Private reason', async () => {
      attempts++;
      throw new Error('Sensitive RPC details');
    });
    assert.equal(attempts, 1);
    assert.equal(outcome.title, 'Report delivery unconfirmed');
    assert.doesNotMatch(renderView(outcome).content, /Sensitive RPC details|Private reason/);
  });
});

test('slow Telegram membership reads do not stall group command dispatch or delete messages', async t => {
  await withState(async state => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    state.setSetting(chat.id, 'fsub.channel', 'joinhere');
    for (const hangInChannel of [false, true]) {
      const hanging = new Promise(() => {});
      let didCheckChannel = false;
      const tg = { getChatMember({ chatId }) {
        if (chatId === 'joinhere') { didCheckChannel = true; return hanging; }
        return hangInChannel ? Promise.resolve(regularMember) : hanging;
      } };
      const result = guardSubscription({ tg, state, chat, message: fakeMessage({ text: '/play sample' }) });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(didCheckChannel, hangInChannel);
      t.mock.timers.tick(2000);
      assert.deepEqual(await result, {});
    }
  });
});
