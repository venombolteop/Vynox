import test from 'node:test';
import assert from 'node:assert/strict';
import { CommandArt } from '../dist/ui/command-art.js';
import { renderUi } from '../dist/ui/telegram-rich.js';

const peer = { _: 'inputPeerChat', chatId: 10 };
const photo = { _: 'inputPhoto', id: 11n, accessHash: 7n, fileReference: new Uint8Array([8]) };
function fixture() {
  const calls = { gallery: 0, upload: [] };
  const state = { now: 1_000, url: 'https://example.org/sample.jpg', unavailable: false };
  const gallery = {
    async ensure() { calls.gallery++; if (state.unavailable) throw Error('offline'); },
    pick() { return { url: state.url }; },
  };
  const tg = {
    async resolvePeer(peer) { return peer; },
    async call(body, options) {
      calls.upload.push([body, options]);
      return { _: 'messageMediaPhoto', photo: { ...photo, _: 'photo' } };
    },
  };
  const shutdown = new AbortController();
  return { calls, state, shutdown, art: new CommandArt(tg, shutdown.signal, gallery, () => state.now) };
}

test('music retains its own thumbnail without contacting the gallery', async () => {
  const { art, calls } = fixture();
  assert.equal(await art.get(-10, peer, photo), photo);
  assert.deepEqual(calls, { gallery: 0, upload: [] });
});

test('art is coalesced per chat and can be reused by send and edit with native spoiler markup', async () => {
  const { art, calls } = fixture();
  const [first, second] = await Promise.all([art.get(-10, peer), art.get(-10, peer)]);
  assert.deepEqual(first, photo);
  assert.equal(second, first);
  assert.equal(art.peek(-10), first);
  assert.equal(calls.gallery, 1);
  assert.equal(calls.upload.length, 1);
  assert.deepEqual(calls.upload[0][0].media, { _: 'inputMediaPhotoExternal', url: 'https://example.org/sample.jpg' });
  for (const markup of ['<h4>Help</h4>', '<h4>Queue</h4>']) {
    const card = await renderUi(markup, async value => value, undefined, first);
    assert.match(card.content, /<img src="tg:\/\/photo\?id=track-cover" tg-spoiler\/>/);
    assert.equal(card.attachments['track-cover'], first);
  }
});

test('unsafe and animated gallery URLs are not uploaded; unavailable art backs off without breaking replies', async () => {
  for (const url of ['https://127.0.0.1/a.jpg', 'https://host.local/a.jpg', 'https://foo@example.org/a.jpg',
    'http://example.org/a.jpg', 'https://example.org/a.gif']) {
    const { art, calls, state } = fixture();
    state.url = url;
    assert.equal(await art.get(-10, peer), undefined);
    assert.equal(await art.get(-10, peer), undefined);
    assert.deepEqual(calls, { gallery: 1, upload: [] });
  }
  const { art, calls, state, shutdown } = fixture();
  state.unavailable = true;
  assert.equal(await art.get(-10, peer), undefined);
  assert.equal(await art.get(-10, peer), undefined);
  assert.equal(calls.gallery, 1);
  state.now += 60_001;
  state.unavailable = false;
  assert.deepEqual(await art.get(-10, peer), photo);
  shutdown.abort();
  assert.equal(art.peek(-10), undefined);
});

test('definite Telegram media rejection retries the card as text, but an ambiguous send never retries', async () => {
  for (const ambiguous of [false, true]) {
    let sends = 0;
    const promise = renderUi('<h4>Group settings</h4>', async card => {
      sends++;
      if (card.attachments) throw ambiguous ? new Error('timeout') : { text: 'PHOTO_INVALID' };
      return card;
    }, undefined, photo);
    if (ambiguous) await assert.rejects(promise, /timeout/);
    else assert.equal((await promise).attachments, undefined);
    assert.equal(sends, ambiguous ? 1 : 2);
  }
});

test('cold optional art never blocks a reply and later reuses the same spoiler photo', async () => {
  let release;
  const stalled = new Promise(resolve => { release = resolve; });
  let ensures = 0;
  let uploads = 0;
  const art = new CommandArt({
    async resolvePeer(input) { return input; },
    async call() {
      uploads++;
      return { _: 'messageMediaPhoto', photo: { ...photo, _: 'photo' } };
    },
  }, new AbortController().signal, {
    ensure() { ensures++; return stalled; },
    pick() { return { url: 'https://example.org/pending.jpg' }; },
  });
  assert.equal(art.take(-10, peer, photo), photo);
  assert.equal(ensures, 0);
  assert.equal(art.take(-10, peer), undefined);
  assert.equal(art.take(-10, peer), undefined);
  assert.deepEqual([ensures, uploads], [1, 0]);
  release();
  const warmed = await art.get(-10, peer);
  assert.deepEqual(warmed, photo);
  assert.equal(art.take(-10, peer), warmed);
  assert.deepEqual([ensures, uploads], [1, 1]);
});
