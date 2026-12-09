// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import os from 'node:os';
import { readFile, statfs } from 'node:fs/promises';
import { resolve } from 'node:path';

export type SystemInfo = Readonly<{
  platform: string; kernel: string; arch: string;
  ramUsedGiB: number; ramTotalGiB: number;
  /** null when the host does not expose a reliable physical-core count. */
  coresPhysical: number | null;
  coresLogical: number;
  /** null when the clock speed cannot be detected (common on VMs). */
  cpuGhz: number | null;
  diskUsedGiB: number; diskTotalGiB: number;
  nodeVersion: string; mtCuteVersion: string;
}>;

const GiB = 2 ** 30;
const gib = (bytes: number) => Math.round((bytes / GiB) * 10) / 10;

export async function prettyOs(): Promise<string> {
  try {
    const release = await readFile('/etc/os-release', 'utf8');
    const pretty = /^PRETTY_NAME="(.+)"$/m.exec(release)?.[1];
    if (pretty) return pretty;
  } catch { /* not linux with os-release */ }
  return `${os.type()} ${os.release()}`;
}

/** Count cores by package/core pair; decline incomplete or virtual topology. */
export function physicalCoreCount(cpuInfo: string, logical: number): number | null {
  const processors = cpuInfo.trim().split(/\r?\n\s*\r?\n/)
    .filter(block => /^processor\s*:/m.test(block));
  if (!Number.isSafeInteger(logical) || logical < 1 || processors.length !== logical) return null;
  const cpus = new Set<string>();
  const cores = new Set<string>();
  const idField = (block: string, key: string) => {
    const values = [...block.matchAll(new RegExp(`^${key}[^\\S\\r\\n]*:[^\\S\\r\\n]*(\\d+)[^\\S\\r\\n]*$`, 'gm'))];
    if (values.length !== 1) return undefined;
    const value = Number(values[0]?.[1]);
    return Number.isSafeInteger(value) ? value : undefined;
  };
  for (const block of processors) {
    if (/^(?:flags|Features)[^\S\r\n]*:[^\r\n]*\bhypervisor\b/im.test(block)) return null;
    const cpu = idField(block, 'processor');
    const physical = idField(block, 'physical id');
    const core = idField(block, 'core id');
    if (cpu === undefined || physical === undefined || core === undefined || cpus.has(String(cpu))) return null;
    cpus.add(String(cpu));
    cores.add(`${physical}:${core}`);
  }
  return cores.size || null;
}

/**
 * os.cpus() reports speed 0 and identical models on many VMs, so the clock
 * and topology come from /proc/cpuinfo when it is available.
 */
async function cpuDetails(logical: number): Promise<{ coresPhysical: number | null; cpuGhz: number | null }> {
  let text = '';
  try { text = await readFile('/proc/cpuinfo', 'utf8'); } catch { return { coresPhysical: null, cpuGhz: null }; }
  const coresPhysical = physicalCoreCount(text, logical);

  // Clock: prefer the per-core "cpu MHz" values, else the "@ X.XXGHz" suffix.
  const mhzValues = [...text.matchAll(/^cpu MHz\s*:\s*(\d+(?:\.\d+)?)$/gm)].map(m => Number(m[1]));
  let mhz = mhzValues.length ? Math.max(...mhzValues) : 0;
  if (!mhz) {
    const at = /@\s*([\d.]+)\s*GHz/i.exec(text)?.[1];
    if (at) mhz = Number(at) * 1000;
  }
  const cpuGhz = mhz > 0 ? Math.round((mhz / 1000) * 100) / 100 : null;
  return { coresPhysical, cpuGhz };
}

export async function collectSystemInfo(stateDir = '.'): Promise<SystemInfo> {
  const cpus = os.cpus();
  const logical = os.availableParallelism() || cpus.length || 1;
  const { coresPhysical, cpuGhz } = await cpuDetails(logical);
  let diskTotal = 0;
  let diskUsed = 0;
  try {
    const stats = await statfs(resolve(stateDir));
    diskTotal = stats.blocks * stats.bsize;
    diskUsed = (stats.blocks - stats.bfree) * stats.bsize;
  } catch { /* leave zeros */ }
  let mtCuteVersion = 'unknown';
  try {
    const pkg = JSON.parse(await readFile(resolve('node_modules/@mtcute/node/package.json'), 'utf8')) as { version?: string };
    if (pkg.version) mtCuteVersion = pkg.version;
  } catch { /* keep unknown */ }
  return {
    platform: await prettyOs(),
    kernel: `${os.type()} ${os.release()}`,
    arch: ARCH_NAMES[os.arch()] ?? os.arch(),
    ramUsedGiB: gib(os.totalmem() - os.freemem()),
    ramTotalGiB: gib(os.totalmem()),
    coresPhysical,
    coresLogical: logical,
    cpuGhz,
    diskUsedGiB: gib(diskUsed),
    diskTotalGiB: gib(diskTotal),
    nodeVersion: process.version,
    mtCuteVersion,
  };
}

const ARCH_NAMES: Record<string, string> = { x64: 'x86_64', arm64: 'aarch64', arm: 'armv7l' };
