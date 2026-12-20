import test from 'node:test';
import assert from 'node:assert/strict';
import { LookupCache } from '../dist/media/lookup-cache.js';
import { Media } from '../dist/media/provider.js';
import { TelegramVoice } from '../dist/voice/telegram.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

test('parallel metadata requests share an in-flight lookup; expiry and failures do not get stuck', async () => {
  let calls = 0, time = 0;
  const cache = new LookupCache(() => time);
  const delayed = Promise.withResolvers();
  const one = cache.get('same', 100, () => { calls++; return delayed.promise; }, Boolean);
  const two = cache.get('same', 100, () => { calls++; return delayed.promise; }, Boolean);
  await tick();
  assert.equal(calls, 1);
  delayed.resolve('found');
  assert.deepEqual(await Promise.all([one, two]), ['found', 'found']);
  assert.equal(await cache.get('same', 100, async () => 'wrong', Boolean), 'found');
  time = 100;
  await assert.rejects(cache.get('same', 100, async () => { throw new Error('offline'); }, Boolean), /offline/);
  assert.equal(await cache.get('same', 100, async () => 'recovered', Boolean), 'recovered');
  assert.equal(await cache.get('local', 0, async () => 'old proxy', Boolean), 'old proxy');
  assert.equal(await cache.get('local', 0, async () => 'new proxy', Boolean), 'new proxy');
});

test('API search and canonical link aliases avoid duplicate requests and return independent track objects', async () => {
  let searchCalls = 0, resolveCalls = 0;
  const row = { id: 'abcdefghijk', title: 'Song' };
  const media = new Media({ mediaBase: 'https://example.org', ffmpeg: '/usr/bin/ffmpeg' }, async url => {
    if (url.pathname === '/v1/search') { searchCalls++; return Response.json({ results: [row] }); }
    if (url.pathname === '/v1/resolve') { resolveCalls++; return Response.json(row); }
    assert.fail('unexpected endpoint');
  });
  const [a, b] = await Promise.all([media.search('Song'), media.search('Song')]);
  assert.equal(searchCalls, 1);
  a[0].title = 'mutated';
  assert.equal(b[0].title, 'Song');
  assert.equal((await media.search('Song'))[0].title, 'Song');
  assert.equal(searchCalls, 1);
  await media.search('https://youtu.be/abcdefghijk');
  await media.search('https://www.youtube.com/shorts/abcdefghijk');
  assert.equal(resolveCalls, 1);
});

test('a known exact-group hint can reach media preparation while the ID read is still pending', async () => {
  const group = -1001234567890, calls = [], direct = Promise.withResolvers();
  const selected = { id: group, full: { call: { _: 'inputGroupCall', id: 1n, accessHash: 2n } } };
  const prepared = Promise.withResolvers();
  const voice = new TelegramVoice({
    getFullChat: async peer => {
      calls.push(peer);
      return peer === group ? direct.promise : selected;
    },
    call: async () => assert.fail('no mutation'),
  }, {
    audio: async () => { prepared.resolve(); throw new Error('test stop'); },
  }, () => assert.fail('no engine'), () => '@knownGroup');
  const playback = assert.rejects(voice.start(group, { id: 'sample', source: 'sample', title: 'test' }, () => {}), /test stop/);
  await prepared.promise;
  assert.deepEqual(calls, [group, '@knownGroup']);
  direct.resolve(selected);
  await playback;
});
