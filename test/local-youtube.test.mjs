import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, stat, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDecoder } from '../dist/media/ffmpeg-stream.js';
import { Media } from '../dist/media/provider.js';
import { LocalYoutube } from '../dist/media/platforms/youtube.js';
import { mediaTimeouts } from '../dist/media/timeouts.js';
import { mediaDiagnostic } from '../dist/media/failure.js';
import { config } from '../dist/config/env.js';

const id = 'abcdefghijk';
const ffmpeg = '/usr/bin/ffmpeg';
const env = { VM_API_ID: '1234', VM_API_HASH: 'a'.repeat(32) };
const noApi = async () => { throw new Error('unexpected Media API call'); };

test('local mode finds installer files automatically; existing API retains priority', async t => {
  const state = await mkdtemp(join(tmpdir(), 'vn-youtube-config-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const localEnv = { ...env, VM_STATE_DIR: state };
  const bin = join(state, 'youtube', 'bin', 'yt-dlp');
  await mkdir(join(bin, '..'), { recursive: true });
  await writeFile(bin, '', { mode: 0o700 });
  const withApi = { ...localEnv, VM_MEDIA_URL: 'https://example.com' };
  assert.equal(config(withApi).localYoutube, undefined);
  assert.equal(config(withApi).fallbackYoutube.bin, bin);
  assert.equal(config({ ...withApi, VM_MEDIA_MODE: 'api' }).fallbackYoutube, undefined);
  assert.equal(config({ ...withApi, VM_MEDIA_MODE: 'local' }).localYoutube.bin, bin);
  assert.equal(config(localEnv).localYoutube.bin, bin);
  assert.equal(config(localEnv).localYoutube.maxHeight, 2160);
  assert.equal(config(localEnv).localYoutube.cookieFile, join(state, 'youtube', 'cookies', 'cookies.txt'));
  assert.equal(config({ ...localEnv, VM_YTDLP_PROXY: 'http://operator:secret@localhost' }).localYoutube.migrateCredentials, true);
  assert.throws(() => config({ ...localEnv, VM_MEDIA_MODE: 'api' }), /VM_MEDIA_URL/);
  const settings = join(state, 'youtube', 'settings.json');
  await writeFile(settings, '{"maxHeight":4320,"aria2c":false,"fragments":2}');
  assert.equal(config(localEnv).localYoutube.maxHeight, 4320);
  assert.equal(config(localEnv).localYoutube.aria2c, undefined);
  await writeFile(settings, '{"maxHeight":360}');
  assert.throws(() => config(localEnv), /maxHeight/);
  assert.equal(config(withApi).fallbackYoutube, undefined);
});

async function fixture(t, mediaFile, solver = "normal") {
  const base = await mkdtemp(join(tmpdir(), 'vn-local-test-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const bin = join(base, 'yt-dlp'), cookies = join(base, 'job.cookies'), capture = join(base, 'argv.json');
  const cookieText = '# Netscape HTTP Cookie File\n';
  await writeFile(cookies, cookieText, { mode: 0o600 });
  await writeFile(bin, `#!${process.execPath}
const { readFileSync, writeFileSync, copyFileSync } = require('node:fs');
const a = process.argv.slice(2);
const arg = key => a[a.indexOf(key) + 1];
const cookie = arg('--cookies'), proxyFile = arg('--config-locations');
writeFileSync(${JSON.stringify(capture)}, JSON.stringify({
  a, proxy: a.includes('--config-locations') ? readFileSync(proxyFile, 'utf8') : null,
  cookie: a.includes('--cookies') ? readFileSync(cookie, 'utf8') : null,
  secret: process.env.VM_BOT_TOKEN ?? null
}));
const mode = ${JSON.stringify(solver)};
if (mode !== 'normal' && a.some(x => x.startsWith('deno:'))) {
  console.error(mode === 'denied' ? 'HTTP Error 403: signature solving failed' : mode === 'ratelimit' ? 'HTTP Error 429: signature solving failed' : 'Signature solving failed');
  process.exit(1);
}
if (a.includes('--cookies')) writeFileSync(cookie, 'changed cookie copy');
const row = { id: ${JSON.stringify(id)}, title: 'The Song', channel: 'Artist', availability: 'public', duration: 1 };
if (a.includes('--output')) {
  copyFileSync(${JSON.stringify(mediaFile ?? '')}, arg('--output').replace('%(ext)s', 'mkv'));
} else if (a.includes('--flat-playlist')) {
  console.log(JSON.stringify({ entries: [row, { ...row, availability: 'private' }, { ...row, is_live: true }] }));
} else console.log(JSON.stringify(row));
`, { mode: 0o700 });
  return { base, bin, cookies, capture, cookieText };
}
test('search, canonical watch links and ordered filtered playlists work without an API', async t => {
  const { bin, cookies, capture, cookieText } = await fixture(t);
  const proxyFile = cookies + '.proxy';
  await writeFile(proxyFile, 'socks5h://user:demo-secret@localhost:1234\n', { mode: 0o600 });
  const media = new Media({ ffmpeg, localYoutube: { bin, cookieFile: cookies, proxyFile, ffmpeg } }, noApi);
  assert.equal((await media.candidates('music; not a shell')).tracks[0].id, id);
  const trace = JSON.parse(await readFile(capture, 'utf8'));
  assert.deepEqual(trace.a.slice(-2), ['--', 'ytsearch5:music; not a shell']);
  assert.equal(trace.a.some(x => x.includes('demo-secret')), false);
  assert.match(trace.proxy, /demo-secret/);
  assert.equal(trace.secret, null);
  assert.equal(trace.cookie, cookieText);
  assert.equal(await readFile(cookies, 'utf8'), cookieText);
  for (const url of ['https://youtu.be/' + id, 'https://www.youtube.com/shorts/' + id,
    'https://www.youtube.com/embed/' + id]) {
    assert.equal((await media.search(url))[0].title, 'The Song');
    assert.equal(JSON.parse(await readFile(capture, 'utf8')).a.at(-1), 'https://www.youtube.com/watch?v=' + id);
  }
  assert.equal((await media.playlist('https://www.youtube.com/playlist?list=PL00000000')).length, 1);
  await assert.rejects(media.search('https://evil.example/' + id), /YouTube track link/);
  assert.equal(await media.lyrics((await media.search('The Song'))[0]), undefined);
  await writeFile(proxyFile, 'file:///not-allowed');
  await assert.rejects(media.search('The Song'), /invalid proxy.txt URL/);
  await writeFile(proxyFile, '');
  await media.search('The Song');
  assert.equal(JSON.parse(await readFile(capture, 'utf8')).proxy, null);
  await chmod(cookies, 0o644);
  await assert.rejects(media.search('The Song'), /private regular file/);
});

test('local download routes audio and video into the existing FFmpeg playback output', async t => {
  const tmp = await mkdtemp(join(tmpdir(), 'vn-local-ffmpeg-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const path = join(tmp, 'fixture.mkv');
  try {
    execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=size=64x64:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1', '-c:v', 'mpeg4', '-c:a', 'pcm_s16le', path]);
  } catch (err) {
    if (err.code === 'ENOENT') return t.skip('FFmpeg is not installed');
    throw err;
  }
  const { bin, capture, base, cookies } = await fixture(t, path);
  const media = new Media({ ffmpeg, localYoutube: { bin, ffmpeg } }, noApi);
  const track = (await media.search('The Song'))[0];
  for (const video of [false, true]) {
    const output = await media.audio({ ...track, video });
    try {
      assert.ok(output.seconds >= 0.99);
      assert.equal(!!output.video, video);
      if (output.video) {
        assert.deepEqual([output.video.width, output.video.height], [64, 64]);
        assert.equal((await stat(output.video.path)).size, (await stat(path)).size);
      }
      const { a } = JSON.parse(await readFile(capture, 'utf8'));
      assert.equal(a[a.indexOf('--format') + 1], video ? 'bv[height<=1080][height>720]+ba/b[height<=1080][height>720]/bv[height<=720][height>480]+ba/b[height<=720][height>480]/bv[height<=480][height>360]+ba/b[height<=480][height>360]/bv[height<=360]+ba/b[height<=360]' : 'bestaudio/best');
      assert.equal(a[a.indexOf('--proxy') + 1], '');
      assert.equal(a[a.indexOf('--concurrent-fragments') + 1], '4');
      assert.equal(a.includes('--downloader'), false);
      assert.equal(a.at(-1), 'https://www.youtube.com/watch?v=' + id);
    } finally { await output.dispose(); }
  }
  const aria2c = join(base, 'aria2c');
  await writeFile(aria2c, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  for (const [flags, expected] of [[{ aria2c }, true], [{ aria2c, cookies }, false],
    [{ aria2c, proxy: 'http://localhost:1234' }, false], [{ aria2c: '/absent/aria2c' }, false]]) {
    const accelerated = new Media({ ffmpeg, localYoutube: { ...flags, bin, ffmpeg, fragments: 2 } }, noApi);
    const audio = await accelerated.audio(track);
    try {
      const { a } = JSON.parse(await readFile(capture, 'utf8'));
      assert.equal(a[a.indexOf('--concurrent-fragments') + 1], '2');
      assert.equal(a.includes('--downloader'), expected);
      assert.equal(a.includes('dash,m3u8:native'), expected);
      assert.equal(a.includes(aria2c), expected);
    } finally { await audio.dispose(); }
  }
});

test('local /vplay prefers 1080p and falls back through 720p, 480p and 360p without requiring split formats', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vn-local-low-res-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bin = join(root, 'yt-dlp');
  await writeFile(bin, `#!${process.execPath}
const { writeFileSync } = require('node:fs');
const args = process.argv.slice(2);
const value = flag => args[args.indexOf(flag) + 1];
const output = value('--output');
const mode = require('node:path').basename(require('node:path').dirname(output));
const available = { hd: { b: 1080, bv: 720 }, medium: { bv: 720, b: 480 }, split: { bv: 480 }, progressive: { b: 360 }, low: { b: 240 } }[mode];
const chosen = value('--format').split('/').find(branch => {
  const role = branch.split('[')[0];
  const height = available[role];
  if (!height || (role === 'bv' && !branch.includes('+ba'))) return false;
  return [...branch.matchAll(/height(<=|>)([0-9]+)/g)]
    .every(([, op, bound]) => op === '<=' ? height <= +bound : height > +bound);
});
if (!chosen) process.exit(1);
writeFileSync(output.replace('%(ext)s', 'mkv'), String(available[chosen.split('[')[0]]));
`, { mode: 0o700 });
  const local = new LocalYoutube({ bin, ffmpeg, maxHeight: 2160 });
  for (const [mode, height] of [['hd', 1080], ['medium', 720], ['split', 480], ['progressive', 360], ['low', 240]]) {
    const dir = join(root, mode);
    await mkdir(dir);
    const actual = await local.download(id, true, dir, false);
    assert.equal(await readFile(actual, 'utf8'), String(height));
  }
});

test('uses supported player clients and retries a signature failure with the next solver only', async t => {
  for (const mode of ['solver', 'denied', 'ratelimit']) {
    const { base, bin, capture } = await fixture(t, undefined, mode);
    const deno = join(base, 'deno');
    await writeFile(deno, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    const media = new Media({ ffmpeg, localYoutube: { bin, ffmpeg, runtimes: { deno },
      playerClients: ['default', 'tv', 'tv_samsung', 'web', 'mweb'] } }, noApi);
    if (mode !== 'solver') await assert.rejects(media.search('https://youtu.be/' + id), /source unavailable/);
    else assert.equal((await media.search('https://youtu.be/' + id))[0].id, id);
    const { a } = JSON.parse(await readFile(capture, 'utf8'));
    assert.ok(a.includes('youtube:player_client=default,tv,tv_samsung,web,mweb'));
    assert.ok(a.some(x => x.startsWith('node:')));
    assert.equal(a.some(x => x.startsWith('deno:')), mode !== 'solver');
  }
});

test('WPC browser starts only for an explicitly configured public, direct watch request', async t => {
  const { base, bin, capture, cookies } = await fixture(t);
  const wpc = { bin, browser: join(base, 'browser'), display: join(base, 'xvfb-run'), plugins: join(base, 'plugins') };
  await writeFile(wpc.browser, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await writeFile(wpc.display, '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o700 });
  for (const [options, expected] of [[{}, true], [{ cookies }, false], [{ proxy: 'http://localhost:9090' }, false]]) {
    const media = new Media({ ffmpeg, localYoutube: { bin, ffmpeg, wpc, ...options } }, noApi);
    await media.search('https://youtu.be/' + id);
    const { a } = JSON.parse(await readFile(capture, 'utf8'));
    assert.equal(a.includes('--plugin-dirs'), expected);
    assert.equal(a.includes('youtubepot-wpc:browser_path=' + wpc.browser), expected);
  }
});

test('auto keeps API first, falls back once per lookup, and returns to the API after cooldown', async t => {
  const { bin, capture } = await fixture(t);
  const seen = [];
  let failed = false;
  const row = { id, title: 'From API', duration: 1 };
  const media = new Media({ ffmpeg, mediaBase: 'https://example.com', fallbackYoutube: { bin, ffmpeg } },
    async url => {
      seen.push(url.pathname);
      if (failed) return new Response('offline', { status: 503 });
      return Response.json({ results: [row] });
    });
  assert.equal((await media.search('healthy'))[0].title, 'From API');
  await assert.rejects(stat(capture), { code: 'ENOENT' });
  failed = true;
  const [result] = await media.search('outage');
  assert.equal(result.title, 'The Song');
  assert.equal(result.youtubeBackend, 'local');
  assert.equal((await media.search('different request'))[0].title, 'The Song');
  assert.equal(seen.filter(x => x === '/v1/search').length, 2);
  assert.equal((await media.search('https://youtu.be/' + id))[0].id, id);
  assert.equal((await media.playlist('PlaylistTestID')).length, 1);
  await assert.rejects(media.lyrics(result), /Media API could not answer/);
  assert.deepEqual(seen.slice(-3), ['/v1/resolve', '/v1/playlist/info', '/v1/lyrics']);
  const now = Date.now();
  t.mock.method(Date, 'now', () => now + 16_000);
  failed = false;
  assert.equal((await media.search('outage'))[0].title, 'From API');
});

test('no fallback on explicit API refusals, normal empty responses or cancelled jobs', async t => {
  const { bin, capture } = await fixture(t);
  const options = { ffmpeg, mediaBase: 'https://example.com', fallbackYoutube: { bin, ffmpeg } };
  const track = { source: 'api', id, title: 'Fixture', seconds: 1 };
  for (const status of [400, 401, 403, 429]) {
    const media = new Media(options, async () => new Response('denied', { status }));
    await assert.rejects(media.search('subject'), /Media API rejected/);
    await assert.rejects(media.audio(track), /Audio could not be prepared/);
  }
  const empty = new Media(options, async () => Response.json({ results: [] }));
  assert.deepEqual(await empty.search('no matches'), []);
  const notFound = new Media(options, async () => new Response(null, { status: 404 }));
  assert.deepEqual(await notFound.search('https://youtu.be/' + id), []);
  const stop = new AbortController();
  const cancelled = new Media(options, async () => {
    stop.abort(new Error('cancelled on purpose'));
    throw new Error('network unavailable');
  }, undefined, stop.signal);
  await assert.rejects(cancelled.search('cancelled'), /cancelled on purpose/);
  await assert.rejects(stat(capture), { code: 'ENOENT' });
});

test('fallback decodes local audio after API download failure and does not re-request a locally resolved track', async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'vn-fallback-test-'));
  t.after(() => rm(scratch, { recursive: true, force: true }));
  const input = join(scratch, 'audio.wav');
  execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', input]);
  const { bin, capture } = await fixture(t, input);
  const called = [];
  const media = new Media({ ffmpeg, mediaBase: 'https://example.com', fallbackYoutube: { bin, ffmpeg } },
    async url => { called.push(url.pathname); throw new DOMException('timed out', 'TimeoutError'); });
  const known = { source: 'api', id, title: 'Fixture', seconds: 1 };
  const audio = await media.audio(known);
  const stream = openDecoder({ ...audio, offset: 0 }, 'audio');
  try { assert.equal((await stream.read(262_144)).length, 192_000); }
  finally { await stream.close(); await audio.dispose(); }
  const [track] = await media.search('local fallback');
  const local = await media.audio(track);
  try { assert.equal(local.seconds, 1); }
  finally { await local.dispose(); }
  assert.equal(JSON.parse(await readFile(capture, 'utf8')).a.at(-1), 'https://www.youtube.com/watch?v=' + id);
  assert.deepEqual(called, ['/v1/download', '/v1/search']);
});

test('failed auto fallback preserves sanitized API and downloader reasons, including API cooldown', async t => {
  const { bin } = await fixture(t);
  await writeFile(bin, '#!/bin/sh\necho "ERROR: HTTP Error 429 https://user:SECRET@proxy.invalid/" >&2\nexit 1\n');
  let calls = 0;
  const media = new Media({ ffmpeg, mediaBase: 'https://example.com', fallbackYoutube: { bin, ffmpeg } },
    async () => { calls++; return new Response('PRIVATE BODY', { status: 503 }); });
  const check = backoff => error => {
    assert.match(error.message, /Media API unavailable and local yt-dlp/);
    const diag = mediaDiagnostic(error);
    assert.deepEqual(diag.api, { stage: 'search', reason: 'http', status: 503, ...(backoff ? { backoff: true } : {}) });
    assert.equal(diag.local, 'rate');
    assert.equal(diag.stage, 'search');
    assert.ok(diag.elapsedMs >= 0);
    assert.doesNotMatch(JSON.stringify(error), /SECRET|PRIVATE BODY|proxy\.invalid/);
    return true;
  };
  await assert.rejects(media.search('a failed query'), check(false));
  await assert.rejects(media.search('a fresh failed query'), check(true));
  assert.equal(calls, 1);
});

test('local-only lookup failures identify missing downloader without exposing paths', async () => {
  const media = new Media({ ffmpeg, localYoutube: { bin: '/absent/test-private-bin', ffmpeg } }, noApi);
  await assert.rejects(media.search('query'), error => {
    const diag = mediaDiagnostic(error);
    assert.equal(diag.stage, 'search');
    assert.equal(diag.local, 'runtime');
    assert.equal(diag.api, undefined);
    assert.doesNotMatch(JSON.stringify(error), /test-private-bin/);
    return true;
  });
});

test('auto search gives both providers the extended deadline without waiting on a successful lookup', async t => {
  const { bin, capture } = await fixture(t);
  const realTimeout = AbortSignal.timeout.bind(AbortSignal);
  const delays = [];
  t.mock.method(AbortSignal, 'timeout', ms => { delays.push(ms); return realTimeout(ms); });
  const media = new Media({ ffmpeg, mediaBase: 'https://example.com', fallbackYoutube: { bin, ffmpeg } },
    async () => new Response(null, { status: 503 }));
  assert.equal((await media.search('ordinary fast fixture'))[0].title, 'The Song');
  assert.deepEqual(delays, [mediaTimeouts.apiSearch, mediaTimeouts.localSearch]);
  assert.deepEqual(delays, [12_000, 25_000]);
  const { a } = JSON.parse(await readFile(capture, 'utf8'));
  assert.equal(a[a.indexOf('--socket-timeout') + 1], '12');
});
