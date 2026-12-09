// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalCoreCount } from '../../dist/modules/pampa/diagnostics/sysinfo.js';

const block = (cpu, socket, core, flags = 'fpu') =>
  `processor\t: ${cpu}\nphysical id\t: ${socket}\ncore id\t\t: ${core}\nflags\t\t: ${flags}`;
const topology = (...processors) => processors.join('\n\n');

test('CPU topology counts distinct package/core pairs, not sockets or threads', () => {
  assert.equal(physicalCoreCount(topology(
    block(0, 0, 0), block(1, 0, 0), block(2, 0, 1), block(3, 0, 1),
    block(4, 1, 0), block(5, 1, 0), block(6, 1, 1), block(7, 1, 1),
  ), 8), 4);
  assert.equal(physicalCoreCount(topology(block(0, 0, 0), block(1, 0, 1)), 2), 2);
});

test('missing, partial, duplicate or virtual topology falls back to logical CPUs', () => {
  assert.equal(physicalCoreCount('', 0), null);
  assert.equal(physicalCoreCount('processor: 0\nflags: fpu', 1), null);
  assert.equal(physicalCoreCount(topology(block(0, 0, 0), block(1, 0, 1)), 1), null);
  assert.equal(physicalCoreCount(topology(block(0, 0, 0), block(0, 0, 1)), 2), null);
  assert.equal(physicalCoreCount(topology(block(0, 0, 0), block(1, 0, 1, 'fpu hypervisor avx')), 2), null);
  assert.equal(physicalCoreCount(topology(block(0, 0, 0), 'processor: 1\nphysical id: 0'), 2), null);
});
