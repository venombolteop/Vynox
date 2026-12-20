import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, delimiter } from 'node:path';

const supported = process.platform === 'linux' && process.getuid?.() !== 0 &&
  ['x64', 'arm64'].includes(process.arch);
async function fixture(t, settings = { maxHeight: 1080, fragments: 2 }) {
  const dir = await mkdtemp(join(tmpdir(), 'youtube-full setup-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const scriptDir = join(dir, 'scripts'), bin = join(dir, 'bin'), state = join(dir, 'state');
  const youtube = join(state, 'youtube'), file = join(youtube, 'settings.json'), trace = join(dir, 'trace');
  for (const p of [scriptDir, bin, join(youtube, 'cookies'), join(youtube, 'proxy')]) await mkdir(p, { recursive: true });
  await copyFile(new URL('../scripts/setup-youtube-full.sh', import.meta.url), join(scriptDir, 'setup-youtube-full.sh'));
  await writeFile(file, JSON.stringify(settings), { mode: 0o600 });
  await writeFile(join(youtube, 'cookies', 'cookies.txt'), 'existing cookie', { mode: 0o600 });
  await writeFile(join(youtube, 'proxy', 'proxy.txt'), 'existing proxy', { mode: 0o600 });
  await writeFile(join(dir, '.env'), 'VM_MEDIA_MODE=api\n');
  await writeFile(join(bin, 'python3'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await writeFile(join(bin, 'apt-get'), '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  await writeFile(join(bin, 'sudo'), '#!/bin/sh\nprintf "sudo:%s\\n" "$*" >> "$TRACE"\n', { mode: 0o700 });
  await writeFile(join(scriptDir, 'setup-youtube.sh'), 'printf "base:%s\\n" "$*" >> "$TRACE"\n');
  await writeFile(join(scriptDir, 'setup-youtube-wpc.sh'), 'printf "wpc:%s\\n" "$*" >> "$TRACE"\nexit "${WPC_EXIT:-0}"\n');
  const run = (args, extra = {}) => spawnSync('bash', [join(scriptDir, 'setup-youtube-full.sh'), ...args], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, ...extra, PATH: bin + delimiter + process.env.PATH, TRACE: trace, VM_STATE_DIR: state },
  });
  return { run, youtube, file, trace, dir };
}

test('one command wires OS packages, runtimes and Playwright, preserving bot and credentials', { skip: !supported }, async t => {
  const x = await fixture(t);
  const out = x.run([]);
  assert.equal(out.status, 0, out.stderr);
  assert.deepEqual((await readFile(x.trace, 'utf8')).trim().split('\n'), [
    'sudo:apt-get update', 'sudo:apt-get install -y curl ffmpeg aria2 unzip python3-venv xvfb xauth',
    'base:--runtimes', 'wpc:--playwright --deps',
  ]);
  assert.deepEqual(JSON.parse(await readFile(x.file, 'utf8')), { maxHeight: 1080, fragments: 2, wpc: true });
  assert.equal(await readFile(join(x.dir, '.env'), 'utf8'), 'VM_MEDIA_MODE=api\n');
  assert.equal(await readFile(join(x.youtube, 'cookies/cookies.txt'), 'utf8'), 'existing cookie');
  assert.equal(await readFile(join(x.youtube, 'proxy/proxy.txt'), 'utf8'), 'existing proxy');
});

test('managed mode avoids sudo, preserves explicit opt-out, and reports an incomplete browser step', { skip: !supported }, async t => {
  const x = await fixture(t, { wpc: false });
  const out = x.run(['--no-deps']);
  assert.equal(out.status, 0, out.stderr);
  assert.equal(await readFile(x.trace, 'utf8'), 'base:--runtimes\nwpc:--playwright\n');
  assert.deepEqual(JSON.parse(await readFile(x.file, 'utf8')), { wpc: false });
  const failing = await fixture(t, { maxHeight: 1080 });
  const failure = failing.run(['--no-deps'], { WPC_EXIT: '8' });
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /existing WPC settings were not changed/);
  assert.deepEqual(JSON.parse(await readFile(failing.file, 'utf8')), { maxHeight: 1080 });
});
