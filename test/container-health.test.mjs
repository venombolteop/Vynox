import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { probeContainerHealth, startHealthHeartbeat } from '../dist/tools/container-health.js';

test('container health appears only after the bot writes a readiness heartbeat and clears on shutdown', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vn-container-health-'));
  const path = join(root, 'health.json');
  t.after(() => rm(root, { recursive: true, force: true }));
  assert.equal(probeContainerHealth(path), false);
  const errors = [];
  const stop = startHealthHeartbeat(path, () => errors.push('unexpected heartbeat error'));
  t.after(stop);
  assert.equal(probeContainerHealth(path), true);
  const probe = spawnSync(process.execPath, ['--input-type=module', '--eval',
    'const { probeContainerHealth } = await import(process.argv[1]); process.exitCode = probeContainerHealth(process.argv[2]) ? 0 : 1;',
    import.meta.resolve('../dist/tools/container-health.js'), path]);
  assert.equal(probe.status, 0, probe.stderr.toString());
  assert.deepEqual(errors, []);
  stop();
  assert.equal(probeContainerHealth(path), false);
});

test('container health rejects stale heartbeats, reused PIDs, symlinks and oversized state', async t => {
  const root = await mkdtemp(join(tmpdir(), 'vn-container-health-'));
  const path = join(root, 'health.json');
  t.after(() => rm(root, { recursive: true, force: true }));
  const stop = startHealthHeartbeat(path, () => assert.fail('heartbeat error'));
  t.after(stop);
  const valid = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(probeContainerHealth(path), true);
  const alias = join(root, 'link.json');
  await symlink(path, alias);
  assert.equal(probeContainerHealth(alias), false);
  for (const invalid of [
    JSON.stringify({ ...valid, start: (BigInt(valid.start) + 1n).toString() }),
    JSON.stringify({ ...valid, time: (BigInt(valid.time) - 60_000_000_000n).toString() }),
    JSON.stringify({ ...valid, time: (BigInt(valid.time) + 60_000_000_000n).toString() }),
    ' '.repeat(257) + JSON.stringify(valid),
  ]) {
    await writeFile(path, invalid);
    assert.equal(probeContainerHealth(path), false);
  }
});
