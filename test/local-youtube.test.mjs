import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Media } from '../dist/media/provider.js';
import { config } from '../dist/config/env.js';

const id = 'abcdefghijk';
const ffmpeg = '/usr/bin/ffmpeg';
const env = { VM_API_ID: '1234', VM_API_HASH: 'a'.repeat(32) };
const noApi = async () => { throw new Error('unexpected Media API call'); };

test('local mode is optional; an existing configured API keeps priority in auto mode', () => {
  assert.equal(config({ ...env, VM_MEDIA_URL: 'https://example.com', VM_YTDLP_BIN: '/opt/yt-dlp' }).localYoutube, undefined);
  assert.equal(config({ ...env, VM_YTDLP_BIN: '/opt/yt-dlp' }).localYoutube.bin, '/opt/yt-dlp');
  assert.equal(config({ ...env, VM_MEDIA_MODE: 'local', VM_MEDIA_URL: 'https://example.com', VM_YTDLP_BIN: '/opt/yt-dlp',
    VM_YTDLP_PROXY: 'socks5h://localhost:1234' }).localYoutube.proxy, 'socks5h://localhost:1234');
  assert.throws(() => config({ ...env, VM_MEDIA_MODE: 'api' }), /VM_MEDIA_URL/);
  assert.throws(() => config({ ...env, VM_MEDIA_MODE: 'local', VM_YTDLP_PROXY: 'file:///secret' }), /Invalid VM_YTDLP_PROXY/);
  assert.throws(() => config({ ...env, VM_MEDIA_MODE: 'local', VM_YTDLP_COOKIES: 'relative' }), /absolute/);
});

async function fixture(t, mediaFile) {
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
  const proxy = 'socks5h://user:demo-secret@localhost:1234';
  const media = new Media({ ffmpeg, localYoutube: { bin, cookies, proxy, ffmpeg } }, noApi);
  assert.equal((await media.candidates('music; not a shell')).tracks[0].id, id);
  const trace = JSON.parse(await readFile(capture, 'utf8'));
  assert.deepEqual(trace.a.slice(-2), ['--', 'ytsearch5:music; not a shell']);
  assert.equal(trace.a.some(x => x.includes('demo-secret')), false);
  assert.match(trace.proxy, /demo-secret/);
  assert.equal(trace.secret, null);
  assert.equal(trace.cookie, cookieText);
  assert.equal(await readFile(cookies, 'utf8'), cookieText);
  assert.equal((await media.search('https://youtu.be/' + id))[0].title, 'The Song');
  assert.equal((await media.playlist('https://www.youtube.com/playlist?list=PL00000000')).length, 1);
  await assert.rejects(media.search('https://evil.example/' + id), /YouTube track link/);
  assert.equal(await media.lyrics((await media.search('The Song'))[0]), undefined);
  await chmod(cookies, 0o644);
  await assert.rejects(media.search('The Song'), /private regular Netscape/);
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
  const { bin, capture } = await fixture(t, path);
  const media = new Media({ ffmpeg, localYoutube: { bin, ffmpeg } }, noApi);
  const track = (await media.search('The Song'))[0];
  for (const video of [false, true]) {
    const output = await media.audio({ ...track, video });
    try {
      assert.ok(output.seconds >= 0.99);
      assert.equal(!!output.video, video);
      const { a } = JSON.parse(await readFile(capture, 'utf8'));
      assert.equal(a[a.indexOf('--format') + 1], video ? 'bv[height<=360]+ba/b[height<=360]' : 'ba/b');
      assert.equal(a[a.indexOf('--proxy') + 1], '');
      assert.equal(a.at(-1), 'https://www.youtube.com/watch?v=' + id);
    } finally { await output.dispose(); }
  }
});
