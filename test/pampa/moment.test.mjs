// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { MomentRequests } from '../../dist/modules/pampa/moment/moment.js';
import { renderMomentPoster } from '../../dist/modules/pampa/moment/moment-poster.js';
import { momentThemes, momentWatermark } from '../../dist/modules/pampa/moment/moment-themes.js';
import { createHash } from 'node:crypto';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

function fixture() {
  let now = 10_000;
  const controller = new MomentRequests(() => now);
  const chat = { id: -10022, type: 'chat', chatType: 'supergroup', isForum: true, inputPeer: {} };
  const author = { type: 'user', id: 13, username: 'QuoteAuthor', displayName: 'Quote Author' };
  const requester = { type: 'user', id: 12, displayName: 'Requester' };
  const source = { id: 73, chat, sender: author, text: 'Sab attendance “seen” se laga rahe hain. @SomeUser https://t.me/private',
    entities: [], editDate: null };
  const msg = { sender: requester, replyToMessage: { id: 73, origin: 'same_chat', threadId: 24, isForumTopic: true } };
  const tg = { getReplyTo: async () => source, getMessages: async (peer, id) => {
    assert.equal(peer, chat.inputPeer); assert.equal(id, 73);
    return [source];
  } };
  return { controller, tg, chat, author, requester, source, msg, setTime: value => { now = value; } };
}

test('only the original author can approve the bound card in the original chat', async () => {
  const { controller, tg, chat, author, requester, msg } = fixture();
  const { view, token } = await controller.request(tg, chat, msg, '');
  assert.ok(token);
  const html = renderView(view).content;
  assert.match(html, /Approve poster/);
  assert.doesNotMatch(html, /attendance|SomeUser|\/private/);
  const click = view.buttons[0][0].callback;
  assert.equal((await controller.resolve(tg, chat, author, 91, click)).status, 'denied', 'bind required');
  controller.bind(token, 91);
  assert.equal((await controller.resolve(tg, chat, requester, 91, click)).status, 'denied');
  assert.equal((await controller.resolve(tg, { ...chat, id: -10023 }, author, 91, click)).status, 'denied');
  assert.equal((await controller.resolve(tg, chat, author, 92, click)).status, 'denied');
  const premature = click.replace(':yes:', ':gold:');
  assert.equal((await controller.resolve(tg, chat, author, 91, premature)).status, 'denied');
  const palette = await controller.resolve(tg, chat, author, 91, click);
  assert.equal(palette.status, 'palette', 'approval opens the palette without publishing');
  assert.deepEqual(palette.view.buttons.flat().map(button => button.label),
    ['Crimson', 'Sapphire', 'Emerald', 'Violet', 'Gold', 'Cancel poster']);
  const rich = renderView(palette.view, { guide: '5412345678901234567' }).content;
  assert.match(rich, /<tg-button[^>]*style="success"[^>]*>[^>]*🟢 Emerald<\/tg-button>/);
  assert.equal((await controller.resolve(tg, chat, requester, 91, premature)).status, 'denied');
  const choose = palette.view.buttons[1][0].callback;
  const [first, again] = await Promise.all([controller.resolve(tg, chat, author, 91, choose),
    controller.resolve(tg, chat, author, 91, choose)]);
  assert.deepEqual(first, { status: 'approved', quote: 'Sab attendance “seen” se laga rahe hain.', theme: 'emerald', format: 'poster', threadId: 24 });
  assert.equal(again.status, 'expired');
});

test('declines, expiry and changing a source cannot result in a poster', async () => {
  for (const kind of ['declined', 'expired', 'changed']) {
    const f = fixture();
    const { view, token } = await f.controller.request(f.tg, f.chat, f.msg, '');
    f.controller.bind(token, 90);
    const palette = await f.controller.resolve(f.tg, f.chat, f.author, 90, view.buttons[0][0].callback);
    assert.equal(palette.status, 'palette');
    if (kind === 'expired') f.setTime(310_000);
    if (kind === 'changed') f.source.editDate = new Date();
    const button = kind === 'declined' ? palette.view.buttons.at(-1)[0] : palette.view.buttons[0][0];
    const result = await f.controller.resolve(f.tg, f.chat, f.author, 90, button.callback);
    assert.equal(result.status, kind);
    assert.equal(result.quote, undefined);
  }
});

test('protected, forwarded, spoiler and other-chat text never reach the consent step', async () => {
  for (const [field, value] of [['isContentProtected', true], ['forward', {}], ['media', {}], ['entities', [{ kind: 'spoiler' }]],
    ['chat', { id: -10099 }], ['sender', { type: 'user', id: 99, isBot: true }]]) {
    const f = fixture();
    f.source[field] = value;
    assert.equal((await f.controller.request(f.tg, f.chat, f.msg, '')).token, undefined);
  }
  const f = fixture();
  f.chat.hasContentProtection = true;
  assert.equal((await f.controller.request(f.tg, f.chat, f.msg, '')).token, undefined);
});

test('poster renderer produces actual square PNGs for Roman Hindi and Devanagari', async () => {
  for (const quote of ['Sab attendance “seen” se laga rahe hain.', 'ग्रुप में सब चुप हैं, पर हाज़िरी पूरी है।', 'W'.repeat(220)]) {
    const poster = await renderMomentPoster(quote);
    assert.equal(poster.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(poster.readUInt32BE(16), 1080);
    assert.equal(poster.readUInt32BE(20), 1080);
    assert.ok(poster.length > 16000 && poster.length < 1024 * 1024);
  }
  await assert.rejects(renderMomentPoster('x'.repeat(221)), /out of bounds/);
});


test('the five named palettes produce distinct posters and use an @username watermark', async () => {
  assert.equal(momentWatermark(), '@PampaRobot');
  assert.equal(momentWatermark('PampaRobot'), '@PampaRobot');
  assert.equal(momentWatermark('@PampaRobot'), '@PampaRobot');
  assert.equal(momentWatermark('OtherTestBot'), '@OtherTestBot');
  assert.equal(momentWatermark('bad/username'), '@PampaRobot');
  const samples = await Promise.all(Object.keys(momentThemes).map(async theme => {
    const photo = await renderMomentPoster('Same quote for every color.', theme, 'PampaRobot');
    assert.equal(photo.readUInt32BE(16), 1080);
    return createHash('sha256').update(photo).digest('hex');
  }));
  assert.equal(new Set(samples).size, 5);
});
