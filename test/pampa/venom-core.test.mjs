// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { GroupState, readNoteKey } from '../../dist/modules/pampa/community/group-state.js';
import { groupAdmins, noteCommand, greetingCommand, greetingText } from '../../dist/modules/pampa/community/community.js';
import { moderate, muteRights, pampaMuteOnly, parseDuration } from '../../dist/modules/pampa/moderation/moderation.js';

const chat = { id: -1001, chatType: 'supergroup', inputPeer: { _: 'fake-chat' } };
const actor = { type: 'user', id: 42 };
const subject = { type: 'user', id: 51, displayName: 'Test Member' };
const reply = { id: 90, origin: 'same_chat' };
const message = { sender: actor, replyToMessage: reply };
const regular = { status: 'member' };
function mock(actorMember = { status: 'admin', permissions: { banUsers: true, deleteMessages: true, pinMessages: true } },
  targetMember = regular, botMember = actorMember) {
  const calls = [];
  const original = { id: 90, sender: subject, chat, text: 'Original note text' };
  const client = {
    getReplyTo: async () => original,
    getUser: async () => subject,
    getChatMember: async ({ userId }) => userId === 'me' ? botMember : userId === actor ? actorMember : targetMember,
  };
  for (const key of ['banChatMember', 'unbanChatMember', 'kickChatMember', 'restrictChatMember',
    'unrestrictChatMember', 'pinMessage', 'unpinMessage', 'deleteMessages', 'deleteMessagesById',
    'unpinAllMessages', 'exportInviteLink', 'editAdminRights', 'editChatMemberRank']) {
    client[key] = async (data, extra) => { calls.push([key, data, extra]); };
  }
  return { calls, client, original };
}

test('moderation denies missing actor and bot rights, anonymous senders, and staff targets', async () => {
  for (const [actorMember, target, botMember] of [
    [regular, regular, { status: 'creator' }],
    [{ status: 'admin', permissions: { pinMessages: true } }, regular, { status: 'creator' }],
    [{ status: 'creator' }, regular, regular],
    [{ status: 'creator' }, { status: 'admin' }, { status: 'creator' }],
  ]) {
    const { client, calls } = mock(actorMember, target, botMember);
    await moderate(client, null, 999, chat, message, 'ban', '');
    assert.equal(calls.length, 0);
  }
  const { client, calls } = mock();
  assert.match((await moderate(client, null, 999, chat, { ...message, sender: { type: 'chat' } }, 'ban', '')).featured, /anonymously/);
  assert.equal(calls.length, 0);
});

test('admin operations target only verified current-chat member or replied message', async () => {
  const { client, calls, original } = mock();
  assert.equal((await moderate(client, null, 999, chat, message, 'ban', '')).title, 'Member banned');
  assert.equal(calls[0][0], 'banChatMember');
  assert.equal(calls[0][1].participantId, subject);
  assert.equal((await moderate(client, null, 999, chat, message, 'tmute', '0m')).title, 'Duration needed');
  assert.equal(calls.length, 1);
  assert.equal((await moderate(client, null, 999, chat, message, 'tmute', '20m')).title, 'Member muted');
  assert.deepEqual(calls[1][1].restrictions, muteRights);
  assert.ok(calls[1][1].until instanceof Date);
  assert.equal((await moderate(client, null, 999, chat, message, 'del', '')).title, 'Message removed');
  assert.deepEqual(calls[2].slice(0, 2), ['deleteMessages', [original]]);
  const foreignReply = { ...message, replyToMessage: { ...reply, origin: 'other_chat' } };
  await moderate(client, null, 999, chat, foreignReply, 'del', '');
  assert.equal(calls.length, 3);
});

test('/dban and /dmute apply the restriction before deleting the exact reply', async () => {
  for (const [command, method, title] of [
    ['dban', 'banChatMember', 'Member banned'],
    ['dmute', 'restrictChatMember', 'Member muted'],
  ]) {
    const { client, calls } = mock();
    const result = await moderate(client, null, 999, chat, { ...message, id: 91 }, command, '');
    assert.equal(result.title, title);
    assert.deepEqual(calls.map(([key]) => key), [method, 'deleteMessagesById']);
    assert.equal(calls[0][1][command === 'dban' ? 'participantId' : 'userId'], subject);
    assert.deepEqual(calls[1], ['deleteMessagesById', chat.inputPeer, [90]]);
    assert.deepEqual(result.rows.find(([key]) => key === 'Replied message'),
      ['Replied message', 'Deleted · Undo cannot restore it']);
  }
});

test('delete-and-restrict refuses missing rights, unsafe replies, alternate targets and protected members', async () => {
  const creator = { status: 'creator' };
  const canRestrictOnly = { status: 'admin', permissions: { banUsers: true } };
  const canDeleteOnly = { status: 'admin', permissions: { deleteMessages: true } };
  const base = { ...message, id: 91 };
  for (const command of ['dban', 'dmute']) {
    for (const [actorMember, targetMember, botMember] of [
      [canRestrictOnly, regular, creator], [canDeleteOnly, regular, creator],
      [creator, regular, canRestrictOnly], [creator, regular, canDeleteOnly],
      [creator, { status: 'creator' }, creator], [creator, { status: 'admin' }, creator],
    ]) {
      const { client, calls } = mock(actorMember, targetMember, botMember);
      await moderate(client, null, 999, chat, base, command, '');
      assert.deepEqual(calls, []);
    }
    for (const [patch, resultPatch, args] of [
      [{ replyToMessage: null }, {}, '@someone'],
      [{}, {}, '@someone'],
      [{ replyToMessage: { ...reply, origin: 'other_chat' } }, {}, ''],
      [{ replyToMessage: { ...reply, isScheduled: true } }, {}, ''],
      [{}, { id: 89 }, ''],
      [{}, { chat: { id: -1002 } }, ''],
      [{}, { isService: true }, ''],
      [{}, { sender: { type: 'chat' } }, ''],
      [{}, { sender: actor }, ''],
    ]) {
      const { client, calls, original } = mock();
      client.getReplyTo = async () => ({ ...original, ...resultPatch });
      client.getUser = async () => assert.fail('never resolve an alternate target');
      await moderate(client, null, 999, chat, { ...base, ...patch }, command, args);
      assert.deepEqual(calls, []);
    }
    const { client, calls, original } = mock();
    const forum = { ...chat, isForum: true };
    client.getReplyTo = async () => ({ ...original, isTopicMessage: true, replyToMessage: { threadId: 77 } });
    const result = await moderate(client, null, 999, forum, { ...base, isTopicMessage: true,
      replyToMessage: { ...reply, threadId: 88 } }, command, '');
    assert.equal(result.title, 'Same topic required');
    assert.deepEqual(calls, []);
  }
});

test('restriction failure never deletes; deletion failure reports the confirmed restriction only', async () => {
  const input = { ...message, id: 91 };
  const { client, calls } = mock();
  client.banChatMember = async () => { throw new Error('Timeout'); };
  const unconfirmed = await moderate(client, null, 999, chat, input, 'dban', '');
  assert.equal(unconfirmed.title, 'Action not confirmed');
  assert.deepEqual(calls, []);
  client.deleteMessagesById = async () => { throw new Error('Timeout'); };
  const partial = await moderate(client, null, 999, chat, input, 'dmute', '');
  assert.equal(partial.title, 'Member muted');
  assert.deepEqual(calls.map(([key]) => key), ['restrictChatMember']);
  assert.deepEqual(partial.rows.find(([key]) => key === 'Replied message'),
    ['Replied message', 'Deletion not confirmed · Check the chat']);
});

test('restriction changes are bounded and preserve mixed restrictions', async () => {
  assert.equal(parseDuration('30d', 0).getTime(), 30 * 86400000);
  for (const n of ['0m', '31d', '-30m', 'forever']) assert.equal(parseDuration(n), null);
  assert.ok(pampaMuteOnly(muteRights));
  assert.ok(!pampaMuteOnly({ ...muteRights, inviteUsers: true }));
  const { client, calls } = mock({ status: 'creator' }, {
    status: 'restricted', raw: { _: 'channelParticipantBanned', bannedRights: { ...muteRights, inviteUsers: true } },
  });
  assert.equal((await moderate(client, null, 999, chat, message, 'unmute', '')).title, 'Mixed restrictions');
  assert.equal(calls.length, 0);
});

test('non-forum purge removes only regular messages from the verified bounded range', async () => {
  const { client, calls } = mock();
  client.getMessages = async (peer, ids) => {
    assert.equal(peer, chat.inputPeer);
    assert.deepEqual(ids, [90, 91, 92, 93, 94, 95]);
    return [{ id: 95, chat }, null, { id: 91, chat, isService: true }, { id: 90, chat },
      { id: 93, chat: { id: -1002 } }, { id: 94, chat }, { id: 99, chat }];
  };
  const result = await moderate(client, null, 999, chat,
    { ...message, id: 95, replyToMessage: { origin: 'same_chat', id: 90 } }, 'purge', '');
  assert.equal(result.title, 'Purged');
  const deletion = calls.find(([key]) => key === 'deleteMessagesById');
  assert.ok(deletion, 'range delete issued');
  assert.equal(deletion[1], -1001);
  assert.deepEqual(deletion[2], [90, 94, 95]);
  const silent = await moderate(client, null, 999, chat,
    { ...message, id: 95, replyToMessage: { origin: 'same_chat', id: 90 } }, 'spurge', '');
  assert.equal(silent.title, 'Purged');
});

const topicMessage = (forum, id, threadId, isService = false) => ({
  chat: forum, id, isTopicMessage: threadId !== 1, isService,
  ...(threadId !== 1 ? { replyToMessage: { threadId } } : {}),
});

test('forum purge and spurge keep interleaved topics, service messages and ambiguous messages', async () => {
  for (const [command, currentTopic] of [['purge', 22], ['spurge', 1]]) {
    const { client, calls } = mock();
    const forum = { ...chat, isForum: true };
    const otherTopic = currentTopic === 1 ? 22 : 1;
    const start = topicMessage(forum, 90, currentTopic);
    const end = topicMessage(forum, 95, currentTopic);
    client.getReplyTo = async () => start;
    client.getMessages = async (peer, ids) => {
      assert.equal(peer, forum.inputPeer);
      assert.deepEqual(ids, [90, 91, 92, 93, 94, 95]);
      return [start, topicMessage(forum, 91, otherTopic), topicMessage(forum, 92, currentTopic, true),
        topicMessage(forum, 93, null), topicMessage(forum, 94, currentTopic), end];
    };
    const result = await moderate(client, null, 999, forum, {
      ...end, sender: actor, replyToMessage: { ...reply, threadId: currentTopic },
    }, command, '');
    assert.equal(result.title, 'Purged');
    assert.deepEqual(calls, [['deleteMessagesById', forum.id, [90, 94, 95]]]);
  }
});

test('purge never deletes when the endpoints or scope cannot be verified', async () => {
  const forum = { ...chat, isForum: true };
  const start = topicMessage(forum, 90, 22);
  const end = topicMessage(forum, 95, 22);
  const command = { ...end, sender: actor, replyToMessage: { ...reply, threadId: 22 } };
  for (const [startMessage, fetch, expected] of [
    [topicMessage(forum, 90, 23), async () => assert.fail('must not fetch cross-topic range'), 'Same topic required'],
    [topicMessage(forum, 90, 22, true), async () => assert.fail('must not fetch service range'), 'Reply needed'],
    [start, async () => [start], 'Purge unavailable'],
    [start, async () => { throw new Error('unavailable'); }, 'Purge unavailable'],
  ]) {
    const { client, calls } = mock();
    client.getReplyTo = async () => startMessage;
    client.getMessages = fetch;
    assert.equal((await moderate(client, null, 999, forum, command, 'purge', '')).title, expected);
    assert.deepEqual(calls, []);
  }
});

test('notes, greeting settings and warn records persist, isolated by group', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-state-'));
  const file = join(dir, 'test.sqlite');
  let state = new GroupState(file);
  try {
    const { client } = mock();
    assert.equal(readNoteKey('Example-NAME'), 'example-name');
    assert.equal(readNoteKey('../example'), null);
    assert.match((await noteCommand(client, state, chat, message, 'save', 'faq')).featured, /Saved/);
    const blocked = mock(regular);
    await noteCommand(blocked.client, state, chat, message, 'save', 'faq overwrite');
    assert.equal(state.getNote(chat.id, 'faq'), 'Original note text');
    const protectedClient = mock();
    protectedClient.original.isContentProtected = true;
    await noteCommand(protectedClient.client, state, chat, message, 'save', 'protected');
    assert.equal(state.getNote(chat.id, 'protected'), undefined);
    await greetingCommand(client, state, chat, message, 'setgoodbye', 'Hi {first} from {chat}');
    assert.equal(state.greeting(chat.id, 'goodbye').enabled, false);
    await greetingCommand(client, state, chat, message, 'goodbye', 'on');
    assert.match((await moderate(client, state, 999, chat, message, 'warn', 'Test reason')).featured, /1 active/);
    state.close();
    state = new GroupState(file);
    assert.equal(state.getNote(chat.id, 'faq'), 'Original note text');
    assert.equal(state.getNote(-2002, 'faq'), undefined);
    assert.deepEqual(state.listNotes(chat.id), ['faq']);
    const goodbye = state.greeting(chat.id, 'goodbye');
    assert.equal(goodbye.enabled, true);
    assert.equal(greetingText('goodbye', goodbye.text, 'Alice', 'Group'), 'Hi Alice from Group');
    assert.equal(state.greeting(-2002, 'goodbye').enabled, false);
    assert.equal(state.warns(chat.id, subject.id).total, 1);
    assert.equal(state.warns(-2002, subject.id).total, 0);
    assert.equal(state.clearWarns(chat.id, subject.id), 1);
  } finally {
    state.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('remaining moderation command results use compact tables, actor mentions and scoped details', async (t) => {
  const state = new GroupState(':memory:');
  t.after(() => state.close());
  const staff = { status: 'admin', permissions: {
    addAdmins: true, banUsers: true, pinMessages: true, deleteMessages: true, inviteUsers: true,
  } };
  for (const [cmd, target, expected, arg = ''] of [
    ['kick', regular, 'Member kicked'],
    ['unban', { status: 'banned' }, 'Unbanned'],
    ['unmute', { status: 'restricted', raw: { _: 'channelParticipantBanned', bannedRights: muteRights } }, 'Unmuted'],
    ['warns', regular, 'Warnings'],
    ['resetwarn', regular, 'Warnings cleared'],
    ['promote', regular, 'Member promoted'],
    ['fullpromote', regular, 'Member promoted'],
    ['demote', staff, 'Member demoted'],
    ['title', staff, 'Title updated', '<trusted>'],
    ['pin', regular, 'Pinned'],
    ['unpin', regular, 'Unpinned'],
    ['del', regular, 'Message removed'],
    ['unpinall', regular, 'Pins cleared', 'confirm'],
    ['invitelink', regular, 'Invite link'],
    ['purge', regular, 'Purged'],
    ['spurge', regular, 'Purged'],
  ]) {
    const { client, calls } = mock(staff, target);
    client.exportInviteLink = async () => ({ link: 'https://t.me/+example' });
    client.getMessages = async () => [{ id: 90, chat }, { id: 95, chat }];
    const view = await moderate(client, state, 999, chat, { ...message, id: 95 }, cmd, arg);
    const html = renderView(view, {}).content;
    assert.equal(view.title, expected, cmd);
    assert.match(html, /<table bordered striped compact>/);
    assert.match(html, /<a href="tg:\/\/user\?id=42">Telegram user<\/a>/);
    assert.ok(view.rows.some(([name, value]) => name === 'Action' && value === '/' + cmd));
    assert.equal(view.buttons, undefined);
    if (cmd === 'title') assert.match(html, /&lt;trusted&gt;/);
    if (cmd === 'purge' || cmd === 'spurge') {
      assert.deepEqual(calls, [['deleteMessagesById', chat.id, [90, 95]]]);
      assert.equal(view.rows.some(([name]) => name === 'Range'), cmd === 'purge');
    }
  }
});

test('username-based moderation in a forum ignores the thread header but verifies actual replies', async () => {
  const { client, calls } = mock();
  const forum = { ...chat, isForum: true };
  const onlyTopic = { sender: actor, replyToMessage: { id: 22, threadId: 22, origin: 'same_chat', isForumTopic: true } };
  client.getReplyTo = async () => assert.fail('must not resolve a topic header as a reply');
  assert.equal((await moderate(client, null, 999, forum, onlyTopic, 'ban', '@subject')).title, 'Member banned');
  assert.equal(calls.length, 1);
  client.getReplyTo = async () => ({ id: 91, sender: subject, chat: forum });
  assert.equal((await moderate(client, null, 999, forum, message, 'del', '')).title, 'Reply needed');
  assert.equal(calls.length, 1);
});

test('title assigns only the rank after an inline target and keeps a replied title intact', async () => {
  const staff = { status: 'admin', permissions: { addAdmins: true } };
  const { client, calls } = mock(staff, staff);
  const named = await moderate(client, null, 999, chat, { sender: actor },
    'title', '@subject Team Lead');
  assert.equal(named.title, 'Title updated');
  assert.equal(calls[0][0], 'editChatMemberRank');
  assert.equal(calls[0][1].participantId, subject);
  assert.equal(calls[0][1].rank, 'Team Lead');
  assert.equal((await moderate(client, null, 999, chat, message, 'title', 'Helper')).title, 'Title updated');
  assert.equal(calls[1][1].rank, 'Helper');
});

test('full promotion grants only group admin rights shared by actor and bot', async () => {
  const { client, calls } = mock({ status: 'admin',
    permissions: { addAdmins: true, banUsers: true, postMessages: true, manageTopics: true } },
  regular, { status: 'admin', permissions: { addAdmins: true, deleteMessages: true, postMessages: true, manageTopics: true } });
  const result = await moderate(client, null, 999, chat, message, 'fullpromote', '');
  assert.equal(result.title, 'Member promoted');
  assert.deepEqual(calls.find(([name]) => name === 'editAdminRights')[1].rights, { addAdmins: true });
});


test('admin listing filters all basic-group participants before limiting the visible rows', async () => {
  const view = await groupAdmins({
    getChatMembers: async (_peer, opts) => {
      assert.equal(opts.limit, 0);
      return [...Array(20).fill({ status: 'member' }),
        { status: 'creator', user: { id: 44, displayName: 'Owner' } },
        { status: 'admin', permissions: { anonymous: true }, user: { id: 50 } }];
    },
  }, { ...chat, chatType: 'group' });
  assert.equal(view.rows.length, 1);
  assert.equal(view.rows[0][1].userId, 44);
});

test('recovery audit: title assigns only the rank after an inline target and keeps a replied title intact', async () => {
  const staff = { status: 'admin', permissions: { addAdmins: true } };
  const { client, calls } = mock(staff, staff);
  const named = await moderate(client, null, 999, chat, { sender: actor },
    'title', '@subject Team Lead');
  assert.equal(named.title, 'Title updated');
  assert.equal(calls[0][0], 'editChatMemberRank');
  assert.equal(calls[0][1].participantId, subject);
  assert.equal(calls[0][1].rank, 'Team Lead');
  assert.equal((await moderate(client, null, 999, chat, message, 'title', 'Helper')).title, 'Title updated');
  assert.equal(calls[1][1].rank, 'Helper');
});
