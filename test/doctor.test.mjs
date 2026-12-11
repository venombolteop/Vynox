import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inspectSetup } from '../dist/tools/doctor.js';

const base = { VM_API_ID: '1', VM_API_HASH: 'b'.repeat(32), VM_BOT_TOKEN: '123456789:' + 'c'.repeat(35) };
test('setup preflight separates local readiness and unavailable live checks without touching state or exposing secrets', async t => {
  const state = await mkdtemp(join(tmpdir(), 'next-doctor-'));
  t.after(() => rm(state, { recursive: true, force: true }));
  const values = { ...base, VM_STATE_DIR: state, VM_MEDIA_URL: 'https://private-media.example',
    VM_MEDIA_KEY: 'secret-media-key', VM_FFMPEG: '/usr/bin/ffmpeg' };
  const snapshot = await inspectSetup(values);
  const rows = Object.fromEntries(snapshot.map(row => [row.check, row.status]));
  assert.equal(rows['Group Tools storage engine'], 'OK');
  assert.equal(rows['State directory'], 'OK');
  assert.equal(rows['FFmpeg'], 'OK');
  assert.equal(rows['Assistant session file'], 'WARN');
  assert.equal(rows['Live checks'], 'NOT TESTED');
  assert.equal(rows['YouTube route'], 'OK');
  assert.equal(rows['Voice engine'], 'OK');
  const text = JSON.stringify(snapshot);
  for (const key of ['VM_BOT_TOKEN', 'VM_API_HASH', 'VM_MEDIA_URL', 'VM_MEDIA_KEY', 'VM_STATE_DIR'])
    assert.ok(!text.includes(values[key]), key);
  assert.deepEqual(await readdir(state), []);
  const bad = await inspectSetup({ ...values, VM_MEDIA_URL: 'http://private-media.example/a' });
  assert.equal(bad.find(row => row.check === 'YouTube route').status, 'FAIL');
});
