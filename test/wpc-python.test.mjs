import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

test('WPC chooses a compatible versioned Python when python3 is still 3.10', { skip: process.platform !== 'linux' }, async t => {
  const bin = await mkdtemp(join(tmpdir(), 'vn-wpc-python-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const compatible = join(bin, 'python3.12');
  await writeFile(compatible, '#!/bin/sh\ncase "$*" in *ensurepip*) exit 0;; *) exit 9;; esac\n', { mode: 0o700 });
  await writeFile(join(bin, 'python3'), '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  const script = fileURLToPath(new URL('../scripts/select-wpc-python.sh', import.meta.url));
  const output = spawnSync('/bin/bash', [script], { env: { PATH: bin + ':/usr/bin:/bin' }, encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stdout.trim(), compatible);
});
