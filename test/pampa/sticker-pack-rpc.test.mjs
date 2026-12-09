// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Long from 'long';
import { Sticker, StickerSet, User, tl } from '@mtcute/node';
import { createStickerSet, addStickerToSet } from '@mtcute/core/methods.js';
import { StickerPacks, StickerPackError, publishConvertedEmojiPack } from '../../dist/modules/pampa/stickers/sticker-pack-rpc.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { spawnSync } from 'node:child_process';

const owner = (id) => new User({ _: 'user', id, accessHash: Long.ONE, firstName: 'Tester' });
const peer = { _: 'inputPeerChat', chatId: 23 };
const makeDocument = (id, type, set, reference = 1) => ({
  _: 'document', id: Long.fromNumber(id), accessHash: Long.fromNumber(id + 1), fileReference: new Uint8Array([reference]),
  date: 1, dcId: 2, mimeType: 'image/webp', size: Long.fromNumber(42),
  attributes: [{ _: 'documentAttributeImageSize', w: type === 'emoji' ? 100 : 512, h: type === 'emoji' ? 100 : 512 },
    { _: type === 'emoji' ? 'documentAttributeCustomEmoji' : 'documentAttributeSticker', alt: '🙂', stickerset: set }],
});
const makePack = (id, name, type, ids, reference = 1, count = ids.length) => {
  const set = { _: 'stickerSet', id: Long.fromNumber(id), accessHash: Long.ONE, title: 'Pack title', shortName: name,
    count, hash: 0, emojis: type === 'emoji' };
  const ref = { _: 'inputStickerSetID', id: set.id, accessHash: set.accessHash };
  const documents = ids.map(value => makeDocument(value, type, ref, reference));
  return new StickerSet({ _: 'messages.stickerSet', set, documents,
    packs: [{ _: 'stickerPack', emoticon: '🙂', documents: documents.map(item => item.id) }], keywords: [] });
};

test('creates a Telegram-owned pack and adds only to its recorded immutable identity after reopening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-st-pack-'));
  const db = join(dir, 'packs.sqlite');
  let service = new StickerPacks(db);
  try {
    const input = makePack(10, 'source', 'sticker', [50]).stickers[0].sticker;
    const calls = [];
    let response, device;
    const rawClient = { call: async method => {
      calls.push(method);
      if (method._ === 'stickers.createStickerSet') {
        return (response = makePack(12, method.shortName, 'sticker', [50])).full;
      }
      if (method._ === 'stickers.addStickerToSet') {
        device = method.stickerset;
        return (response = makePack(12, response.shortName, 'sticker', [50, 51])).full;
      }
      assert.fail('Unexpected native MTProto call');
    } };
    const tg = { getStickerSet: async () => response, createStickerSet: params => createStickerSet(rawClient, params),
      addStickerToSet: (set, item) => addStickerToSet(rawClient, set, item) };
    const result = await service.add(tg, owner(40), 'PampaRobot', '@AnotherUser', peer, input);
    assert.match(result.url, /^https:\/\/t.me\/addstickers\/pampa_[a-f0-9]+_by_pamparobot$/);
    assert.equal(calls[0].userId.userId, 40, 'title cannot change the owner');
    assert.equal(calls[0].title, '@AnotherUser');
    assert.equal(calls[0].stickers[0].document.id.toString(), '50');
    assert.equal(calls[0].emojis, false);
    service.close(); service = new StickerPacks(db);
    const second = await service.add(tg, owner(40), 'PampaRobot', '@AnotherUser', peer, input);
    assert.equal(second.count, 2);
    assert.equal(device.id.toString(), '12');
    assert.equal(calls.length, 2);
    response = makePack(99, response.shortName, 'sticker', [50, 51]);
    await assert.rejects(service.add(tg, owner(40), 'PampaRobot', '@AnotherUser', peer, input), /identity/);
    assert.equal(calls.length, 2, 'an unrelated pack is never appended');
    const differentOwner = await service.add(tg, owner(41), 'PampaRobot', '@AnotherUser', peer, input);
    assert.notEqual(differentOwner.shortName, result.shortName);
    assert.equal(calls.at(-1).userId.userId, 41);
  } finally { service.close(); await rm(dir, { recursive: true, force: true }); }
});

test('whole-emoji copy preserves order, uses one create and expires if the source changes', async () => {
  const service = new StickerPacks(':memory:');
  try {
    let current = makePack(10, 'source_emoji', 'emoji', [81, 72]);
    const source = current.stickers[0].sticker;
    const mutations = [];
    const tg = { getStickerSet: async () => current, createStickerSet: params => createStickerSet({ call: async method => {
      mutations.push(method);
      return makePack(12, method.shortName, 'emoji', [81, 72]).full;
    } }, params) };
    const preview = await service.read(tg, source);
    assert.equal(preview.count, 2);
    assert.equal(preview.type, 'emoji');
    const updates = [];
    const report = update => {
      assert.equal(mutations.length, 0, 'publish stage comes before the native create');
      updates.push(update);
    };
    current = makePack(10, 'source_emoji', 'emoji', [72, 81]);
    await assert.rejects(service.clone(tg, owner(42), 'PampaRobot', preview, 'Copied', report), /source pack changed/);
    assert.equal(mutations.length, 0);
    assert.deepEqual(updates, []);
    current = makePack(10, 'source_emoji', 'emoji', [81, 72], 5);
    const copy = await service.clone(tg, owner(42), 'PampaRobot', preview, 'Copied', report);
    assert.deepEqual(updates, [{ ready: 2, total: 2, stage: 'publishing' }]);
    assert.match(copy.url, /^https:\/\/t.me\/addemoji\//);
    assert.equal(copy.type, 'emoji');
    assert.equal(mutations.length, 1);
    assert.equal(mutations[0].emojis, true);
    assert.equal(mutations[0].userId.userId, 42);
    assert.deepEqual(mutations[0].stickers.map(item => item.document.id.toString()), ['81', '72']);
    current = makePack(10, 'source_emoji', 'emoji', [81], 1, 2);
    await assert.rejects(service.read(tg, 'source_emoji'), /complete/);
  } finally { service.close(); }
});

test('fresh custom emoji uses a provisional upload and confirms the final custom document', async () => {
  const service = new StickerPacks(':memory:');
  try {
    const data = Buffer.from('RIFFxyz1WEBP0000');
    const tg = {
      uploadFile: async params => {
        assert.equal(params.file, data);
        return { inputFile: { _: 'inputFile', id: Long.ONE, parts: 1, name: params.fileName, md5Checksum: '' } };
      },
      uploadMedia: async (media, opts) => {
        assert.equal(opts.peer, peer);
        assert.equal(media._, 'inputMediaUploadedDocument');
        assert.equal(media.mimeType, 'image/webp');
        const attr = media.attributes.find(item => item._ === 'documentAttributeSticker');
        assert.equal(attr.stickerset._, 'inputStickerSetEmpty');
        assert.equal(media.attributes.some(item => item._ === 'documentAttributeCustomEmoji'), false);
        assert.ok(media.attributes.some(item => item._ === 'documentAttributeImageSize' && item.w === 100 && item.h === 100));
        const doc = makeDocument(81, 'sticker', attr.stickerset);
        return new Sticker(doc, attr, media.attributes.at(-1));
      },
      createStickerSet: async params => createStickerSet({ call: async request => {
        assert.equal(request.emojis, true);
        assert.equal(request.stickers[0].document.id.toString(), '81');
        const response = makePack(55, request.shortName, 'emoji', [81]);
        assert.equal(response.full.documents[0].attributes[1]._, 'documentAttributeCustomEmoji');
        return response.full;
      } }, params),
    };
    const result = await service.add(tg, owner(23), 'PampaRobot', 'emoji', peer,
      { data, mime: 'image/webp', kind: 'staticSticker', filename: 'generated.webp' }, 'emoji');
    assert.equal(result.type, 'emoji');
  } finally { service.close(); }
});

test('an ambiguous Telegram mutation is sanitized and never followed by an automatic retry', async () => {
  const service = new StickerPacks(':memory:');
  try {
    const input = makePack(10, 'source', 'sticker', [50]).stickers[0].sticker;
    let attempted = 0;
    const tg = { createStickerSet: async () => { attempted++; throw new Error('secret hash must not reach chat'); } };
    await assert.rejects(service.add(tg, owner(40), 'PampaRobot', undefined, peer, input), error =>
      error instanceof StickerPackError && error.message.includes('did not confirm') && !error.message.includes('secret'));
    assert.equal(attempted, 1);
  } finally { service.close(); }
});


test('converting a regular pack uploads each 100×100 item, then creates exactly one ordered custom emoji pack',
  { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const service = new StickerPacks(':memory:');
  try {
    const sample = createCanvas(512, 450);
    const ctx = sample.getContext('2d');
    ctx.fillStyle = '#1596ff';
    ctx.fillRect(20, 0, 460, 450);
    const data = await sample.encode('webp');
    const original = makePack(9, 'public_stickers', 'sticker', [51, 52]);
    for (const doc of original.full.documents) doc.size = data.length;
    original.full.packs = [
      { _: 'stickerPack', emoticon: '🌻', documents: [Long.fromNumber(51)] },
      { _: 'stickerPack', emoticon: '🌙', documents: [Long.fromNumber(52)] },
    ];
    let download = 0, converted = 0, created = 0;
    let failSecond = true, expireOnce = false, publishError;
    let reads = 0, verifyReads = 0;
    let timedOutPack;
    const tg = {
      getStickerSet: async () => { reads++; return original; },
      async *downloadAsIterable() {
        download++;
        if (expireOnce) { expireOnce = false; throw new Error('FILE_REFERENCE_EXPIRED'); }
        yield failSecond && download === 2 ? Buffer.alloc(data.length) : data;
      },
      uploadFile: async ({ file, fileName }) => {
        const image = await loadImage(file);
        assert.deepEqual([image.width, image.height], [100, 100]);
        const pixels = createCanvas(100, 100).getContext('2d');
        pixels.drawImage(image, 0, 0);
        assert.equal(pixels.getImageData(0, 0, 1, 1).data[3], 0, 'aspect ratio padding stays transparent');
        return { inputFile: { _: 'inputFile', id: Long.ONE, parts: 1, name: fileName, md5Checksum: '' } };
      },
      uploadMedia: async (media, opts) => {
        assert.deepEqual(opts.peer, owner(41).inputPeer, 'upload is scoped to the requester, not the command chat');
        const attr = media.attributes.find(item => item._ === 'documentAttributeSticker');
        const size = media.attributes.find(item => item._ === 'documentAttributeImageSize');
        return new Sticker(makeDocument(100 + converted++, 'sticker', attr.stickerset), attr, size);
      },
      call: async (request, opts) => {
        if (request._ === 'messages.getStickerSet' && timedOutPack) {
          verifyReads++;
          assert.equal(request.stickerset.shortName, timedOutPack.shortName);
          assert.equal(opts.timeout, 4000);
          if (verifyReads === 1) {
            const partial = makePack(30, timedOutPack.shortName, 'emoji', [161]);
            partial.full.set.title = 'Timed out publish';
            return partial.full;
          }
          return timedOutPack.full;
        }
        assert.equal(request._, 'stickers.createStickerSet');
        assert.equal(opts.maxRetryCount, 0);
        created++;
        if (publishError) {
          if (publishError.code === -503) {
            timedOutPack = makePack(30, request.shortName, 'emoji', [161, 162]);
            timedOutPack.full.set.title = request.title;
          }
          throw publishError;
        }
        assert.equal(request.emojis, true);
        assert.deepEqual(request.stickers.map(item => item.emoji), ['🌻', '🌙']);
        return makePack(20, request.shortName, 'emoji', request.stickers.map(item => Number(item.document.id.toString()))).full;
      },
    };
    const preview = await service.read(tg, 'public_stickers');
    const failedProgress = [];
    await assert.rejects(service.convertToEmoji(tg, owner(41), 'PampaRobot', preview, 'A new pack',
      state => failedProgress.push(state)), /Item 2 of 2 \(static\) failed during conversion/);
    assert.deepEqual(failedProgress, [{ ready: 1, total: 2, stage: 'converting' }]);
    assert.equal(created, 0, 'a failed conversion must not create a partial emoji pack');
    failSecond = false;
    expireOnce = true;
    const readsBefore = reads;
    const completedProgress = [];
    const result = await service.convertToEmoji(tg, owner(41), 'PampaRobot', preview, 'A new pack', state => {
      assert.equal(created, 0, 'publishing progress precedes the native create call');
      completedProgress.push(state);
    });
    assert.deepEqual(completedProgress, [
      { ready: 1, total: 2, stage: 'converting' }, { ready: 2, total: 2, stage: 'publishing' },
    ]);
    assert.equal(reads - readsBefore, 2, 'one read plus one refresh of the same source pack');
    assert.equal(result.type, 'emoji');
    assert.equal(result.count, 2);
    assert.match(result.url, /^https:\/\/t\.me\/addemoji\//);
    assert.equal(created, 1);
    assert.equal(original.type, 'sticker');
    assert.equal(original.count, 2);

    publishError = new Error('PACK_SHORT_NAME_OCCUPIED sensitive data');
    await assert.rejects(service.convertToEmoji(tg, owner(41), 'PampaRobot', preview, 'Other title'),
      error => /already exists/.test(error.message) && !/sensitive/.test(error.message));
    assert.equal(created, 2, 'a publication error never causes an automatic second create');

    publishError = new tl.RpcError(-503, 'Timeout');
    const timeoutProgress = [];
    const recovered = await service.convertToEmoji(tg, owner(41), 'PampaRobot', preview, 'Timed out publish',
      progress => timeoutProgress.push(progress.stage));
    assert.equal(recovered.recovered, true);
    assert.equal(recovered.count, 2);
    assert.equal(recovered.url, 'https://t.me/addemoji/' + timedOutPack.shortName);
    assert.equal(created, 3, 'timeout triggers only a read, not a second mutation');
    assert.equal(verifyReads, 2, 'a partial response did not count as success');
    assert.equal(timeoutProgress.at(-1), 'verifying');
    assert.equal(service.logs.recent(1)[0].stage, 'recovered');

    publishError = new tl.RpcError(400, 'STICKER_VIDEO_BIG');
    await assert.rejects(service.convertToEmoji(tg, owner(41), 'PampaRobot', preview, 'Rejected publish'),
      /Telegram rejected an oversized video emoji.*No pack was created/);
    assert.equal(created, 4, 'a known video-size rejection does not retry publication');
    assert.equal(verifyReads, 2, 'a definitive rejection does not trigger the timeout-recovery lookup');
  } finally { service.close(); }
});

test('the native publication request sends all 120 ordered references exactly once', async () => {
  const userId = { _: 'inputUser', userId: 42, accessHash: Long.ONE };
  const documents = Array.from({ length: 120 }, (_, i) => ({
    _: 'inputStickerSetItem', emoji: '🙂',
    document: { _: 'inputDocument', id: Long.fromNumber(i + 10), accessHash: Long.ONE, fileReference: Uint8Array.of(i) },
  }));
  let calls = 0;
  await assert.rejects(publishConvertedEmojiPack({ call: async (method, options) => {
    calls++;
    assert.equal(method._, 'stickers.createStickerSet');
    assert.equal(method.emojis, true);
    assert.equal(method.userId, userId);
    assert.deepEqual(method.stickers, documents);
    assert.deepEqual(options, { floodSleepThreshold: 0, maxRetryCount: 0, throw503: true, timeout: 30_000 });
    throw new Error('Unconfirmed publication');
  } }, userId, 'Sample pack', 'sample_by_pamparobot', documents), /Unconfirmed publication/);
  assert.equal(calls, 1);
});

test('mixed native TGS, WebP and WebM keep order and fetch a fresh animation reference without rendering it',
  { skip: spawnSync('ffmpeg', ['-version']).status !== 0 }, async () => {
  const service = new StickerPacks(':memory:');
  try {
    const canvas = createCanvas(512, 400);
    const context = canvas.getContext('2d');
    context.fillStyle = '#24a4ff';
    context.fillRect(20, 20, 400, 360);
    const webp = await canvas.encode('webp');
    const fixture = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=512x384:rate=12:duration=0.5',
      '-an', '-c:v', 'libvpx-vp9', '-threads', '1', '-f', 'webm', 'pipe:1']);
    assert.equal(fixture.status, 0, fixture.stderr.toString());
    const webm = fixture.stdout;
    const videoAttr = (w, h) => ({ _: 'documentAttributeVideo', duration: 0.5, w, h, nosound: true });
    const source = (ref, ids = [51, 52, 53]) => {
      const pack = makePack(19, 'mixed_pack', 'sticker', ids, ref);
      pack.full.documents[0].mimeType = 'application/x-tgsticker';
      pack.full.documents[0].size = 42;
      pack.full.documents[1].size = webp.length;
      const video = pack.full.documents[2];
      video.size = webm.length;
      video.mimeType = 'video/webm';
      video.attributes[0] = videoAttr(512, 384);
      return pack;
    };
    let reads = 0, downloads = 0, uploads = 0, publishes = 0;
    let changeOnRefresh = false, oversizedUpload = false;
    const tg = {
      getStickerSet: async () => {
        reads++;
        return changeOnRefresh && reads === 5 ? source(reads, [83, 52, 53]) : source(reads);
      },
      async *downloadAsIterable() {
        downloads++;
        yield downloads % 2 === 1 ? webp : webm; // TGS never reaches the local decoder.
      },
      uploadFile: async params => {
        uploads++;
        if (params.fileMime === 'video/webm') {
          assert.equal(params.file.subarray(0, 4).toString('hex'), '1a45dfa3');
          assert.ok(params.file.length <= 64 * 1024);
          const decoded = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
            '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'], { input: params.file });
          assert.equal(decoded.status, 0, decoded.stderr.toString());
          assert.ok(decoded.stdout.length >= 2 * 100 * 100 * 3, 'video contains multiple 100×100 frames');
          assert.equal(decoded.stdout.length % (100 * 100 * 3), 0);
        } else {
          const image = await loadImage(params.file);
          assert.deepEqual([image.width, image.height], [100, 100]);
        }
        return { inputFile: { _: 'inputFile', id: Long.ONE, parts: 1, name: params.fileName, md5Checksum: '' } };
      },
      uploadMedia: async uploaded => {
        const attr = uploaded.attributes.find(item => item._ === 'documentAttributeSticker');
        const video = uploaded.mimeType === 'video/webm';
        const size = uploaded.attributes.find(item => item._ === (video ? 'documentAttributeVideo' : 'documentAttributeImageSize'));
        assert.deepEqual([size.w, size.h], [100, 100]);
        if (video) assert.equal(size.nosound, true);
        const doc = makeDocument(video ? 101 : 100, 'sticker', attr.stickerset);
        doc.mimeType = uploaded.mimeType;
        if (video && oversizedUpload) doc.size = Long.fromNumber(65_537);
        return new Sticker(doc, attr, size);
      },
      call: async request => {
        publishes++;
        assert.equal(request._, 'stickers.createStickerSet');
        assert.deepEqual(request.stickers.map(item => item.document.id.toString()), ['51', '100', '101']);
        assert.equal(request.stickers[0].document.fileReference[0], 3, 'uses the fresh TGS file reference');
        const output = makePack(20, request.shortName, 'emoji', [151, 152, 153]);
        output.full.documents[0].mimeType = 'application/x-tgsticker';
        output.full.documents[2].mimeType = 'video/webm';
        output.full.documents[2].attributes[0] = videoAttr(100, 100);
        return output.full;
      },
    };
    const original = await service.read(tg, 'mixed_pack');
    assert.equal(original.count, 3);
    const progress = [];
    const pack = await service.convertToEmoji(tg, owner(41), 'PampaRobot', original, 'Mixed output', p => progress.push(p));
    assert.equal(pack.type, 'emoji');
    assert.equal(pack.count, 3);
    assert.deepEqual([reads, downloads, uploads, publishes], [3, 2, 2, 1]);
    assert.deepEqual(progress.map(e => [e.stage, e.ready]), [['converting', 1], ['converting', 2], ['publishing', 3]]);
    changeOnRefresh = true;
    await assert.rejects(service.convertToEmoji(tg, owner(41), 'PampaRobot', original, 'Another title'), /source pack changed/);
    assert.equal(publishes, 1, 'a changed animation never creates a partial new pack');
    changeOnRefresh = false;
    oversizedUpload = true;
    await assert.rejects(service.convertToEmoji(tg, owner(41), 'PampaRobot', original, 'Oversized output'),
      /Item 3 of 3 \(webm\) failed during upload.*64 KiB limit/);
    assert.equal(publishes, 1, 'an oversized provisional upload never reaches publication');
  } finally { service.close(); }
});

test('checking the destination pack uses the owner-and-title-specific name without a mutation', async () => {
  const service = new StickerPacks(':memory:');
  try {
    const source = await service.read({ getStickerSet: async () => makePack(10, 'original', 'sticker', [50]) }, 'original');
    const names = [];
    const tg = { call: async (request, options) => {
      assert.equal(request._, 'messages.getStickerSet');
      assert.equal(options.timeout, 8000);
      names.push(request.stickerset.shortName);
      const pack = makePack(11, names.at(-1), 'emoji', [80]);
      pack.full.set.title = 'My emoji';
      return pack.full;
    } };
    const found = await service.findConvertedPack(tg, owner(41), 'PampaRobot', source, 'My emoji');
    assert.equal(found.count, 1);
    assert.match(found.url, /^https:\/\/t\.me\/addemoji\/pampa_/);
    await service.findConvertedPack(tg, owner(42), 'PampaRobot', source, 'My emoji');
    assert.notEqual(names[0], names[1]);
  } finally { service.close(); }
});


test('custom emoji checks the byte limit before uploading a converted WebM', async () => {
  const service = new StickerPacks(':memory:');
  try {
    const data = Buffer.alloc(65_537);
    data.writeUInt32BE(0x1a45dfa3);
    const tg = { uploadFile: async () => assert.fail('oversized input must never upload') };
    await assert.rejects(service.add(tg, owner(40), 'PampaRobot', 'Too big', peer,
      { data, filename: 'test.webm', mime: 'video/webm', kind: 'videoSticker', width: 100, height: 100 }, 'emoji'),
    /converted video exceeds the 64 KiB limit/);
  } finally { service.close(); }
});
