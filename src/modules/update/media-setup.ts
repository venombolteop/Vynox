import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdtemp, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type AutoMediaStage = 'preparing' | 'verified' | 'partial' | 'unavailable';
const scripts = new URL('../../../scripts/', import.meta.url);
const installerNames = ['setup-youtube-managed.sh', 'setup-youtube.sh', 'setup-youtube-full.sh', 'setup-youtube-wpc.sh', 'select-wpc-python.sh'];
const maxDuration = 12 * 60_000;
const retryAfter = 6 * 60 * 60_000;

async function installerFingerprint() {
  const hash = createHash('sha256');
  for (const name of installerNames) {
    const url = new URL(name, scripts);
    const file = await stat(url);
    if (!file.isFile() || file.size > 128 * 1024) throw new Error('Invalid media installer.');
    hash.update(name + '\0').update(await readFile(url));
  }
  return hash.digest('hex');
}
async function previous(path: string) {
  let fd;
  try {
    fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await fd.stat();
    if (!info.isFile() || info.size > 180) return;
    const buffer = Buffer.alloc(181);
    const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
    return /^([a-f0-9]{64}) (verified|partial|unavailable) ([0-9]{13})\n$/.exec(buffer.subarray(0, bytesRead).toString('utf8')) ?? undefined;
  } catch { return; }
  finally { await fd?.close().catch(() => {}); }
}

export async function provisionManagedMedia(stateDir: string, shutdown: AbortSignal,
  state: (value: AutoMediaStage) => void, toolsPresent: () => boolean,
  dependencies: { clock?: () => number; fingerprint?: () => Promise<string>; run?: (stateDir: string, signal: AbortSignal) => Promise<number | null> } = {}) {
  if (shutdown.aborted) return;
  const now = dependencies.clock ?? Date.now;
  const marker = join(stateDir, '.youtube-managed-setup');
  const fingerprint = await (dependencies.fingerprint ?? installerFingerprint)();
  if (!/^[a-f0-9]{64}$/.test(fingerprint) || shutdown.aborted) return;
  const last = await previous(marker);
  if (last?.[1] === fingerprint) {
    const age = now() - Number(last[3]);
    if (last[2] === 'verified' && toolsPresent()) { state('verified'); return; }
    if ((last[2] === 'partial' || last[2] === 'unavailable') && age >= 0 && age < retryAfter) {
      state(last[2]); return;
    }
  }
  state('preparing');
  const signal = AbortSignal.any([shutdown, AbortSignal.timeout(maxDuration)]);
  const result = await (dependencies.run ?? runInstaller)(stateDir, signal).catch(() => null);
  if (shutdown.aborted) return;
  if (result === 75) { state('unavailable'); return; } // Another setup owns the lock; do not overwrite its state.
  const outcome = result === 0 ? (toolsPresent() ? 'verified' : 'partial') : result === 2 ? 'partial' : 'unavailable';
  state(outcome);
  const tmp = marker + '.' + randomBytes(8).toString('hex');
  try {
    await writeFile(tmp, fingerprint + ' ' + outcome + ' ' + now() + '\n', { flag: 'wx', mode: 0o600 });
    await rename(tmp, marker);
  } finally { await rm(tmp, { force: true }).catch(() => {}); }
}

async function runInstaller(stateDir: string, signal: AbortSignal) {
  const home = await mkdtemp(join(tmpdir(), 'vn-youtube-setup-'));
  try {
    signal.throwIfAborted();
    return await new Promise<number | null>(resolve => {
      // Private HOME and cwd; do not pass Telegram tokens, API keys, .env, or shell profiles.
      const child = spawn('/bin/bash', [fileURLToPath(new URL(installerNames[0]!, scripts))], {
        detached: true, cwd: home, stdio: 'ignore',
        env: { VM_STATE_DIR: stateDir, HOME: home, PATH: dirname(process.execPath) + ':/usr/bin:/bin',
          LANG: 'C.UTF-8', TMPDIR: home, XDG_CACHE_HOME: home, XDG_CONFIG_HOME: home },
      });
      const stop = () => {
        if (child.pid) try { process.kill(-child.pid, 'SIGKILL'); } catch {}
      };
      signal.addEventListener('abort', stop, { once: true });
      if (signal.aborted) stop();
      child.once('error', () => {});
      child.once('close', code => { signal.removeEventListener('abort', stop); resolve(code); });
    });
  } finally { await rm(home, { recursive: true, force: true }).catch(() => {}); }
}
