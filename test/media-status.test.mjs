import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../dist/config/env.js';
import { inspectMediaTools, selectYoutubeBinary, youtubeToolPaths } from '../dist/config/media-status.js';

test('an installed executable is detected on the same path used for local playback', async t => {
  const state = await mkdtemp(join(tmpdir(), 'vm-status-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const paths = youtubeToolPaths(state);
  await mkdir(join(paths.root, 'bin'), { recursive: true });
  await writeFile(paths.current, 'not run by status', { mode: 0o700 });
  await writeFile(paths.deno, 'not run by status', { mode: 0o700 });
  await mkdir(paths.bun); // Directories are not executables.
  await writeFile(paths.quickjs, 'no executable permission', { mode: 0o600 });

  const env = { VM_API_ID: '123', VM_API_HASH: 'a'.repeat(32), VM_STATE_DIR: state };
  assert.equal(config({ ...env, VM_MEDIA_URL: 'https://example.org' }).localYoutube, undefined);
  assert.equal(config(env).localYoutube.bin, paths.current);
  assert.deepEqual(selectYoutubeBinary({ current: paths.quickjs, legacy: paths.deno }), { path: paths.deno, installed: true });
  assert.deepEqual(selectYoutubeBinary({ current: paths.quickjs, legacy: paths.bun }), { path: paths.quickjs, installed: false });
  const result = inspectMediaTools(state, join(state, 'missing-ffmpeg'), true);
  assert.deepEqual(result.runtimes, ['Node', 'Deno']);
  assert.equal(result.ytDlp, true);
  assert.equal(result.ffmpeg, false);
  assert.equal(result.wpc, 'setup incomplete');
  assert.doesNotMatch(JSON.stringify(result), /vm-status-|missing-ffmpeg/);
});
