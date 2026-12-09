// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { test } from 'node:test';
import assert from 'node:assert/strict';
import Long from 'long';
import { ChatMember, FullUser, User } from '@mtcute/node';
import {
  userProfileBadgeLines, userProfileExtras, userProfilePublicLinks,
} from '../../dist/modules/pampa/profiles/profile-extras.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const id = 42;
const emoji = Long.fromString('6335801170203052035');
const rawUser = { _: 'user', id, firstName: 'Pampa' };
const user = new User(rawUser);
const makeFull = ({ data = {}, profile = {}, chats = [], uid = id } = {}) =>
  new FullUser({
    _: 'users.userFull', users: [{ ...rawUser, ...data, id: uid }], chats,
    fullUser: { _: 'userFull', id: uid, ...profile },
  });
const rows = sections => Object.fromEntries(sections.flatMap(section => section.rows));

test('profile extras show public profile values and emit only escaped rich markup', () => {
  const full = makeFull({
    data: {
      emojiStatus: {
        _: 'emojiStatusCollectible', collectibleId: Long.ONE, documentId: emoji,
        title: 'Moon <sprite>', slug: 'moon', patternDocumentId: Long.ONE,
        centerColor: 1, edgeColor: 2, patternColor: 3, textColor: 4,
      },
      profileColor: { _: 'peerColor', color: 12, backgroundEmojiId: emoji },
    },
    profile: {
      personalChannelId: 21, stargiftsCount: 12,
      savedMusic: { _: 'document', id: Long.ONE, accessHash: emoji, fileReference: new Uint8Array(0),
        date: 1, dcId: 1, size: 100, mimeType: 'audio/mpeg', attributes: [
          { _: 'documentAttributeAudio', duration: 120, title: 'Night Drive', performer: 'Pampa FM' },
        ] },
      botVerification: { _: 'botVerification', botId: 4, icon: emoji,
        description: { _: 'textWithEntities', text: 'Community <badge>', entities: [] } },
      stories: { _: 'peerStories', peer: { _: 'peerUser', userId: id }, stories: [
        { _: 'storyItem', pinned: true, public: true },
        { _: 'storyItem', pinned: true, closeFriends: true },
        { _: 'storyItem', public: true },
        { _: 'storyItemSkipped' },
      ] },
    },
    chats: [{ _: 'channel', id: 21, broadcast: true, title: 'Pampa News', username: 'PampaNews' }],
  });
  const sections = userProfileExtras(user, full);
  assert.deepEqual(rows(sections), {
    'Emoji status': 'Moon <sprite>', 'Third-party verification': 'Community <badge>',
    'Linked channel': { type: 'telegram-usernames', handles: ['PampaNews'], context: 'Pampa News' }, 'Profile color': 'Custom',
    'Profile background': 'Custom emoji', 'Displayed gifts': '12', 'Public pinned stories shown': '1',
  });
  assert.deepEqual(userProfilePublicLinks(user, full), [
    ['Open linked channel · @PampaNews', 'https://t.me/PampaNews'],
  ]);
  const rendered = renderView({ detailSections: sections, noteLines: userProfileBadgeLines(user, full) }).content;
  assert.match(rendered, /emoji-id="6335801170203052035"/);
  assert.match(rendered, /Moon &lt;sprite&gt;/);
  assert.ok(rendered.includes('Pampa News · <a href="https://t.me/PampaNews">@PampaNews</a>'));
  assert.match(rendered, /Community &lt;badge&gt;/);
  assert.doesNotMatch(rendered, /<sprite>|<badge>|Night Drive|Pampa FM/);
});

test('private, absent, expired and misidentified data is omitted rather than guessed', () => {
  const full = makeFull({
    data: { emojiStatus: { _: 'emojiStatus', documentId: emoji, until: 1 }, phone: '0987654321', accessHash: emoji },
    profile: {
      personalChannelId: 21, birthday: { _: 'birthday', day: 1, month: 2, year: 1990 },
      storiesPinnedAvailable: true, commonChatsCount: 8,
    },
    chats: [{ _: 'channel', id: 21, broadcast: true, title: 'Private Chat',
      usernames: [{ _: 'username', username: 'ExpiredHandle', active: true, expired: true }] }],
  });
  assert.deepEqual(userProfileExtras(user, full), []);
  assert.deepEqual(userProfileBadgeLines(user, full), []);
  assert.deepEqual(userProfilePublicLinks(user, full), []);
  assert.deepEqual(userProfileExtras(user, makeFull({ uid: 43, profile: { stargiftsCount: 10 } })), []);
});

test('only current verified membership is surfaced and anonymous admins are not disclosed', () => {
  const member = raw => new ChatMember(raw, null);
  const date = Date.UTC(2024, 2, 6) / 1000;
  assert.deepEqual(rows(userProfileExtras(user, undefined, member({
    _: 'channelParticipant', userId: id, date, rank: 'Helper',
  }))), { Role: 'Member', 'Member tag': 'Helper', Joined: '2024-03-06 UTC' });
  const admin = { _: 'channelParticipantAdmin', userId: id, promotedBy: 33, date, rank: 'Private rank' };
  assert.deepEqual(userProfileExtras(user, undefined, member({
    ...admin, adminRights: { _: 'chatAdminRights', anonymous: true },
  })), []);
  assert.deepEqual(userProfileExtras(user, undefined, member({
    _: 'channelParticipant', userId: id + 1, date, rank: 'Wrong subject',
  })), []);
  const banned = { _: 'channelParticipantBanned', peer: { _: 'peerUser', userId: id }, date, kickedBy: 2 };
  assert.deepEqual(userProfileExtras(user, undefined, member({
    ...banned, left: true, bannedRights: { _: 'chatBannedRights', viewMessages: true, untilDate: 0 },
  })), []);
});

test('bots have a separate capability table with actual active users only', () => {
  const bot = new User({ ...rawUser, bot: true, botActiveUsers: 0, botHasMainApp: true, botChatHistory: true });
  assert.deepEqual(rows(userProfileExtras(bot)), {
    'Monthly active users': '0', 'Can join groups': 'Yes', 'Receives all group messages': 'Yes', Capabilities: 'Mini App',
  });
  const minBot = new User({ ...rawUser, bot: true, min: true, botNochats: true });
  const result = rows(userProfileExtras(minBot));
  assert.equal(result['Monthly active users'], undefined);
  assert.equal(result['Receives all group messages'], undefined);
});
