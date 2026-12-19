import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogTrack } from '../dist/media/platforms/catalogs.js';
import { downloadTelegram, telegramTrack } from '../dist/media/platforms/telegram.js';
import { Media } from '../dist/media/provider.js';

test('Spotify metadata goes to the official oEmbed endpoint and matches go through the existing search API', async () => {
  const urls = [];
  const media = new Media({ mediaBase: 'http://127.0.0.1:3200', mediaKey: 'test-only', ffmpeg: '/usr/bin/ffmpeg' },
    async (url, options) => {
      urls.push(url.href);
      assert.equal(options.redirect, 'error');
      if (url.hostname === 'open.spotify.com') {
        if (url.pathname === '/track/abcdefghijklmnopqrstuv') {
          assert.equal(options.headers['x-api-key'], undefined);
          return new Response('<meta property="og:title" content="Example song">');
        }
        assert.equal(url.pathname, '/oembed');
        assert.equal(options.headers['x-api-key'], undefined);
        assert.equal(url.searchParams.get('url'), 'https://open.spotify.com/track/abcdefghijklmnopqrstuv');
        return Response.json({ title: 'Example song' });
      }
      assert.equal(options.headers['x-api-key'], 'test-only');
      assert.equal(JSON.parse(options.body).q, 'Example song');
      return Response.json({ results: [{ id: 'abcdefghijk', title: 'Example song', duration: 150 }] });
    });
  const result = await media.candidates('https://open.spotify.com/intl-in/track/abcdefghijklmnopqrstuv?si=tracking');
  assert.equal(result.catalog.platform, 'Spotify');
  assert.equal(result.tracks[0].id, 'abcdefghijk');
  assert.equal(urls.length, 3);
  await assert.rejects(media.candidates('https://open.spotify.com.bad.example/track/abcdefghijklmnopqrstuv'), /YouTube track/);
  await assert.rejects(catalogTrack('https://', async () => assert.fail('Malformed link must not fetch')), /HTTPS track link/);
  assert.equal(urls.length, 3, 'lookalike host triggers no requests');
});
test('Apple track ID, SoundCloud oEmbed and Saavn/Resso public metadata use declared hosts', async () => {
  const t = await catalogTrack('https://music.apple.com/in/album/example/1200000000?i=1300000000', async (url) => {
    assert.equal(url.hostname, 'itunes.apple.com');
    assert.equal(url.searchParams.get('id'), '1300000000');
    return Response.json({ results: [{ trackId: 1300000000, trackName: 'Album track', artistName: 'Artist' }] });
  });
  assert.deepEqual(t, { platform: 'Apple Music', title: 'Album track', artist: 'Artist' });
  assert.equal((await catalogTrack('https://soundcloud.com/artist/track', async () =>
    Response.json({ title: 'Track by Artist', author_name: 'Artist' }))).title, 'Track');
  const fixture = async () => new Response('<meta content="Song &amp; Remix" property="og:title">');
  assert.equal((await catalogTrack('https://www.jiosaavn.com/song/a-track/TrackABC', fixture)).title, 'Song & Remix');
  assert.equal((await catalogTrack('https://m.resso.com/track/example-123', fixture)).platform, 'Resso');
});
test('Telegram reply playback refuses cross-chat and protected media and rechecks the exact original on download', async () => {
  const chat = { id: -111, inputPeer: 'group' };
  const ref = { origin: 'same_chat', id: 25, raw: {} };
  const msg = { id: 50, chat, replyToMessage: ref };
  const audio = { type: 'audio', raw: { id: 99n }, fileSize: 500, duration: 12, title: 'Audio' };
  const original = { id: 25, chat, canBeForwarded: true, media: audio };
  let response = original, reads = 0;
  const tg = { getMessages: async () => { reads++; return [response]; },
    async *downloadAsIterable(m) { assert.equal(m.raw.id, 99n); yield Buffer.from('file'); } };
  await assert.rejects(telegramTrack(tg, { ...msg, replyToMessage: { ...ref, origin: 'other_chat' } }), /Reply to/);
  assert.equal(reads, 0);
  response = { ...original, media: { ...audio, title: '', fileName: 'Demo track.mp3' } };
  assert.equal((await telegramTrack(tg, msg)).title, 'Demo track.mp3');
  response = original;
  const t = await telegramTrack(tg, msg);
  assert.equal(t.source, 'telegram');
  assert.equal((await Array.fromAsync(downloadTelegram(tg, t)))[0].toString(), 'file');
  response = { ...original, canBeForwarded: false };
  await assert.rejects(Array.fromAsync(downloadTelegram(tg, t)), /changed or is unavailable/);
  await assert.rejects(telegramTrack(tg, msg), /Protected audio/);
});

test('cancelling Telegram audio stops before opening a file stream, even if lookup completed late', async () => {
  const pending = Promise.withResolvers(), started = Promise.withResolvers();
  const controller = new AbortController();
  const tg = {
    async getMessages() { started.resolve(); return pending.promise; },
    async *downloadAsIterable() { assert.fail('cancelled playback must not open a download'); },
  };
  const result = assert.rejects(Array.fromAsync(downloadTelegram(tg, {
    source: 'telegram', id: '99', telegram: { chat: -111, message: 25 },
  }, controller.signal)), /cancelled/);
  await started.promise;
  controller.abort(new Error('playback cancelled'));
  pending.resolve([]);
  await result;
});
