import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, copyFile, writeFile, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { provisionManagedMedia } from '../dist/modules/update/media-setup.js';

const fp = 'a'.repeat(64);
const stamp = 1786000000000;
async function stateFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'vm-managed-youtube-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('managed startup verifies once per installer version and reinstalls tools if a verified binary disappears', async t => {
  const dir = await stateFixture(t);
  const states = [];
  let calls = 0, present = false;
  const dependencies = {
    clock: () => stamp, fingerprint: async () => fp,
    run: async (state, signal) => { assert.equal(state, dir); assert.equal(signal.aborted, false); calls++; present = true; return 0; },
  };
  const invoke = () => provisionManagedMedia(dir, new AbortController().signal, x => states.push(x), () => present, dependencies);
  await invoke(); await invoke();
  assert.equal(calls, 1);
  assert.deepEqual(states, ['preparing', 'verified', 'verified']);
  present = false;
  await invoke();
  assert.equal(calls, 2);
});

test('partial Chromium setup is throttled; cancellation does not overwrite the previous report', async t => {
  const dir = await stateFixture(t), states = [];
  let clock = stamp, calls = 0;
  const dependencies = {
    clock: () => clock, fingerprint: async () => fp,
    run: async () => { calls++; return 2; },
  };
  const invoke = () => provisionManagedMedia(dir, new AbortController().signal, x => states.push(x), () => false, dependencies);
  await invoke(); await invoke();
  assert.deepEqual(states, ['preparing', 'partial', 'partial']);
  assert.equal(calls, 1);
  clock += 7 * 60 * 60_000;
  await invoke();
  assert.equal(calls, 2);
  const saved = await readFile(join(dir, '.youtube-managed-setup'), 'utf8');
  const controller = new AbortController();
  await provisionManagedMedia(dir, controller.signal, x => states.push(x), () => false, {
    ...dependencies, fingerprint: async () => 'b'.repeat(64), run: async () => { controller.abort(); return null; },
  });
  assert.equal(await readFile(join(dir, '.youtube-managed-setup'), 'utf8'), saved);
});

test('managed script runs the ordinary and full installers without requesting OS privileges', {
  skip: process.platform !== 'linux' || process.getuid?.() === 0,
}, async t => {
  const root = await stateFixture(t), scripts = join(root, 'scripts'), state = join(root, 'state'), trace = join(root, 'trace');
  await mkdir(scripts); await mkdir(state);
  await writeFile(join(scripts, 'unzip'), '#!/bin/sh\nexit 99\n', { mode: 0o700 });
  await copyFile(new URL('../scripts/setup-youtube-managed.sh', import.meta.url), join(scripts, 'setup.sh'));
  await writeFile(join(scripts, 'setup-youtube.sh'), 'printf "base:%s\\n" "$*" >> "$TRACE"\n');
  await writeFile(join(scripts, 'setup-youtube-full.sh'), 'printf "full:%s\\n" "$*" >> "$TRACE"\nexit 1\n');
  const result = spawnSync('/bin/bash', [join(scripts, 'setup.sh')], {
    env: { ...process.env, PATH: scripts + ':' + process.env.PATH, VM_STATE_DIR: state, TRACE: trace }, encoding: 'utf8',
  });
  assert.equal(result.status, 2, result.stderr);
  assert.equal(await readFile(trace, 'utf8'), 'base:--runtimes\nfull:--no-deps\n');
});
