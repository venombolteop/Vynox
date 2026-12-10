// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { moderate, muteRights } from '../../dist/modules/pampa/moderation/moderation.js';
import { MOD_UNDO_PREFIX, ModerationUndo, publishUndoResult } from '../../dist/modules/pampa/moderation/moderation-undo.js';

const botId = 2000;
const chat = { id: -1001001, chatType: 'supergroup', inputPeer: 'group' };
const actor = { type: 'user', id: 42, displayName: 'First Admin' };
const secondAdmin = { type: 'user', id: 43, displayName: 'Second <Admin>' };
const target = { type: 'user', id: 51, displayName: 'Test Member' };
const input = { id: 91, sender: actor, replyToMessage: { id: 90, origin: 'same_chat' } };
const admin = { status: 'admin', permissions: { banUsers: true } };
const regular = { status: 'member' };

function setup(t) {
  let now = Date.now();
  const state = new GroupState(':memory:');
  t.after(() => state.close());
  const undo = new ModerationUndo(() => now);
  const calls = [];
  const perms = new Map([[actor.id, admin], [secondAdmin.id, admin], ['me', admin], [target.id, regular]]);
  const tg = {
    getReplyTo: async () => ({ chat, id: 90, sender: target }),
    getChatMember: async ({ userId }) => perms.get(userId === 'me' ? 'me' : userId.id) ?? regular,
    banChatMember: async ({ untilDate }) => {
      calls.push('ban');
      setRestriction('banned', { viewMessages: true, untilDate: untilDate ? Math.floor(untilDate.getTime() / 1000) : 0 });
    },
    restrictChatMember: async ({ until }) => {
      calls.push('mute');
      setRestriction('restricted', { ...muteRights, untilDate: until ? Math.floor(until.getTime() / 1000) : 0 });
    },
    unbanChatMember: async () => { calls.push('unban'); perms.set(target.id, { status: 'left' }); },
    unrestrictChatMember: async () => { calls.push('unmute'); perms.set(target.id, regular); },
  };
  function setRestriction(status, bannedRights, fields = {}) {
    perms.set(target.id, { status, isMember: status === 'restricted', raw: {
      _: 'channelParticipantBanned', peer: { _: 'peerUser', userId: target.id },
      kickedBy: botId, left: status === 'banned', date: Math.floor(now / 1000), bannedRights,
      ...fields,
    } });
  }
  function run(cmd, arg = '') { return moderate(tg, state, botId, chat, input, cmd, arg, undo); }
  async function card(cmd, arg, id = 91) {
    const view = await run(cmd, arg);
    assert.equal(view.buttons[0][0].label, 'Undo');
    assert.ok(view.buttons[0][0].callback.startsWith(MOD_UNDO_PREFIX));
    undo.bind(chat.id, id, view);
    return view.buttons[0][0].callback;
  }
  function pressResult(data, from = actor, id = 91, group = chat) {
    return undo.undo(tg, state, botId, group, from, id, data);
  }
  const press = async (...args) => (await pressResult(...args)).text;
  return { state, undo, calls, perms, tg, setRestriction, run, card, press, pressResult, advance: (ms) => { now += ms; } };
}

test('moderation cards bind to the exact group and sent message; only a currently authorized admin can undo', async (t) => {
  const { run, undo, press, calls, perms } = setup(t);
  const view = await run('ban');
  const callback = view.buttons[0][0].callback;
  assert.match(await press(callback), /no longer available/);
  undo.bind(chat.id, 91, view);
  assert.match(await press(callback, actor, 92), /no longer available/);
  assert.match(await press(callback, actor, 91, { ...chat, id: -1001002 }), /no longer available/);
  assert.match(await press(callback, actor, 91, { ...chat, chatType: 'group' }), /no longer available/);
  perms.set(actor.id, regular);
  assert.match(await press(callback), /need the Telegram permission/);
  assert.match(await press(callback, { ...secondAdmin, isBot: true }), /verified group admin/);
  assert.deepEqual(calls, ['ban']);
  assert.match(await press(callback, secondAdmin), /Ban undone.*rejoin/);
  assert.match(await press(callback, secondAdmin), /no longer available/);
  assert.deepEqual(calls, ['ban', 'unban']);
});

test('Undo reverses /dban and /dmute restrictions, not message deletion', async (t) => {
  for (const [command, action, reversal] of [['dban', 'ban', 'unban'], ['dmute', 'mute', 'unmute']]) {
    const x = setup(t);
    const bothPermissions = { status: 'admin', permissions: { banUsers: true, deleteMessages: true } };
    x.perms.set(actor.id, bothPermissions);
    x.perms.set('me', bothPermissions);
    x.tg.deleteMessagesById = async (peer, ids) => {
      assert.equal(peer, chat.inputPeer);
      assert.deepEqual(ids, [90]);
      x.calls.push('delete');
    };
    const callback = await x.card(command);
    const result = await x.pressResult(callback);
    assert.match(result.text, /undone/i);
    assert.deepEqual(result.view.rows.find(([key]) => key === 'Replied message'),
      ['Replied message', 'Deleted · Undo cannot restore it']);
    assert.deepEqual(x.calls, [action, 'delete', reversal]);
  }
});

test('native undo only reverses a matching bot restriction and never adopts a changed punishment', async (t) => {
  for (const replace of [
    (x) => x.setRestriction('restricted', { ...muteRights, untilDate: 0 }, { kickedBy: 5000 }),
    (x) => x.setRestriction('restricted', { ...muteRights, untilDate: 0 }, { date: Math.floor(Date.now() / 1000) + 2 }),
    (x) => x.setRestriction('restricted', { ...muteRights, untilDate: 0, inviteUsers: true }),
    (x) => x.setRestriction('restricted', { ...muteRights, untilDate: Math.floor(Date.now() / 1000) + 60 }),
    (x) => x.perms.set(target.id, admin),
  ]) {
    const x = setup(t);
    const callback = await x.card('mute');
    replace(x);
    assert.match(await x.press(callback), /changed.*Nothing was undone/);
    assert.deepEqual(x.calls, ['mute']);
  }
  const x = setup(t);
  const callback = await x.card('tmute', '1m');
  x.advance(61_000);
  assert.match(await x.press(callback), /restrictions changed/);
  assert.deepEqual(x.calls, ['mute']);
});

test('rollback of a ban is not offered over prior restrictions or unverified restriction data', async (t) => {
  const x = setup(t);
  x.setRestriction('restricted', { ...muteRights, untilDate: 0 });
  const mixed = await x.run('ban');
  assert.equal(mixed.buttons, undefined);
  assert.match(mixed.lines.at(-1), /had restrictions before the ban/);
  const y = setup(t);
  y.tg.restrictChatMember = async () => undefined;
  const unavailable = await y.run('mute');
  assert.equal(unavailable.buttons, undefined);
  assert.match(unavailable.lines.at(-1), /did not return the restriction/);
});

test('a warning undo is versioned, limited to the exact latest row, and group-scoped', async (t) => {
  const { state, card, press } = setup(t);
  state.addWarn(chat.id, target.id, 'first');
  state.addWarn(-1009000, target.id, 'other chat');
  const previous = await card('warn', 'second', 91);
  const current = await card('warn', 'third', 92);
  assert.match(await press(previous), /no longer available/);
  assert.match(await press(current, actor, 92), /^Warning undone/);
  assert.deepEqual(state.warns(chat.id, target.id), { total: 2, recent: ['second', 'first'] });
  assert.equal(state.warns(-1009000, target.id).total, 1);
  const latest = await card('warn', 'fourth', 93);
  state.addWarn(chat.id, target.id, 'automatic fifth');
  assert.match(await press(latest, actor, 93), /Warnings changed/);
  assert.equal(state.warns(chat.id, target.id).total, 4);
});

test('expired buttons, lost bot rights and uncertain RPCs do not repeat mutations', async (t) => {
  const { card, press, advance, perms, tg, calls } = setup(t);
  const expired = await card('mute');
  advance(300_001);
  assert.match(await press(expired), /no longer available/);
  perms.set(target.id, regular);
  // Freeze timestamp at the fake server during the second capture.
  advance(-300_001);
  const current = await card('mute');
  perms.set('me', regular);
  assert.match(await press(current), /PampaRobot needs permission/);
  perms.set('me', admin);
  tg.unrestrictChatMember = async () => { calls.push('unknown'); throw new Error('timeout'); };
  assert.match(await press(current), /could not be confirmed/);
  assert.match(await press(current), /no longer available/);
  assert.deepEqual(calls, ['mute', 'mute', 'unknown']);
});

test('two callbacks and commands for one target cannot mutate in parallel', async (t) => {
  const { card, press, run, tg, calls } = setup(t);
  const callback = await card('mute');
  let resume, opened;
  const gate = new Promise((resolve) => { resume = resolve; });
  const entered = new Promise((resolve) => { opened = resolve; });
  const lookup = tg.getChatMember;
  let once = true;
  tg.getChatMember = async (p) => {
    if (p.userId.id === actor.id && once) { once = false; opened(); await gate; }
    return lookup(p);
  };
  const first = press(callback);
  await entered;
  assert.match(await press(callback), /in progress/);
  assert.match((await run('unmute')).featured, /in progress/);
  resume();
  assert.match(await first, /^Mute undone/);
  assert.deepEqual(calls, ['mute', 'unmute']);
});


test('long-time members get Undo without treating Telegram join date as the action timestamp', async (t) => {
  for (const [cmd, status, rights] of [
    ['ban', 'banned', { viewMessages: true, untilDate: 0 }],
    ['mute', 'restricted', { ...muteRights, untilDate: 2_147_483_647 }],
  ]) {
    const x = setup(t);
    const edit = cmd === 'ban' ? 'banChatMember' : 'restrictChatMember';
    x.tg[edit] = async () => x.setRestriction(status, rights, { date: 1_600_000_000 });
    const view = await x.run(cmd);
    const callback = view.buttons[0][0].callback;
    assert.ok(renderView(view, {}).content.includes('data="' + callback + '">↩️ Undo</tg-button>'));
    x.undo.bind(chat.id, 91, view);
    assert.match(await x.press(callback), /undone/);
    assert.deepEqual(x.calls, [cmd === 'ban' ? 'unban' : 'unmute']);
  }
});

test('capture rejects a Telegram restriction with an expiry different from what was requested', async (t) => {
  const x = setup(t);
  x.tg.restrictChatMember = async () => x.setRestriction('restricted', { ...muteRights, untilDate: 0 });
  const view = await x.run('tmute', '10m');
  assert.equal(view.buttons, undefined);
  assert.match(view.lines.at(-1), /different expiry/);
});


test('Telegram may return full-ban rights or require its removed-member listing', async (t) => {
  const x = setup(t);
  let banned;
  let lookups = 0;
  x.tg.banChatMember = async () => {
    x.setRestriction('banned', { viewMessages: true, inviteUsers: true, manageTopics: true, untilDate: 0 });
    banned = x.perms.get(target.id);
    x.perms.set(target.id, null);
  };
  const get = x.tg.getChatMember;
  x.tg.getChatMember = async (args) => args.userId === target && banned ? null : get(args);
  x.tg.getChatMembers = async (peer, options) => {
    assert.equal(peer, chat.inputPeer);
    assert.deepEqual(options, { type: 'banned', limit: 40 });
    lookups++;
    return [{ ...banned, raw: { ...banned.raw, peer: { _: 'peerUser', userId: 999 } } }, banned];
  };
  const token = await x.card('ban');
  assert.match(await x.press(token), /Ban undone/);
  assert.equal(lookups, 2);
  assert.deepEqual(x.calls, ['unban']);
});

test('a full-ban flag change or removal from the banned listing never clears a later action', async (t) => {
  for (const gone of [false, true]) {
    const x = setup(t);
    let banned;
    const initialGet = x.tg.getChatMember;
    x.tg.getChatMember = async (args) => args.userId === target && banned ? null : initialGet(args);
    x.tg.banChatMember = async () => {
      x.setRestriction('banned', { viewMessages: true, inviteUsers: true, untilDate: 0 });
      banned = x.perms.get(target.id);
    };
    x.tg.getChatMembers = async () => banned ? [banned] : [];
    const token = await x.card('ban');
    if (gone) {
      // Direct lookup says 'left', and Telegram's removed list has no match.
      banned = undefined;
      x.perms.set(target.id, { status: 'left' });
    } else {
      banned = { ...banned, raw: { ...banned.raw, bannedRights: { viewMessages: true, untilDate: 0 } } };
    }
    assert.match(await x.press(token), /Nothing was undone/);
    assert.deepEqual(x.calls, []);
  }
});


test('each successful undo updates the original card with the actual admin and no live button', async (t) => {
  for (const [action, title] of [['ban', 'Member unbanned'], ['mute', 'Member unmuted'], ['warn', 'Warning removed']]) {
    const x = setup(t);
    const view = { ...await x.run(action), img: 'https://example.com/art.png' };
    const callback = view.buttons[0][0].callback;
    x.undo.bind(chat.id, 91, view);
    const result = await x.pressResult(callback, secondAdmin);
    assert.equal(result.view.title, title);
    assert.equal(result.view.img, view.img);
    assert.equal(result.view.buttons, undefined);
    assert.deepEqual(result.view.rows.at(-2), ['Undone by', { type: 'mention', userId: 43, label: 'Second <Admin>' }]);
    assert.deepEqual(result.view.rows.at(-1), ['Status', 'Reversed']);
    const html = renderView(result.view, {}).content;
    assert.match(html, /<a href="tg:\/\/user\?id=43">Second &lt;Admin&gt;<\/a>/);
    assert.match(html, /<a href="tg:\/\/user\?id=42">First Admin<\/a>/);
    assert.doesNotMatch(html, /5 minutes|callback_data/);
    const again = await x.pressResult(callback, secondAdmin);
    assert.equal(again.view, undefined);
  }
});

test('the undo outcome edits in place, sends a reply only if the edit fails, and leaves denials private', async (t) => {
  for (const reject of [false, true]) {
    const x = setup(t);
    const callback = await x.card('warn');
    const recorded = [];
    const output = {
      answer: async (text) => { recorded.push(['answer', text]); },
      edit: async (view) => { recorded.push(['edit', view.title]); if (reject) throw Object.assign(new Error('edit refused'), { text: 'MESSAGE_ID_INVALID' }); },
      reply: async (view) => { recorded.push(['reply', view.title]); },
    };
    await publishUndoResult(await x.pressResult(callback, { type: 'user', id: 555 }), output);
    assert.deepEqual(recorded.map(([verb]) => verb), ['answer']);
    recorded.length = 0;
    await publishUndoResult(await x.pressResult(callback, secondAdmin), output);
    assert.deepEqual(recorded.map(([verb]) => verb), reject ? ['answer', 'edit', 'reply'] : ['answer', 'edit']);
    assert.ok(recorded.slice(1).every(([, title]) => title === 'Warning removed'));
  }
});

test('moderation layout includes safe clickable mentions and a premium Undo icon with a plain fallback', async (t) => {
  const x = setup(t);
  const view = await x.run('mute');
  const withPremium = renderView(view, { signal: '5812345678901234567' }).content;
  assert.match(withPremium, /<table bordered striped compact>/);
  assert.match(withPremium, /<a href="tg:\/\/user\?id=51">Test Member<\/a>/);
  assert.match(withPremium, /<a href="tg:\/\/user\?id=42">First Admin<\/a>/);
  assert.match(withPremium, /type="callback_data" style="success"[^>]*><tg-emoji emoji-id="5812345678901234567">↩️<\/tg-emoji> Undo/);
  const withoutPremium = renderView(view, {}).content;
  assert.match(withoutPremium, />↩️ Undo<\/tg-button>/);
});

test('ambiguous edit rejection does not publish a duplicate moderation receipt', async () => {
  let replies = 0;
  await assert.rejects(publishUndoResult({ text: 'Undo applied', view: { title: 'Warning removed' } }, {
    answer: async () => {}, edit: async () => { throw new Error('transport timeout'); },
    reply: async () => { replies++; },
  }), /timeout/);
  assert.equal(replies, 0);
});
