import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openDecoder, playbackVideoProfile } from '../dist/media/ffmpeg-stream.js';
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
  await assert.rejects(m.search('https://'), /YouTube track link/);
  await assert.rejects(m.playlist('https://'), /playlist link/);
  const [song] = await m.search('Test song');
  assert.equal(song.artist, 'Artist');
  assert.equal((await m.search('https://youtu.be/abcdefghijk'))[0].seconds, 120);
  assert.equal(await m.lyrics(song), 'A line\nAnother line');
  assert.equal((await m.playlist('PlaylistTestID'))[0].id, 'abcdefghijk');
  assert.deepEqual(seen.map(v => v[0]), ['/v1/search','/v1/resolve','/v1/lyrics','/v1/playlist/info']);
  assert.throws(() => new Media({ mediaBase: 'http://other.example', ffmpeg: '/usr/bin/ffmpeg' }));
  assert.throws(() => new Media({ mediaBase: 'not a url', ffmpeg: '/usr/bin/ffmpeg' }), /VM_MEDIA_URL/);
});
test('local sample streams 48kHz stereo PCM without writing raw audio or deleting the sample', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-test-'));
  try {
    const sample = join(dir, 'sample.wav');
    execFileSync('/usr/bin/ffmpeg', ['-nostdin','-loglevel','error','-f','lavfi','-i','sine=d=0.2',sample]);
    const m = new Media({ sample, ffmpeg: '/usr/bin/ffmpeg' });
    const [track] = await m.search('sample');
    const result = await m.audio(track);
    assert.equal(result.seconds, 0.2);
    assert.equal(result.path, sample);
    const decoder = openDecoder({ ...result, offset: 0 }, 'audio');
    try { assert.equal((await decoder.read(65_536)).length, 38_400); }
    finally { await decoder.close(); await result.dispose(); }
    assert.ok((await stat(sample)).size > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('bounded video preparation keeps one compact source and streams whole I420 frames', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-test-video-'));
  try {
    const input = join(dir,'video.mp4');
    execFileSync('/usr/bin/ffmpeg', ['-nostdin','-loglevel','error','-f','lavfi','-i','testsrc=size=96x64:rate=15',
      '-f','lavfi','-i','sine=frequency=900','-t','0.5','-c:v','mpeg4','-pix_fmt','yuv420p','-c:a','aac','-threads','1',input]);
    const { readFile } = await import('node:fs/promises');
    const bytes = await readFile(input);
    const media = new Media({ mediaBase: 'http://127.0.0.1:3200', ffmpeg: '/usr/bin/ffmpeg' }, async (url, opts) => {
      assert.equal(url.pathname, '/v1/download');
      assert.deepEqual(JSON.parse(opts.body), { url: 'https://www.youtube.com/watch?v=abcdefghijk', type: 'video', height: 1080, convert: 'mp4' });
      return new Response(bytes);
    });
    const prepared = await media.audio({ source: 'api', id: 'abcdefghijk', title: 'Fixture', seconds: 1, video: true });
    try {
      assert.equal(prepared.video.fps, 15);
      assert.equal(prepared.video.path, prepared.path);
      assert.deepEqual(await readdir(dirname(prepared.path)), ['source']);
      assert.equal((await stat(prepared.path)).size, bytes.length);
      const stream = openDecoder({ ...prepared, offset: 0 }, 'video');
      try {
        assert.deepEqual([prepared.video.width, prepared.video.height], [96, 64]);
        const frame = 96 * 64 * 3 / 2;
        assert.equal((await stream.read(frame * 2)).length, frame * 2);
      } finally { await stream.close(); }
    } finally { await prepared.dispose(); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('playRequest routes playlist URLs as a batch but watch URLs with list context as single tracks', async () => {
  const seen = [];
  const first = { id: 'abcdefghijk', title: 'First' };
  const second = { id: 'zyxwvutsrq1', title: 'Second' };
  const m = new Media({ mediaBase: 'https://media.example', ffmpeg: 'ffmpeg' }, async (u, options) => {
    seen.push([u.pathname, JSON.parse(options.body)]);
    return Response.json(u.pathname === '/v1/playlist/info' ? { videos: [first, second] } : first);
  });
  const playlist = await m.playRequest('https://www.youtube.com/playlist?list=PlaylistTestID');
  assert.equal(playlist.playlist, true);
  assert.deepEqual(playlist.tracks.map(t => t.id), [first.id, second.id]);
  const watch = await m.playRequest('https://www.youtube.com/watch?v=abcdefghijk&list=PlaylistTestID');
  assert.equal(watch.playlist, undefined);
  assert.deepEqual(watch.tracks.map(t => t.id), [first.id]);
  await assert.rejects(m.playRequest('https://www.youtube.com/playlist?list=bad'), /playlist link or ID/);
  await assert.rejects(m.playRequest('https://www.youtube.com.evil.example/playlist?list=PlaylistTestID'), /YouTube track link/);
  assert.deepEqual(seen.map(([path]) => path), ['/v1/playlist/info', '/v1/resolve']);
});

test('download rejection and FFmpeg failure report different stages without upstream body text', async () => {
  const track = { source: 'api', id: 'abcdefghijk', title: 'Fixture' };
  const rejection = new Media({ mediaBase: 'https://media.example', ffmpeg: '/usr/bin/ffmpeg', fallbackYoutube: {} },
    async () => new Response('SENSITIVE BODY', { status: 400 }));
  await assert.rejects(rejection.audio(track), e => e.diagnostic?.stage === 'download' &&
    e.diagnostic.api?.status === 400 && e.diagnostic.fallback === 'rejection' && !e.message.includes('SENSITIVE'));
  const invalidAudio = new Media({ mediaBase: 'https://media.example', ffmpeg: '/usr/bin/ffmpeg' },
    async () => new Response('not audio', { headers: { 'content-type': 'application/octet-stream' } }));
  await assert.rejects(invalidAudio.audio(track), e => e.diagnostic?.stage === 'decode' &&
    e.diagnostic.decoderInput === 'Media API' && e.diagnostic.reason === 'decode');
});

test('structured 400 errors keep safe API references while only known operational cases are fallback eligible', async () => {
  for (const [status, code, expected] of [[400, 'timeout', 'attempted'], [400, 'no_format', 'attempted'],
    [400, 'download_failed', 'rejection'], [403, 'bot_blocked', 'rejection'],
    [429, 'timeout', 'rejection'], [404, 'private', 'rejection']]) {
    const media = new Media({ ffmpeg: '/usr/bin/ffmpeg', mediaBase: 'https://media.example',
      fallbackYoutube: { bin: '/not-installed-test', ffmpeg: '/usr/bin/ffmpeg' } },
    async () => Response.json({ error: { code, error_id: 'err_abcdef123456', message: 'SECRET RAW UPSTREAM' } }, { status }));
    await assert.rejects(media.audio({ source: 'api', id: 'abcdefghijk', title: 'song' }), e =>
      e.diagnostic?.stage === 'download' && e.diagnostic?.fallback === expected &&
      e.diagnostic?.api?.serverCode === code && e.diagnostic?.api?.serverRef === 'err_abcdef123456' &&
      !JSON.stringify(e.diagnostic).includes('SECRET'));
  }
});

test('oversized and hostile error bodies do not become operational fallback or leak in diagnostics', async () => {
  for (const body of [
    { error: { code: 'timeout', message: 'x'.repeat(18_000) } },
    { error: { code: 'INJECTED_STATUS', message: 'SECRET', error_id: 'err_${process.env.SECRET}' } },
  ]) {
    const media = new Media({ ffmpeg: '/usr/bin/ffmpeg', mediaBase: 'https://media.example',
      fallbackYoutube: { bin: '/not-installed-test', ffmpeg: '/usr/bin/ffmpeg' } },
      async () => Response.json(body, { status: 400 }));
    await assert.rejects(media.audio({ source: 'api', id: 'abcdefghijk', title: 'song' }), e =>
      e.diagnostic.api.status === 400 && e.diagnostic.fallback === 'rejection' &&
      !e.diagnostic.api.serverCode && !e.diagnostic.api.serverRef);
  }
});


test('video output caps 4K input at 1080p and does not upscale smaller sources', () => {
  assert.deepEqual(playbackVideoProfile({ width: 3840, height: 2160 }), { width: 1920, height: 1080, fps: 15 });
  assert.deepEqual(playbackVideoProfile({ width: 854, height: 480 }), { width: 854, height: 480, fps: 15 });
  assert.deepEqual(playbackVideoProfile({ width: 1279, height: 721 }), { width: 1278, height: 720, fps: 15 });
});

test('video retries an explicit plan cap once on the same API but not generic or mismatched denials', async () => {
  const track = { source: 'api', id: 'abcdefghijk', title: 'Fixture', seconds: 1, video: true };
  for (const [detail, heights] of [
    ['Your plan caps video at 720p. Requested 1080p.', [1080, 720]],
    ['Your plan caps video at 720p. Requested 2160p.', [1080]],
    ['Forbidden', [1080]],
  ]) {
    const seen = [];
    const m = new Media({ mediaBase: 'https://media.example', ffmpeg: '/usr/bin/ffmpeg', mediaKey: 'test-key', fallbackYoutube: {} },
      async (url, options) => {
        assert.equal(url.origin, 'https://media.example');
        assert.equal(options.headers['x-api-key'], 'test-key');
        seen.push(JSON.parse(options.body).height);
        return Response.json({ detail: seen.length === 1 ? detail : 'Your plan caps video at 480p. Requested 720p.' }, { status: 403 });
      });
    await assert.rejects(m.audio(track), e => e.diagnostic.api.status === 403);
    assert.deepEqual(seen, heights);
  }
});

test('malformed media URLs reject before any provider request', async () => {
  const bad = 'https://[';
  const fetcher = async () => assert.fail('Malformed input must not reach the provider');
  assert.throws(() => new Media({ mediaBase: bad, ffmpeg: 'ffmpeg' }, fetcher),
    { message: 'VM_MEDIA_URL must be an HTTPS origin or loopback HTTP origin.' });
  const m = new Media({ mediaBase: 'https://media.example', ffmpeg: 'ffmpeg' }, fetcher);
  await assert.rejects(m.playRequest(bad), { message: 'Use a YouTube track or playlist link, or a song name.' });
  await assert.rejects(m.search(bad), { message: 'Use a YouTube track link or a song name.' });
  await assert.rejects(m.playlist(bad), { message: 'Use a YouTube playlist link or ID.' });
});
