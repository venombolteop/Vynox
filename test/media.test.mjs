import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Media } from '../dist/media/provider.js';

test('provider uses the existing API contracts and never turns user URLs into arbitrary requests', async () => {
  const seen = [];
  const m = new Media({ mediaBase: 'http://127.0.0.1:3200', ffmpeg: '/usr/bin/ffmpeg', mediaKey: 'test-key' }, async (u, opts) => {
    assert.equal(u.origin, 'http://127.0.0.1:3200');
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.headers['x-api-key'], 'test-key');
    seen.push([u.pathname, JSON.parse(opts.body)]);
    if (u.pathname.endsWith('/lyrics')) return Response.json({ lines: [{ text: 'A line' }, { text: 'Another line' }] });
    const t = { id: 'abcdefghijk', title: 'Test song', duration: 120, channel: 'Artist' };
    if (u.pathname.endsWith('/resolve')) return Response.json(t);
    if (u.pathname.endsWith('/playlist/info')) return Response.json({ videos: [t] });
    return Response.json({ results: [t, { ...t, id: 'abcdefghijz', duration: 99999 }] });
  });
  await assert.rejects(m.search('http://127.0.0.1:8888/path'), /YouTube/);
  const [song] = await m.search('Test song');
  assert.equal(song.artist, 'Artist');
  assert.equal((await m.search('https://youtu.be/abcdefghijk'))[0].seconds, 120);
  assert.equal(await m.lyrics(song), 'A line\nAnother line');
  assert.equal((await m.playlist('PlaylistTestID'))[0].id, 'abcdefghijk');
  assert.deepEqual(seen.map(v => v[0]), ['/v1/search','/v1/resolve','/v1/lyrics','/v1/playlist/info']);
  assert.throws(() => new Media({ mediaBase: 'http://other.example', ffmpeg: '/usr/bin/ffmpeg' }));
});
test('local sample decodes to 48kHz stereo signed PCM and removes temporary audio', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-test-'));
  try {
    const sample = join(dir, 'sample.wav');
    execFileSync('/usr/bin/ffmpeg', ['-nostdin','-loglevel','error','-f','lavfi','-i','sine=d=0.2',sample]);
    const m = new Media({ sample, ffmpeg: '/usr/bin/ffmpeg' });
    const [track] = await m.search('sample');
    const result = await m.audio(track);
    assert.equal(result.seconds, 0.2);
    assert.equal((await stat(result.path)).size, 38_400);
    await result.dispose();
    await assert.rejects(stat(result.path), { code: 'ENOENT' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
