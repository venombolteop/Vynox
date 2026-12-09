// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { Chat, User } from '@mtcute/node';
import { getMarkedPeerId } from '@mtcute/core';
import { profileCommand, userProfileView } from '../../dist/modules/pampa/profiles/profile.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const sender = new User({ _: 'user', id: 42, firstName: 'Requesting user', username: 'requester' });
const person = new User({
  _: 'user', id: 51, firstName: 'Ada <tag>', lastName: 'Example', username: 'Example_Profile',
  phone: '919999999999', premium: true, verified: true, fake: true, support: true,
  status: { _: 'userStatusRecently' },
  usernames: [{ _: 'username', active: true, username: 'Second_Profile' },
    { _: 'username', active: false, username: 'Hidden_Profile' }],
  photo: { _: 'userProfilePhoto', photoId: 1, dcId: 5 },
});
const chat = { id: -10012345 };
const inputPeer = { _: 'inputPeerUser', userId: 51 };
const local = { sender, chat, replyToMessage: { origin: 'same_chat', id: 90 } };
const fullResult = (user, fields = {}) => Object.assign(new User(user.raw), {
  full: { _: 'userFull', id: user.id }, ...fields,
});
function mock() {
  const calls = [];
  const tg = {
    resolvePeer: async (...args) => { calls.push(['resolvePeer', ...args]); return inputPeer; },
    getUser: async (peer) => { calls.push(['getUser', peer]); return person; },
    getFullUser: async (user) => {
      calls.push(['getFullUser', user.id]);
      return fullResult(user, { bio: 'Visible bio <safe>.' });
    },
    getReplyTo: async () => { calls.push(['getReplyTo']); return { sender: person, chat, id: 90 }; },
  };
  return { calls, tg };
}
const field = (view, name) => [view.rows, ...view.detailSections?.map(section => section.rows) ?? []]
  .flat().find(([key]) => key === name)?.[1];

test('/info @username resolves fresh instead of falling back to the sender or the replied user', async () => {
  const { tg, calls } = mock();
  const view = await profileCommand(tg, local, 'info', '@Example_Profile');
  assert.deepEqual(calls, [['resolvePeer', '@Example_Profile', true], ['getUser', inputPeer], ['getFullUser', 51]]);
  assert.equal(field(view, 'User ID'), '51');
  assert.equal(field(view, 'First name'), 'Ada <tag>');
  assert.equal(field(view, 'Last name'), 'Example');
  assert.equal(field(view, 'Bio'), 'Visible bio <safe>.');
  assert.equal(field(view, 'Profile photo DC'), '5');
  assert.equal(field(view, 'Last seen'), 'Seen recently');
  assert.equal(field(view, 'Premium'), 'Yes');
  assert.equal(field(view, 'Telegram Support'), 'Yes');
  assert.equal(field(view, 'Global ban'), 'Not tracked');
  const html = renderView(view).content;
  assert.ok(html.includes('<a href="https://t.me/Example_Profile">@Example_Profile</a>'));
  assert.ok(html.includes('<a href="https://t.me/Second_Profile">@Second_Profile</a>'));
  assert.match(html, /<a href="tg:\/\/user\?id=51">Open profile<\/a>/);
  assert.match(html, /<a href="tg:\/\/user\?id=51">Ada &lt;tag&gt; Example<\/a>/);
  assert.match(html, /Visible bio &lt;safe&gt;\./);
  assert.ok((html.match(/<table/g) || []).length >= 3);
  assert.match(html, /<aside><i>🛡 Telegram account<\/i><\/aside><table/);
  assert.match(html, /<aside><i>📋 PampaRobot moderation<\/i><\/aside><table/);

  assert.doesNotMatch(html, /requester|Hidden_Profile|919999999999/);
});

test('bad targets do not silently become the sender, and channel handles are not users', async () => {
  const { tg, calls } = mock();
  let view = await profileCommand(tg, local, 'info', '@bad_handle extra');
  assert.match(view.featured, /Use one @username/);
  assert.deepEqual(calls, []);
  tg.resolvePeer = async () => ({ _: 'inputPeerChannel', channelId: 75 });
  view = await profileCommand(tg, local, 'info', '@somechannel');
  assert.match(view.featured, /did not return a public group or channel/);
  assert.deepEqual(calls, []);
  tg.resolvePeer = async () => { throw new Error('handle not found'); };
  view = await profileCommand(tg, local, 'info', '@notfound');
  assert.equal(view.rows, undefined);
  assert.match(view.featured, /did not return that user/);
});

test('verified replies and numeric IDs work, and /id does not fetch expanded profile data', async () => {
  const { tg, calls } = mock();
  const named = await profileCommand(tg, local, 'id', '51');
  assert.equal(named.rows.find(([key]) => key === 'Peer ID')[1], '51');
  assert.deepEqual(calls, [['getUser', 51]]);
  const replied = await profileCommand(tg, local, 'id', '');
  assert.equal(replied.rows.find(([key]) => key === 'Peer ID')[1], '51');
  const self = await profileCommand(tg, { sender, chat }, 'id', '');
  assert.equal(self.rows.find(([key]) => key === 'Peer ID')[1], '42');
  tg.getReplyTo = async () => ({ sender: person, chat: { id: -100999 } });
  const cross = await profileCommand(tg, local, 'info', '');
  assert.match(cross.featured, /could not be verified/);
});

test('an /id sent inside a forum topic without a message reply still refers to the caller', async () => {
  const { tg, calls } = mock();
  const result = await profileCommand(tg, {
    sender, chat, replyToMessage: { id: 7, threadId: 7, isForumTopic: true, origin: 'same_chat' },
  }, 'id', '');
  assert.equal(result.rows.find(([label]) => label === 'Peer ID')[1], '42');
  assert.ok(!calls.some(([method]) => method === 'getReplyTo'));
});

test('missing, mismatched or slow full profile results never borrow another bio or invent last seen', async () => {
  const { tg } = mock();
  const basic = userProfileView(sender, chat.id);
  assert.equal(field(basic, 'Bio'), 'Not available');
  assert.equal(field(basic, 'Last seen'), 'Not available');
  tg.getFullUser = async () => fullResult(sender, { bio: 'Wrong bio' });
  const mismatch = await profileCommand(tg, local, 'info', '@Example_Profile');
  assert.equal(field(mismatch, 'User ID'), '51');
  assert.equal(field(mismatch, 'Bio'), 'Not available');
  tg.getFullUser = async () => new Promise(() => {});
  const timeout = await profileCommand(tg, { sender, chat }, 'info', '', 30);
  assert.equal(field(timeout, 'User ID'), '42');
  assert.equal(field(timeout, 'Bio'), 'Not available');
});


test('/info and /chatinfo target public handles and the current private group without crossing access boundaries', async () => {
  const publicChannel = new Chat({
    _: 'channel', id: 77, title: 'Verified sample channel', username: 'ExampleChannel',
    broadcast: true, photo: { _: 'chatPhotoEmpty' }, date: 0,
  });
  const privateGroup = new Chat({
    _: 'channel', id: 88, title: 'Current group', megagroup: true, photo: { _: 'chatPhotoEmpty' }, date: 0,
  });
  const { tg } = mock();
  const chatCalls = [];
  tg.resolvePeer = async (handle, force) => {
    assert.equal(force, true);
    assert.equal(handle, '@ExampleChannel');
    return { _: 'inputPeerChannel', channelId: 77 };
  };
  tg.getChat = async peer => { chatCalls.push(['chat', peer.channelId]); return publicChannel; };
  tg.getFullChat = async chat => { chatCalls.push(['full', getMarkedPeerId(chat.raw.id, 'channel')]); return undefined; };
  const view = await profileCommand(tg, { sender, chat }, 'info', 'https://t.me/ExampleChannel');
  assert.equal(view.title, 'Verified sample channel');
  assert.match(renderView(view).content, /https:\/\/t.me\/ExampleChannel/);
  const group = await profileCommand(tg, { sender, chat: privateGroup }, 'chatinfo', '');
  assert.equal(group.title, 'Current group');
  assert.ok(group.rows.some(([key, v]) => key === 'Chat ID' && v === String(getMarkedPeerId(privateGroup.raw.id, 'channel'))));
  const before = chatCalls.length;
  const denied = await profileCommand(tg, { sender, chat }, 'chatinfo', String(getMarkedPeerId(privateGroup.raw.id, 'channel')));
  assert.match(denied.featured, /Use \/chatinfo/);
  assert.equal(chatCalls.length, before);
  const id = await profileCommand(tg, { sender, chat }, 'id', '@ExampleChannel');
  assert.ok(id.rows.some(([key, v]) => key === 'Peer ID' && v === String(getMarkedPeerId(publicChannel.raw.id, 'channel'))));
  assert.equal(chatCalls.filter(([name]) => name === 'full').length, 2);
});

test('profile card reuses a public native Telegram image but not a private personal photo', async () => {
  const { tg } = mock();
  const nativePhoto = { _: 'inputPhoto', id: {}, accessHash: {}, fileReference: new Uint8Array() };
  tg.getFullUser = async user => fullResult(user, {
    publicPhoto: { inputPhoto: nativePhoto }, fullPhoto: null,
  });
  const publicView = await profileCommand(tg, local, 'info', '@Example_Profile');
  assert.equal(renderView(publicView).attachments.profile, nativePhoto);
  tg.getFullUser = async user => fullResult(new User({ ...user.raw, contact: true }), {
    publicPhoto: null, fullPhoto: { inputPhoto: nativePhoto },
  });
  const privateView = await profileCommand(tg, local, 'info', '@Example_Profile');
  assert.equal(renderView(privateView).attachments, undefined);
});
