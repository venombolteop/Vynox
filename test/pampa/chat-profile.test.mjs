// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { Chat, FullChat } from '@mtcute/node';
import { chatProfileView } from '../../dist/modules/pampa/profiles/chat-profile.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const group = { _: 'channel', id: 3010, title: 'Pampa <Club>', megagroup: true, forum: true,
  joinRequest: true, slowmodeEnabled: true, photo: { _: 'chatPhotoEmpty' }, date: 1 };
const broadcast = { _: 'channel', id: 3020, title: 'Pampa News', broadcast: true, verified: true,
  username: 'PampaNews', usernames: [
    { _: 'username', username: 'pampanews', active: true },
    { _: 'username', username: 'PampaUpdates', active: true },
    { _: 'username', username: 'OldPampa', active: false },
  ], photo: { _: 'chatPhotoEmpty' }, date: 1 };
const full = (raw, fields = {}, linked = []) => new FullChat({
  _: 'messages.chatFull', chats: [raw, ...linked], users: [],
  fullChat: { _: 'channelFull', id: raw.id, about: 'About <Pampa>',
    readInboxMaxId: 0, readOutboxMaxId: 0, unreadCount: 0, pts: 0, botInfo: [],
    notifySettings: { _: 'peerNotifySettings' }, ...fields },
});
const rows = view => Object.fromEntries([...(view.rows ?? []), ...(view.detailSections ?? []).flatMap(section => section.rows)]);
const urls = view => (view.buttons ?? []).flat().map(button => button.url);

test('public broadcast shows valid public links but never admin fields off-chat', () => {
  const chat = new Chat(broadcast);
  const linked = { ...group, username: 'PampaDiscussion' };
  const supplied = full(broadcast, { participantsCount: 1300, adminsCount: 2, onlineCount: 10,
    pinnedMsgId: 10, linkedChatId: linked.id,
    exportedInvite: { _: 'chatInviteExported', link: 'https://t.me/+secret' } }, [linked]);
  const view = chatProfileView(chat, supplied);
  assert.equal(rows(view).Type, 'Broadcast channel');
  assert.equal(rows(view).Verified, 'Yes');
  const html = renderView(view).content;
  for (const [label, handle] of [['Username', 'PampaNews'], ['Other usernames', 'PampaUpdates'],
    ['Linked discussion', 'PampaDiscussion']]) {
    assert.ok(html.includes(`<td><b>${label}</b></td><td><a href="https://t.me/${handle}">@${handle}</a></td>`));
  }
  assert.equal(rows(view).Subscribers, '1,300');
  assert.equal(rows(view).Admins, undefined);
  assert.equal(rows(view).Online, undefined);
  assert.deepEqual(urls(view), ['https://t.me/PampaNews', 'https://t.me/PampaNews/10', 'https://t.me/PampaDiscussion']);
  assert.doesNotMatch(JSON.stringify(view), /secret|OldPampa|3020.*3010/);
});

test('private chat profile requires the same chat and omits invite, pin and private linked target', () => {
  const chat = new Chat(group);
  const linked = { ...broadcast, username: undefined, usernames: [] };
  const supplied = full(group, { onlineCount: 7, adminsCount: 2, slowmodeSeconds: 180,
    bannedCount: 14, kickedCount: 5, requestsPending: 24, pinnedMsgId: 100, antispam: true,
    linkedChatId: linked.id, availableReactions: { _: 'chatReactionsNone' } }, [linked]);
  const rejected = chatProfileView(chat, supplied);
  assert.doesNotMatch(JSON.stringify(rejected), /3010|Pampa|7/);
  const view = chatProfileView(chat, supplied, { sameChat: true });
  assert.equal(rows(view)['Forum topics'], 'On');
  assert.equal(rows(view)['Join approval'], 'On');
  assert.equal(rows(view)['Slow mode'], '3 min');
  assert.equal(rows(view).Reactions, 'Off');
  assert.equal(rows(view).Online, '7');
  assert.equal(rows(view).Admins, '2');
  assert.equal(rows(view).Members, undefined);
  assert.equal(rows(view)['Pending join requests'], undefined);
  assert.equal(rows(view)['Telegram anti-spam'], undefined);
  assert.deepEqual(urls(view), []);
  assert.doesNotMatch(JSON.stringify(view), /3020|Pinned message|Linked chat/);
  const rendered = renderView(view);
  assert.match(JSON.stringify(rendered), /Pampa &lt;Club&gt;/);
  assert.ok(view.detailSections.every(section => section.titleStyle === 'quote'));
});

test('basic-group fallback and mismatched full object do not invent unavailable numbers', () => {
  const basic = new Chat({ _: 'chat', id: 3030, title: 'Basic Group', participantsCount: 3,
    photo: { _: 'chatPhotoEmpty' }, date: 1, version: 1 });
  const view = chatProfileView(basic, full(broadcast, { participantsCount: 9999 }), { sameChat: true });
  assert.equal(rows(view).Type, 'Basic group');
  assert.equal(rows(view).Members, '3');
  assert.equal(rows(view).Description, undefined);
  assert.equal(rows(view).Admins, undefined);
  assert.equal(rows(view).Online, undefined);
});
