import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogTrack } from '../dist/media/platforms/catalogs.js';

test('catalogue adapters use pinned metadata routes without carrying tracking or redirect data', async () => {
  const id = 'ABCDEFGHIJKLMNOPQRSTUV';
  const cases = [
    [`https://open.spotify.com/intl-in/track/${id}?si=secret`,
      `https://open.spotify.com/oembed?url=${encodeURIComponent('https://open.spotify.com/track/' + id)}`,
      JSON.stringify({ title: 'Song' }), 'Spotify'],
    ['https://music.apple.com/in/album/my-song/1200000000?i=1300000000&uo=4',
      'https://itunes.apple.com/lookup?country=in&id=1300000000',
      JSON.stringify({ results: [{ trackId: 9999999999, trackName: 'Not the requested track' },
        { trackId: 1300000000, trackName: 'Song' }] }), 'Apple Music'],
    ['https://www.soundcloud.com/artist/song?foo=https://example.net',
      `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent('https://soundcloud.com/artist/song')}`,
      JSON.stringify({ title: 'Song by Artist', author_name: 'Artist' }), 'SoundCloud'],
    ['https://jiosaavn.com/song/my-song/TrackABC?utm_campaign=test',
      'https://jiosaavn.com/song/my-song/TrackABC', '<meta property="og:title" content="Song">', 'JioSaavn'],
    ['https://m.resso.com/track/my-song?rid=private',
      'https://m.resso.com/track/my-song', '<meta property="og:title" content="Song">', 'Resso'],
  ];
  for (const [source, endpoint, body, platform] of cases) {
    const metadata = await catalogTrack(source, async (url, request) => {
      assert.equal(url.href, endpoint);
      assert.equal(request.redirect, 'error');
      assert.ok(request.signal instanceof AbortSignal);
      return new Response(body);
    });
    assert.equal(metadata.title, 'Song');
    assert.equal(metadata.platform, platform);
  }
});

test('unsupported collection, shortener and non-HTTPS routes never fetch metadata', async () => {
  let requests = 0;
  const noFetch = async () => { requests++; throw new Error('unexpected route'); };
  assert.equal(await catalogTrack('https://spoti.fi/example', noFetch), undefined);
  assert.equal(await catalogTrack('https://open.spotify.com.other.example/track/ignored', noFetch), undefined);
  for (const source of [
    'http://open.spotify.com/track/ABCDEFGHIJKLMNOPQRSTUV',
    'https://open.spotify.com/album/ABCDEFGHIJKLMNOPQRSTUV',
    'https://music.apple.com/in/album/1200000000',
    'https://soundcloud.com/user/sets/set',
    'https://www.jiosaavn.com/artist/explore/ABC',
    'https://resso.com/artist/abc',
  ]) await assert.rejects(catalogTrack(source, noFetch));
  assert.equal(requests, 0);
});
