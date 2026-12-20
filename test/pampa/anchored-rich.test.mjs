// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { html } from '@mtcute/node';
import { deliverReply, editInPlace } from '../../dist/modules/pampa/ui/anchored-card.js';
import { commandTarget } from '../../dist/modules/pampa/ui/delivery.js';
import { photoUploader, RichBanners } from '../../dist/modules/pampa/ui/banner.js';
import { renderView, deliverView } from '../../dist/modules/pampa/ui/cards.js';
import { pemoji, setSmartEmojiEntries } from '../../dist/modules/pampa/ui/emoji-db.js';
import { _normalizeInputRichMessage } from '../../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

function rig(target, fail, alternatives = []) {
  const calls = [];
  return { calls, run: () => deliverReply(target, async (reply) => {
    calls.push(['send', reply]);
    if (fail && reply.replyTo === 24) throw new Error(fail);
    return 300;
  }, alternatives) };
}

test('group help replies to the requesting message, with subsequent taps editing the same card', async () => {
  const target = commandTarget('group', 24, 18);
  const r = rig(target);
  assert.equal(await r.run(), 300);
  const cardIds = [];
  await editInPlace(async () => cardIds.push(300));
  await editInPlace(async () => cardIds.push(300));
  assert.deepEqual(cardIds, [300, 300]);
  assert.deepEqual(r.calls, [['send', { replyTo: 24, mustReply: true, threadId: 18 }]]);
  assert.equal(await editInPlace(async () => { throw new Error('MESSAGE_NOT_MODIFIED'); }), undefined);
  await assert.rejects(editInPlace(async () => { throw new Error('timeout'); }), /timeout/);
});

test('only explicitly missing replies fall back in the same topic; DMs also reply to the command', async () => {
  const original = { replyTo: 24, mustReply: true, threadId: 18 };
  const existing = rig(original);
  await existing.run();
  assert.deepEqual(existing.calls, [['send', original]]);
  const missing = rig(original, 'REPLY_MESSAGE_ID_INVALID');
  await assert.rejects(missing.run(), /REPLY_MESSAGE_ID_INVALID/);
  assert.deepEqual(missing.calls, [['send', original]]);
  const alternate = rig(original, 'REPLY_MESSAGE_ID_INVALID', [22]);
  await alternate.run();
  assert.deepEqual(alternate.calls, [['send', original], ['send', { ...original, replyTo: 22 }]]);
  const timeout = rig(original, 'timeout');
  await assert.rejects(timeout.run(), /timeout/);
  assert.deepEqual(timeout.calls, [['send', original]]);
  const dm = rig(commandTarget('dm', 24));
  await dm.run();
  assert.deepEqual(dm.calls, [['send', { replyTo: 24, mustReply: true }]]);
  let passiveAttempts = 0;
  await assert.rejects(deliverReply({ threadId: 18 }, async () => {
    passiveAttempts++;
    throw new Error('REPLY_MESSAGE_ID_INVALID');
  }), /REPLY_MESSAGE_ID_INVALID/);
  assert.equal(passiveAttempts, 1);
});

test('emoji marker uses a real ordinary custom-emoji entity when a document ID is configured', () => {
  setSmartEmojiEntries({ '⚡': { ids: ['6320974618735682180'] } });
  const input = html(pemoji('⚡'));
  assert.equal(input.text, '⚡');
  assert.equal(input.entities?.[0]?._, 'messageEntityCustomEmoji');
});

test('API image becomes a native MTProto photo attachment, is reused on edit, and has a safe fallback', async () => {
  const peer = { _: 'inputPeerSelf' };
  const photo = { _: 'inputPhoto' };
  const url = 'https://cdn.example.com/art.png';
  const paths = [];
  const store = new RichBanners(async (path, target) => { paths.push([path, target]); return photo; });
  const card = renderView({ title: 'Test', img: url, imgViaPhoto: true, imgSpoiler: true });
  const content = await store.content(card, peer);
  await store.content(card, peer);
  assert.deepEqual(paths, [[url, peer]]);
  assert.match(content.content, /tg:\/\/photo\?id=art" tg-spoiler/);
  const tl = await _normalizeInputRichMessage({}, peer, content, {});
  assert.equal(tl._, 'inputRichMessageHTML');
  assert.deepEqual(tl.files, [{ _: 'inputRichFilePhoto', id: 'art', photo }]);
  const failures = new RichBanners(async () => { throw new Error('unavailable'); });
  const delivered = await deliverView({ title: 'Still useful', img: url, imgViaPhoto: true, imgSpoiler: true }, {}, card => failures.content(card, peer));
  assert.match(delivered.content, /Still useful/);
  assert.doesNotMatch(delivered.content, /tg:\/\/photo/);
  assert.equal(delivered.attachments, undefined);
  assert.equal(renderView({ title: 'Bad path', img: '../outside.png' }).attachments, undefined);
});


test('image upload passes a remote URL to MTProto, not a local file or server fetch', async () => {
  const url = 'https://cdn.example.com/art.png';
  const ref = { _: 'inputPhoto' };
  const peer = { _: 'inputPeerSelf' };
  let request;
  const handler = photoUploader({ uploadMedia: async (...args) => {
    request = args;
    return { type: 'photo', inputPhoto: ref };
  } });
  assert.equal(await handler(url, peer), ref);
  assert.deepEqual(request, [{ type: 'photo', file: url }, { peer }]);
});

test('Group Tools uses a verified topic root after a definite missing reply without repeating the top ID', async () => {
  const calls = [];
  const value = await deliverReply({ replyTo: 24, mustReply: true, threadId: 18 }, async options => {
    calls.push(options);
    if (options.replyTo === 24) throw new Error('REPLY_MESSAGE_ID_INVALID');
    return 'sent';
  }, [], async attempted => {
    assert.deepEqual(attempted, [24]);
    return [18];
  });
  assert.equal(value, 'sent');
  assert.deepEqual(calls[1], { replyTo: 18, mustReply: true });
});
