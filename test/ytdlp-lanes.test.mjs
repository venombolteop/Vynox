import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { LocalYoutube } from '../dist/media/platforms/youtube.js';

const videoId = 'abcdefghijk';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'vm-yt-lanes-'));
  const shutdown = new AbortController();
  const operations = [];
  t.after(async () => {
    shutdown.abort();
    await Promise.allSettled(operations);
    await rm(root, { recursive: true, force: true });
  });
  const bin = join(root, 'yt-dlp');
  await writeFile(bin, `#!${process.execPath}
const { existsSync, writeFileSync } = require('node:fs');
const { basename, dirname, join } = require('node:path');
const a = process.argv.slice(2);
const output = a.includes('--output') ? a[a.indexOf('--output') + 1] : undefined;
const key = output ? basename(dirname(output)) : a.at(-1).split(':').at(-1);
const root = ${JSON.stringify(root)};
writeFileSync(join(root, key + '.started'), '');
const step = () => {
  if (key.startsWith('hold-') && !existsSync(join(root, key + '.release'))) return setTimeout(step, 15);
  if (output) writeFileSync(output.replace('%(ext)s', 'mkv'), 'fixture');
  else console.log(JSON.stringify({ entries: [{ title: key }] }));
};
step();
`, { mode: 0o700 });
  const yt = new LocalYoutube({ bin, ffmpeg: '/usr/bin/ffmpeg' }, shutdown.signal);
  const track = promise => {
    operations.push(promise);
    void promise.catch(() => {});
    return promise;
  };
  const downloadDir = async key => {
    const path = join(root, key);
    await mkdir(path);
    return path;
  };
  return {
    search: key => track(yt.search(key, 1)),
    download: (dir, signal) => track(yt.download(videoId, false, dir, false, signal)),
    downloadDir,
    release: key => writeFile(join(root, key + '.release'), ''),
    started: async (...keys) => {
      for (let i = 0; i < 300; ++i) {
        const entries = await readdir(root);
        if (keys.every(key => entries.includes(key + '.started'))) return;
        await delay(10);
      }
      assert.fail('did not start: ' + keys.join(', '));
    },
    didStart: async key => (await readdir(root)).includes(key + '.started'),
  };
}

test('yt-dlp reserves separate slots for metadata and downloads and queues a burst in FIFO order', async t => {
  const f = await fixture(t);
  const d = await Promise.all(['hold-d1', 'hold-d2', 'hold-d3', 'd4'].map(f.downloadDir));
  const [first, second, queued, behind] = d.map(path => f.download(path));
  const searches = ['hold-m1', 'hold-m2', 'm3'].map(f.search);
  await f.started('hold-d1', 'hold-d2', 'hold-m1', 'hold-m2');
  assert.equal(await f.didStart('hold-d3'), false);
  assert.equal(await f.didStart('d4'), false);
  assert.equal(await f.didStart('m3'), false);
  await f.release('hold-m1');
  assert.equal((await searches[2])[0].title, 'm3');
  assert.equal(await f.didStart('hold-d3'), false);
  await f.release('hold-d1');
  await f.started('hold-d3');
  assert.equal(await f.didStart('d4'), false);
  await f.release('hold-d3');
  await behind;
  await Promise.all([f.release('hold-d2'), f.release('hold-m2')]);
  await Promise.all([first, second, queued, ...searches]);
});

test('yt-dlp queue drops expired and aborted waiters without spawning orphan work', async t => {
  const f = await fixture(t);
  const d = await Promise.all(['hold-d1', 'hold-d2', 'aborted', 'expired', 'later'].map(f.downloadDir));
  const active = [f.download(d[0]), f.download(d[1])];
  const controller = new AbortController();
  const aborted = f.download(d[2], controller.signal);
  const expired = f.download(d[3]);
  controller.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  await assert.rejects(expired, { reason: 'busy', message: /queue wait timed out/ });
  await f.release('hold-d1');
  await f.download(d[4]);
  assert.equal(await f.didStart('aborted'), false);
  assert.equal(await f.didStart('expired'), false);
  await f.release('hold-d2');
  await Promise.all(active);
});
