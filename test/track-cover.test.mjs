import test from 'node:test';
import assert from 'node:assert/strict';
import { trackCoverUrl, TrackCovers } from '../dist/ui/track-cover.js';
import { render } from '../dist/ui/telegram-rich.js';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

const track = { source: 'api', id: '7lCDEYXw3mM' };
const peer = { _: 'inputPeerChat', chatId: 9 };
const photo = { _: 'inputPhoto', id: 12n, accessHash: 20n, fileReference: Buffer.from([1]) };

test('YouTube artwork uses only a fixed verified CDN route, and only for API tracks', () => {
  assert.equal(trackCoverUrl(track), 'https://i.ytimg.com/vi/7lCDEYXw3mM/hqdefault.jpg');
  assert.equal(trackCoverUrl({ source: 'api', id: '../evil.png' }), undefined);
  assert.equal(trackCoverUrl({ ...track, source: 'telegram' }), undefined);
  assert.equal(trackCoverUrl({ ...track, source: 'sample' }), undefined);
});

test('thumbnail fetches are bounded, deduplicated and cached by track and peer', async () => {
  let downloads = 0, uploads = 0;
  const library = new TrackCovers({
    uploadFile: async opts => {
      assert.ok(opts.abortSignal instanceof AbortSignal);
      assert.deepEqual([...opts.file], [255,216,255,217]);
      return { inputFile: { _: 'inputFile', id: 1n } };
    },
    resolvePeer: async p => p,
    call: async (request, options) => {
      uploads++;
      assert.equal(request._, 'messages.uploadMedia');
      assert.equal(request.peer, peer);
      assert.equal(request.media.file.id, 1n);
      assert.equal(options.maxRetryCount, 0);
      return { _: 'messageMediaPhoto', photo: { ...photo, _: 'photo' } };
    },
  }, async (_url, init) => {
    downloads++;
    assert.equal(init.redirect, 'error');
    assert.equal(init.headers.accept, 'image/jpeg');
    return new Response(new Uint8Array([255,216,255,217]), { headers: { 'content-type': 'image/jpeg' } });
  });
  assert.deepEqual(await Promise.all([library.get(-9, peer, track), library.get(-9, peer, track)]), [photo, photo]);
  assert.deepEqual(await library.get(-9, peer, track), photo);
  assert.equal(downloads, 1);
  assert.equal(uploads, 1);
  await library.get(-10, peer, track);
  assert.equal(downloads, 2);

  let seed = 0;
  const bad = new TrackCovers({ uploadFile() { assert.fail('must not upload HTML'); } },
    async () => { seed++; return new Response('<html>', { headers: { 'content-type': 'text/html' } }); });
  assert.equal(await bad.get(-9, peer, track), undefined);
  assert.equal(await bad.get(-9, peer, track), undefined);
  assert.equal(seed, 1, 'back off on repeated failures');
});

test('native rich attachment normalizes; explicit rejections fall back, transport errors never resend', async () => {
  const attempts = [];
  await render('<p>Now playing</p>', async card => {
    attempts.push(card);
    if (attempts.length === 1) throw Object.assign(new Error('stale photo'), { text: 'FILE_REFERENCE_EXPIRED' });
  }, undefined, photo);
  assert.equal(attempts.length, 2);
  assert.match(attempts[0].content, /tg:\/\/photo\?id=track-cover" tg-spoiler/);
  assert.equal(attempts[0].attachments['track-cover'], photo);
  const normalized = await _normalizeInputRichMessage({}, peer, attempts[0], {});
  assert.deepEqual(normalized.files, [{ _: 'inputRichFilePhoto', id: 'track-cover', photo }]);
  assert.equal(attempts[1].attachments, undefined);
  assert.doesNotMatch(attempts[1].content, /tg:\/\/photo/);
  let sends = 0;
  await assert.rejects(render('<p>Now playing</p>', async () => { sends++; throw new Error('Timeout'); }, undefined, photo));
  assert.equal(sends, 1);
});
