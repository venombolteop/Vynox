import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readFileSync, readSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const containerHealthPath = '/run/venommusic-next/health.json';
const heartbeatMs = 15_000;
const freshnessNs = 45_000_000_000n;
const maxBytes = 256;

// /proc/[pid]/stat field 22 is the Linux process start tick, which disambiguates
// PID reuse after a container restart. The process name can contain whitespace.
function processIdentity(pid: number) {
  if (!Number.isSafeInteger(pid) || pid < 1) return;
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8');
  const end = stat.lastIndexOf(') ');
  if (end < 0) return;
  const [state, ...fields] = stat.slice(end + 2).trim().split(/\s+/);
  if (state === 'Z' || state === 'X') return;
  const start = fields[18];
  if (start && /^\d+$/.test(start)) return start;
}

/** A heartbeat written by the bot itself, only after initialization. */
export function startHealthHeartbeat(path: string, onError: () => void) {
  let failed = false;
  const write = () => {
    const temporary = path + '.' + randomBytes(8).toString('hex');
    try {
      const start = processIdentity(process.pid);
      if (!start) throw new Error('Process identity unavailable');
      writeFileSync(temporary, JSON.stringify({ pid: process.pid, start, time: process.hrtime.bigint().toString() }),
        { flag: 'wx', mode: 0o600 });
      renameSync(temporary, path);
      failed = false;
    } catch {
      if (!failed) { failed = true; onError(); }
    } finally {
      try { rmSync(temporary, { force: true }); } catch {}
    }
  };
  write();
  const timer = setInterval(write, heartbeatMs).unref();
  return () => {
    clearInterval(timer);
    try { rmSync(path, { force: true }); } catch {}
  };
}

export function startContainerHealth() {
  if (process.env.VM_CONTAINER_HEALTH === '1')
    return startHealthHeartbeat(containerHealthPath, () => console.warn('Container health heartbeat unavailable.'));
  return undefined;
}

export function probeContainerHealth(path = containerHealthPath) {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    let heartbeat: { pid?: unknown; start?: unknown; time?: unknown };
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size < 1 || stat.size > maxBytes) return false;
      const data = Buffer.allocUnsafe(maxBytes + 1);
      const count = readSync(fd, data);
      if (count < 1 || count > maxBytes) return false;
      heartbeat = JSON.parse(data.subarray(0, count).toString('utf8'));
    } finally { closeSync(fd); }
    if (!heartbeat || typeof heartbeat.pid !== 'number' || typeof heartbeat.start !== 'string' ||
        typeof heartbeat.time !== 'string' || !/^\d{1,24}$/.test(heartbeat.time)) return false;
    const age = process.hrtime.bigint() - BigInt(heartbeat.time);
    return age >= 0 && age <= freshnessNs && processIdentity(heartbeat.pid) === heartbeat.start;
  } catch { return false; }
}
