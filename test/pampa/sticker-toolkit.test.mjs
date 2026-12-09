// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { StickerToolkit, degreesOf, shortPackName } from '../../dist/modules/pampa/stickers/sticker-toolkit.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const chat = { type: 'chat', chatType: 'supergroup', id: -10023, inputPeer: {} };
const owner = { type: 'user', id: 44, username: 'TestUser' };
const other = { type: 'user', id: 45 };
const pack = { id: '11', type: 'emoji', title: 'Examples', shortName: 'ExampleEmoji', count: 5, fingerprint: 'sig' };

test('rotation and pack link parsers accept only safe explicit syntax', () => {
  assert.equal(degreesOf('0'), 0);
  assert.equal(degreesOf('360°'), 360);
  assert.equal(degreesOf('72.5'), 72.5);
  for (const arg of ['-90', '361', 'NaN', '90 180', '180; echo']) assert.equal(degreesOf(arg), undefined);
  assert.equal(shortPackName('https://t.me/addemoji/FreshPack'), 'FreshPack');
  assert.equal(shortPackName('t.me/addstickers/FreshPack'), 'FreshPack');
  assert.equal(shortPackName('@FreshPack'), 'FreshPack');
  assert.equal(shortPackName('https://other.example/addemoji/FreshPack'), undefined);
  assert.equal(shortPackName('https://t.me/addemoji/FreshPack?q=1'), undefined);
});

test('/packkang binds the preview, shows segmented progress, then clones exactly once', async () => {
  const calls = [];
  const regular = { ...pack, type: 'sticker', shortName: 'ExampleStickers' };
  let confirm;
  const confirmed = new Promise(resolve => { confirm = resolve; });
  const packs = { read: async (_tg, source) => {
    assert.equal(source, 'ExampleStickers');
    return regular;
  }, clone: async (_tg, actor, username, source, title, report) => {
    calls.push([actor.id, username, source.shortName, title]);
    report({ ready: 5, total: 5, stage: 'publishing' });
    await confirmed;
    return { ...regular, title, url: 'https://t.me/addstickers/own_by_PampaRobot' };
  } };
  const toolkit = new StickerToolkit(packs, () => 1000);
  const view = await toolkit.command({}, { chat, sender: owner }, 'packkang', 'https://t.me/addstickers/ExampleStickers My copy', 'PampaRobot');
  assert.equal(view.view.title, 'Copy a pack');
  assert.match(renderView(view.view).content, /Confirm pack copy/);
  const button = view.view.buttons[0][0].callback;
  assert.match((await toolkit.callback({}, chat, owner, 5, button, 'PampaRobot')).toast, /Only/);
  toolkit.bind(view.token, 5);
  assert.match((await toolkit.callback({}, chat, other, 5, button, 'PampaRobot')).toast, /Only/);
  assert.match((await toolkit.callback({}, { ...chat, id: -10024 }, owner, 5, button, 'PampaRobot')).toast, /Only/);
  const [first, second] = await Promise.all([
    toolkit.callback({}, chat, owner, 5, button, 'PampaRobot'),
    toolkit.callback({}, chat, owner, 5, button, 'PampaRobot'),
  ]);
  assert.equal(first.view.title, 'Copying pack');
  assert.equal(first.view.featured, 'Checking the source pack…');
  assert.match(renderView(first.view).content, /▱{10} {2}0%/);
  assert.equal(first.view.buttons, undefined);
  assert.equal(calls.length, 0, 'no Telegram mutation before the confirmation callback is acknowledged');
  assert.match(second.toast, /expired/);
  const updates = [];
  const running = first.run(view => updates.push(view));
  assert.equal(first.run(), running);
  assert.equal(updates[0].featured, 'Publishing pack…');
  assert.match(renderView(updates[0]).content, /▰{10} {2}100%/);
  assert.equal(updates[0].buttons, undefined, 'do not expose a link while publication is unconfirmed');
  confirm();
  const done = await running;
  assert.equal(done.view.title, 'Sticker pack copied');
  assert.match(renderView(done.view).content, /▰{10} {2}100%/);
  assert.equal(done.view.buttons[0][0].url, 'https://t.me/addstickers/own_by_PampaRobot');
  assert.deepEqual(calls, [[44, 'PampaRobot', 'ExampleStickers', 'My copy']]);
});

test('an unconfirmed pack copy never displays success or a pack link', async () => {
  const toolkit = new StickerToolkit({ read: async () => pack, clone: async () => { throw new Error('unknown'); } });
  const preview = await toolkit.command({}, { chat, sender: owner }, 'packkang', 'ExampleEmoji', 'PampaRobot');
  toolkit.bind(preview.token, 9);
  const result = await toolkit.callback({}, chat, owner, 9, preview.view.buttons[0][0].callback, 'PampaRobot');
  const done = await result.run();
  assert.equal(done.view.buttons, undefined);
  assert.match(done.view.featured, /did not confirm/);
});

test('expired and cancelled previews never create a pack', async () => {
  let now = 0;
  const toolkit = new StickerToolkit({ read: async () => pack, clone: async () => assert.fail('must not clone') }, () => now);
  const draft = await toolkit.command({}, { chat, sender: owner }, 'packkang', 'ExampleEmoji', 'PampaRobot');
  toolkit.bind(draft.token, 5);
  const cancelled = await toolkit.callback({}, chat, owner, 5, draft.view.buttons[0][1].callback, 'PampaRobot');
  assert.equal(cancelled.view.title, 'Pack copy cancelled');
  const expiring = await toolkit.command({}, { chat, sender: owner }, 'packkang', 'ExampleEmoji', 'PampaRobot');
  toolkit.bind(expiring.token, 6);
  now = 181_000;
  assert.match((await toolkit.callback({}, chat, owner, 6, expiring.view.buttons[0][0].callback, 'PampaRobot')).toast, /expired/);
});

test('regular packs preview as custom emoji conversions, then defer exactly one reviewed job', async () => {
  const calls = [];
  const regular = { ...pack, type: 'sticker', shortName: 'RegularStickerPack' };
  const toolkit = new StickerToolkit({
    read: async () => regular,
    convertToEmoji: async (_tg, who, username, source, title) => {
      calls.push([who.id, username, source.type, title]);
      return { ...regular, type: 'emoji', title, url: 'https://t.me/addemoji/test_by_PampaRobot' };
    },
    clone: async () => assert.fail('conversion must not use the ordinary pack copy'),
  }, () => 1000);
  const preview = await toolkit.command({}, { chat, sender: owner }, 'emojipackkang', 'RegularStickerPack New Emoji', 'PampaRobot');
  assert.equal(preview.view.title, 'Convert sticker pack');
  assert.match(renderView(preview.view).content, /Stickers → custom emoji/);
  const button = preview.view.buttons[0][0].callback;
  toolkit.bind(preview.token, 9);
  assert.equal((await toolkit.callback({}, chat, other, 9, button, 'PampaRobot')).run, undefined);
  const result = await toolkit.callback({}, chat, owner, 9, button, 'PampaRobot');
  assert.equal(result.view.title, 'Converting to custom emoji');
  assert.deepEqual(calls, [], 'callback can be acknowledged before large work starts');
  assert.equal((await toolkit.callback({}, chat, owner, 9, button, 'PampaRobot')).run, undefined);
  const [done, same] = await Promise.all([result.run(), result.run()]);
  assert.equal(done.view.title, 'Emoji pack copied');
  assert.deepEqual(done, same);
  assert.deepEqual(calls, [[44, 'PampaRobot', 'sticker', 'New Emoji']]);
});

test('check existing is bound to the original preview and performs no conversion', async () => {
  const regular = { ...pack, type: 'sticker', shortName: 'RegularStickerPack' };
  let reads = 0;
  const toolkit = new StickerToolkit({
    read: async () => regular,
    findConvertedPack: async (_tg, who, username, source, title) => {
      assert.equal(who.id, owner.id);
      assert.equal(username, 'PampaRobot');
      assert.equal(source, regular);
      assert.equal(title, 'New Emoji');
      reads++;
      return { ...pack, title, count: 3, url: 'https://t.me/addemoji/existing' };
    },
    convertToEmoji: async () => assert.fail('lookup must not publish'),
  });
  const preview = await toolkit.command({}, { chat, sender: owner }, 'emojipackkang', 'RegularStickerPack New Emoji', 'PampaRobot');
  toolkit.bind(preview.token, 21);
  const button = preview.view.buttons.at(-1)[0];
  assert.equal(button.label, 'Check existing pack');
  await toolkit.callback({}, chat, other, 21, button.callback, 'PampaRobot');
  await toolkit.callback({}, chat, owner, 22, button.callback, 'PampaRobot');
  assert.equal(reads, 0);
  const result = await toolkit.callback({}, chat, owner, 21, button.callback, 'PampaRobot');
  assert.equal(reads, 1);
  assert.equal(result.view.title, 'Existing emoji pack');
  assert.ok(result.view.rows.some(row => row[1] === '3 / 5 items'));
  assert.equal(result.run, undefined);
});
