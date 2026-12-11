import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogQueries, catalogTrack, rankCatalogTracks } from '../dist/media/platforms/catalogs.js';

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
      if (platform === 'Spotify' && url.pathname === '/track/' + id) {
        assert.equal(url.search, '');
        return new Response('<meta property="og:title" content="Song">');
      }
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

test('structured metadata supplies artist and duration without visiting media URLs', async () => {
  const id = 'ABCDEFGHIJKLMNOPQRSTUV';
  const content = `<meta property="og:title" content="Song &amp; Dance">
    <script type="application/ld+json">{"@graph":[
      {"@type":"MusicRecording","name":"Wrong recording","url":"/track/no","duration":"PT2M3S"},
      {"@type":"MusicRecording","name":"Song & Dance","url":"/track/${id}",
       "byArtist":[{"name":"Artist One"},{"name":"Artist Two"}],"duration":"PT4M3S","contentUrl":"https://ignored.invalid/private.mp3"}
    ]}</script>`;
  const urls = [];
  const signals = [];
  const spotify = await catalogTrack('https://open.spotify.com/track/' + id, async (url, options) => {
    urls.push(url.pathname);
    signals.push(options.signal);
    return url.pathname === '/oembed' ? Response.json({ title: 'Song & Dance' }) : new Response(content);
  });
  assert.deepEqual(spotify, { platform: 'Spotify', title: 'Song & Dance', artist: 'Artist One, Artist Two', seconds: 243 });
  assert.deepEqual(urls.sort(), ['/oembed', '/track/' + id]);
  assert.equal(signals[0], signals[1], 'fallback shares the request deadline');
  const apple = await catalogTrack('https://music.apple.com/in/song/song/123456789', async () => Response.json({ results: [
    { trackId: 123456789, kind: 'music-video', trackName: 'not audio' },
    { trackId: 123456789, kind: 'song', trackName: 'Song', artistName: 'Artist', trackTimeMillis: 213000 },
  ] }));
  assert.equal(apple.title, 'Song');
  assert.equal(apple.seconds, 213);
  const cloud = await catalogTrack('https://soundcloud.com/artist/song', async url => url.pathname === '/oembed'
    ? new Response('', { status: 403 }) : new Response('<meta name="twitter:title" content="Song"><meta name="music:artist" content="Artist">'));
  assert.equal(cloud.artist, 'Artist');
  for (const source of ['https://jiosaavn.com/song/song/ExactId', 'https://m.resso.com/track/my-song']) {
    const audio = await catalogTrack(source, async () => new Response(`<script type="application/ld+json">
      {"@type":"MusicRecording","name":"Hindi song","byArtist":{"name":"Artist"},"duration":"PT3M"}
    </script>`));
    assert.deepEqual([audio.title, audio.artist, audio.seconds], ['Hindi song', 'Artist', 180]);
  }
});

test('matches prefer title, exact artist and duration without boosting unrelated variants', () => {
  const seed = { platform: 'Spotify', title: 'Café Song', artist: 'Artist', seconds: 180 };
  assert.deepEqual(catalogQueries(seed), ['Café Song Artist', 'Café Song']);
  const good = { title: 'Cafe Song — Official Video', artist: 'Artist', seconds: 183 };
  const wrongArtist = { title: 'Cafe Song', artist: 'Other', seconds: 180 };
  const karaoke = { title: 'Cafe Song Karaoke Cover', artist: 'Artist', seconds: 180 };
  const compilation = { title: 'Cafe Song', artist: 'Artist', seconds: 380 };
  const unrelated = { title: 'Some music', artist: 'Artist', seconds: 180 };
  assert.deepEqual(rankCatalogTracks(seed, [unrelated, compilation, karaoke, wrongArtist, good]), [good, wrongArtist, compilation, karaoke]);
  assert.deepEqual(rankCatalogTracks({ ...seed, title: 'दोस्ती' }, [{ title: 'दोस्ती', seconds: 180 }, { title: 'दस्त', seconds: 180 }]), [{ title: 'दोस्ती', seconds: 180 }]);
});

test('catalog failures expose HTTP status without the original body or user URL', async () => {
  await assert.rejects(catalogTrack('https://www.resso.com/track/_/7109738021334812673?private=1',
    async () => new Response('PRIVATE METADATA RESPONSE', { status: 502 })),
    error => error.diagnostic?.stage === 'metadata' && error.diagnostic.status === 502 &&
      !/7109738021334812673|PRIVATE METADATA RESPONSE/.test(error.message));
});
