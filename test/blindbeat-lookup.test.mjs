import test from 'node:test';
import assert from 'node:assert/strict';
import { findBlindbeatTracks } from '../dist/modules/blindbeat/lookup.js';
import { blindbeatSelection } from '../dist/modules/blindbeat/game.js';

const makeTrack = (n, seconds = 180) => ({
  source: 'api', id: 'zzzzzzzzz' + String(n).padStart(2, '0'), title: 'Test song ' + n, seconds,
});
const ready = (tracks) => blindbeatSelection(tracks, () => 0);
const trackWithoutDuration = (n) => ({ ...makeTrack(n), seconds: undefined });

test('one normal lookup is sufficient when the media API returns four eligible songs', async () => {
  const calls = [];
  const tracks = await findBlindbeatTracks('Arijit Singh', async (query, limit) => {
    calls.push([query, limit]);
    return [1, 2, 3, 4].map(n => makeTrack(n));
  });
  assert.deepEqual(calls, [['Arijit Singh', 12]]);
  assert.ok(ready(tracks));
});

test('Bollywood recovers from compilations, duplicate songs and an unavailable alternate query', async () => {
  const calls = [];
  const tracks = await findBlindbeatTracks('bollywood', async query => {
    calls.push(query);
    if (query === 'bollywood') return [makeTrack(1, 7200), makeTrack(2), makeTrack(2)];
    if (query.includes('Arijit')) throw new Error('Provider route not available');
    if (query.includes('Shreya')) return [makeTrack(3), makeTrack(4)];
    return [makeTrack(2), makeTrack(5)];
  });
  assert.equal(calls.length, 4);
  assert.ok(calls.slice(1).every(q => /bollywood/i.test(q)));
  assert.deepEqual(ready(tracks).choices.map(t => t.id), [2, 5, 3, 4].map(n => makeTrack(n).id));
});

test('missing durations are filled from exact video lookups and substitutions are ignored', async () => {
  const calls = [];
  const tracks = await findBlindbeatTracks('Hindi', async query => {
    calls.push(query);
    if (!query.startsWith('https://')) return [1, 2, 3, 4, 5].map(trackWithoutDuration);
    const id = new URL(query).searchParams.get('v');
    const n = Number(id.slice(-2));
    if (n === 5) return [makeTrack(9)];
    return [makeTrack(n, 210)];
  });
  assert.equal(calls.filter(url => url.startsWith('https://')).length, 4);
  assert.ok(ready(tracks));
  assert.equal(tracks[4].seconds, undefined);

  const mismatched = await findBlindbeatTracks('Hindi', async query =>
    query.startsWith('https://') ? [makeTrack(9)] : [trackWithoutDuration(1)]);
  assert.equal(ready(mismatched), undefined);
  assert.equal(mismatched[0].seconds, undefined);
});

test('provider failure and process cancellation never turn into guessed tracks', async () => {
  await assert.rejects(findBlindbeatTracks('Bollywood', async () => { throw new Error('down'); }), /unavailable/);
  const stop = new AbortController();
  let calls = 0;
  const result = await findBlindbeatTracks('Bollywood', async () => { calls++; stop.abort(); return [makeTrack(1)]; }, stop.signal);
  assert.deepEqual(result, []);
  assert.equal(calls, 1);
});

test('Blindbeat can request a larger API shortlist without changing the normal music search size', async () => {
  const { Media } = await import('../dist/media/provider.js');
  const limits = [];
  const media = new Media({ ffmpeg: '/usr/bin/ffmpeg', mediaBase: 'http://127.0.0.1:3200' }, async (url, init) => {
    assert.equal(url.pathname, '/v1/search');
    const { limit } = JSON.parse(init.body);
    limits.push(limit);
    return new Response(JSON.stringify({ results: Array.from({ length: 14 }, (_, index) => ({
      id: makeTrack(index).id, title: 'Song ' + index, duration: index < 5 ? 7200 : 180,
    })) }), { headers: { 'content-type': 'application/json' } });
  });
  const normal = await media.search('Bollywood');
  assert.deepEqual(normal.map(track => track.seconds), [7200, 7200, 7200, 7200, 7200]);
  assert.equal(ready(normal), undefined, 'long tracks are playable but not eligible for Blindbeat');
  const tracks = await findBlindbeatTracks('Bollywood', (query, limit) => media.search(query, limit));
  assert.equal(ready(tracks).choices.length, 4);
  assert.ok(ready(tracks).choices.every(track => track.seconds === 180));
  assert.deepEqual(limits, [5, 12]);
});
