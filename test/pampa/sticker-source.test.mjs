// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import Long from 'long';
import { Document, Photo, Sticker, Video } from '@mtcute/node';
import { resolveStickerSource, downloadStickerSource, STICKER_SOURCE_MAX_BYTES } from '../../dist/modules/pampa/stickers/sticker-source.js';

const fileId = Long.fromString('7890123456789012345');
const reference = new Uint8Array([42, 2]);
const set = { _: 'inputStickerSetID', id: Long.fromInt(7), accessHash: Long.fromInt(99) };
const picDimensions = { _: 'documentAttributeImageSize', w: 512, h: 400 };
const videoDimensions = { _: 'documentAttributeVideo', duration: 2, w: 512, h: 400 };
const rawDoc = (mimeType = 'image/webp', attributes = [picDimensions], size = 4) => ({
  _: 'document', id: fileId, accessHash: Long.fromInt(43), fileReference: reference, date: 1, size, dcId: 2,
  mimeType, attributes,
});
const stAttr = { _: 'documentAttributeSticker', alt: '🫡', stickerset: set };
const customAttr = { _: 'documentAttributeCustomEmoji', alt: '🫡', stickerset: set };
const sticker = (mimeType = 'image/webp', attr = stAttr) => new Sticker(rawDoc(mimeType), attr,
  mimeType === 'video/webm' ? videoDimensions : picDimensions);
const chat = { type: 'chat', id: -100222, chatType: 'supergroup' };
const command = (props = {}) => ({ chat, replyToMessage: { origin: 'same_chat', id: 71 }, ...props });
function message(media, changes = {}, rawChanges = {}) {
  return {
    id: 71, chat, media,
    raw: { _: 'message', message: '', ...(media ? { media: { _: media.type === 'photo' ?
      'messageMediaPhoto' : 'messageMediaDocument' } } : {}), ...rawChanges },
    ...changes,
  };
}
const read = original => ({ getReplyTo: async () => original });

test('maps actual native regular sticker/photo/GIF/video wrappers to eligible Telegram source kinds', async () => {
  const photo = new Photo({ _: 'photo', id: fileId, accessHash: Long.fromInt(43), fileReference: reference, date: 1, dcId: 2,
    sizes: [{ _: 'photoSize', type: 'x', w: 512, h: 400, size: 4 }] });
  const mp4Gif = new Video(rawDoc('video/mp4', [videoDimensions, { _: 'documentAttributeAnimated' }]), videoDimensions);
  for (const [wrapper, kind] of [
    [sticker(), 'static'], [sticker('application/x-tgsticker'), 'tgs'], [sticker('video/webm'), 'webm'],
    [photo, 'image'], [new Document(rawDoc('image/jpeg')), 'image'], [new Document(rawDoc('image/png')), 'image'],
    [new Document(rawDoc('image/webp')), 'image'], [new Document(rawDoc('image/gif')), 'gif'],
    [mp4Gif, 'gif'], [new Video(rawDoc('video/mp4', [videoDimensions]), videoDimensions), 'video'],
  ]) {
    const source = await resolveStickerSource(read(message(wrapper)), command());
    assert.equal(source.kind, kind);
    assert.equal(source.messageId, 71);
    assert.equal(source.fileSize, 4);
    assert.equal(source.isCustomEmoji, false);
    if (wrapper.type === 'sticker') {
      assert.equal(source.sticker, wrapper);
      assert.equal(source.documentId, '7890123456789012345');
      assert.equal(source.document._, 'inputDocument');
      assert.equal(source.stickerSet, set);
      assert.equal(source.emoji, '🫡');
    } else assert.equal(source.document, undefined);
  }
});

test('accepts high-resolution still photos and files without raising motion limits', async () => {
  const photo = (w, h) => new Photo({ _: 'photo', id: fileId, accessHash: Long.fromInt(43),
    fileReference: reference, date: 1, dcId: 2,
    sizes: [{ _: 'photoSize', type: 'x', w, h, size: 4 }] });
  const image = (type, w, h) => new Document(rawDoc(type, [{ ...picDimensions, w, h }]));
  const original = value => resolveStickerSource(read(message(value)), command());
  for (const still of [photo(4032, 3024), image('image/jpeg', 4032, 3024),
    image('image/webp', 6000, 4000), image('image/png', 6000, 4000)]) {
    assert.equal((await original(still))?.kind, 'image');
  }
  for (const tooLarge of [photo(6001, 4000), image('image/png', 6001, 4000), image('image/gif', 4032, 3024),
    new Video(rawDoc('video/mp4', [videoDimensions]), { ...videoDimensions, w: 4032, h: 3024 })]) {
    assert.equal(await original(tooLarge), null);
  }
});

test('rejects protected, ephemeral, hidden, paid, cross-chat, and non-targeted replies before download', async () => {
  const base = command();
  const src = sticker();
  for (const candidate of [
    message(src, { id: 72 }), message(src, { chat: { ...chat, id: -100333 } }),
    message(src, { chat: { ...chat, hasContentProtection: true } }),
    message(src, { isContentProtected: true }), message(src, { ttlPeriod: 1 }),
    message(src, { isForwardedPremiumMedia: true }),
    message(src, {}, { media: { _: 'messageMediaDocument', ttlSeconds: 5 } }),
    message(src, {}, { media: { _: 'messageMediaDocument', spoiler: true } }),
    message(src, {}, { media: { _: 'messageMediaPaidMedia' } }),
    message(src, {}, { media: { _: 'messageMediaWebPage' } }),
    message(sticker('image/webp', { ...stAttr, mask: true })),
    message(new Document(rawDoc('image/png', [picDimensions], STICKER_SOURCE_MAX_BYTES + 1))),
    message(new Document(rawDoc('application/zip'))),
    message(new Document(rawDoc('image/png', [{ ...picDimensions, w: 10000, h: 10000 }]))),
    message(new Video(rawDoc('video/mp4'), { ...videoDimensions, duration: 31 })),
    message(new Video(rawDoc('video/mp4'), { ...videoDimensions, roundMessage: true })),
  ]) assert.equal(await resolveStickerSource(read(candidate), base), null);

  const notRead = { getReplyTo: async () => assert.fail('message must not be fetched') };
  for (const cmd of [
    command({ chat: { ...chat, hasContentProtection: true } }),
    command({ replyToMessage: null }),
    command({ replyToMessage: { origin: 'other_chat', id: 71 } }),
    command({ replyToMessage: { origin: 'same_chat', id: 71, isScheduled: true } }),
    command({ replyToMessage: { origin: 'same_chat', id: 71, threadId: 71, isForumTopic: true } }),
  ]) assert.equal(await resolveStickerSource(notRead, cmd), null);

  const forum = { ...chat, isForum: true };
  const forumCommand = command({ chat: forum, replyToMessage: { origin: 'same_chat', id: 71, threadId: 40, isForumTopic: true } });
  assert.equal(await resolveStickerSource(read(message(src, { chat: forum, replyToMessage: { threadId: 41 } })), forumCommand), null);
  assert.ok(await resolveStickerSource(read(message(src, { chat: forum, replyToMessage: { threadId: 40 } })), forumCommand));
});

test('custom emoji uses one visible replied-message entity and checks full document identity', async () => {
  const entity = { _: 'messageEntityCustomEmoji', documentId: fileId, offset: 0, length: 2 };
  const original = entities => message(null, {}, { message: '💫 replay', entities });
  const native = sticker('application/x-tgsticker', customAttr);
  const calls = [];
  const client = {
    ...read(original([entity])),
    getCustomEmojis: async ids => { calls.push(ids); return [native]; },
  };
  const source = await resolveStickerSource(client, command());
  assert.deepEqual(calls, [[fileId]]);
  assert.equal(source.sticker, native);
  assert.equal(source.isCustomEmoji, true);
  assert.equal(source.kind, 'tgs');
  assert.equal(source.documentId, fileId.toString());

  for (const entities of [
    [], [entity, entity], [entity, { _: 'messageEntitySpoiler', offset: 0, length: 2 }],
    [{ ...entity, offset: 50 }],
  ]) assert.equal(await resolveStickerSource({
    ...read(original(entities)), getCustomEmojis: async () => assert.fail('must not fetch an ineligible emoji'),
  }, command()), null);

  const wrong = new Sticker({ ...native.raw, id: Long.ONE }, customAttr, picDimensions);
  assert.equal(await resolveStickerSource({ ...client, getCustomEmojis: async () => [wrong] }, command()), null);
  assert.equal(await resolveStickerSource({ ...client, getCustomEmojis: async () => [sticker()] }, command()), null);
});

test('downloads only captured MTProto locations with a hard byte budget and exact completion', async () => {
  const source = await resolveStickerSource(read(message(sticker())), command());
  let signal;
  const downloader = { async *downloadAsIterable(location, parameters) {
    assert.equal(location.location._, 'inputDocumentFileLocation');
    assert.equal(location.dcId, 2);
    assert.equal(parameters.fileSize, 4);
    assert.equal(parameters.stallTimeout, 15000);
    signal = parameters.abortSignal;
    yield Uint8Array.of(1, 2);
    yield Uint8Array.of(3, 4);
  } };
  assert.deepEqual(await downloadStickerSource(downloader, source), Buffer.from([1, 2, 3, 4]));
  assert.ok(signal.aborted);
  await assert.rejects(downloadStickerSource(downloader, { ...source }), /not verified/);
  await assert.rejects(downloadStickerSource({ async *downloadAsIterable() { yield Uint8Array.of(1); } }, source), /completely/);
  await assert.rejects(downloadStickerSource({ async *downloadAsIterable() { yield new Uint8Array(5); } }, source), /allowed size/);
});


test('the download deadline aborts the native stream even if it has not yielded', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const source = await resolveStickerSource(read(message(sticker())), command());
  let signal;
  const stalled = downloadStickerSource({ async *downloadAsIterable(_, params) {
    signal = params.abortSignal;
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
  } }, source);
  const result = assert.rejects(stalled, /timed out/);
  t.mock.timers.tick(15000);
  await result;
  assert.equal(signal.aborted, true);
});
