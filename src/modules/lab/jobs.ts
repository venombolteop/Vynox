import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, stat, rename, copyFile } from 'node:fs/promises';
import { join } from 'node:path';

export class LabError extends Error {}
export type Task = { signal: AbortSignal; directory: string; progress: (text: string) => Promise<void> };
type Pending = { user: number; run: () => Promise<void>; reject: (reason: unknown) => void };
export class LabJobs {
  private running = 0;
  private queue: Pending[] = [];
  private active = new Set<number>();
  private last = new Map<number, number>();
  private stop = new AbortController();
  private ingress = new Map<number, { since: number; count: number }>();
  constructor(readonly directory: string, readonly concurrency = 1, readonly maxPending = 8,
    readonly cooldown = 20_000, private readonly now = Date.now) {
    if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 4 ||
        !Number.isInteger(maxPending) || maxPending < 1 || maxPending > 32) throw new Error('Invalid lab queue limits.');
    mkdirSync(directory, {recursive:true,mode:0o700});
    // A single bot instance owns this private state directory. Purge abandoned jobs after a crash.
    for (const name of readdirSync(directory)) if (/^job-[a-zA-Z0-9]{6}$/.test(name)) rmSync(join(directory,name),{recursive:true,force:true});
  }
  occupied() { return this.active.size > 0; }
  /** Bound metadata requests, selections, guesses and progress messages as well as CPU work. */
  permitCommand(user: number) {
    if (!Number.isSafeInteger(user) || user <= 0 || this.stop.signal.aborted) return false;
    const now = this.now();
    let recent = this.ingress.get(user);
    if (!recent || now - recent.since >= 10_000) {
      for (const [id, entry] of this.ingress) if (now - entry.since >= 10_000) this.ingress.delete(id);
      if (this.ingress.size >= 4096) return false;
      recent = { since: now, count: 0 }; this.ingress.set(user, recent);
    }
    return ++recent.count <= 6;
  }
  async close() {
    this.stop.abort();
    for (const task of this.queue.splice(0)) { this.active.delete(task.user); task.reject(new LabError('Lab is shutting down.')); }
    while (this.running) await new Promise(resolve => setTimeout(resolve, 20));
  }
  private pump() {
    while (!this.stop.signal.aborted && this.running < this.concurrency && this.queue.length) {
      const task = this.queue.shift()!;
      this.running++;
      void task.run().finally(() => { this.active.delete(task.user); this.running--; this.pump(); });
    }
  }
  submit<T>(user: number, timeout: number, report: Task['progress'], work: (task: Task) => Promise<T>): Promise<T> {
    if (this.stop.signal.aborted) return Promise.reject(new LabError('Lab is shutting down.'));
    const now = this.now();
    for (const [key, time] of this.last) if (now - time >= this.cooldown) this.last.delete(key);
    if (this.active.has(user) || this.last.has(user)) return Promise.reject(new LabError('One task at a time; wait a little before retrying.'));
    if (this.queue.length >= this.maxPending || this.last.size >= 4096) return Promise.reject(new LabError('Lab queue is full. Try later.'));
    this.active.add(user);
    this.last.set(user, now);
    return new Promise<T>((resolve, reject) => {
      this.queue.push({ user, reject, run: async () => {
        let directory: string | undefined;
        const signal = AbortSignal.any([this.stop.signal, AbortSignal.timeout(timeout)]);
        try {
          signal.throwIfAborted();
          await mkdir(this.directory, { recursive: true, mode: 0o700 });
          directory = await mkdtemp(join(this.directory, 'job-'));
          const progress = async (text: string) => { signal.throwIfAborted(); await Promise.race([report(text), new Promise<void>(resolve => { const timer=setTimeout(resolve, 8000); timer.unref(); })]); };
          resolve(await work({ signal, directory, progress }));
        } catch (error) { reject(signal.aborted ? new LabError('Lab task timed out or was cancelled.') : error); }
        finally { if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {}); }
      } });
      this.pump();
    });
  }
}
export function runTool(bin: string, args: readonly string[], signal: AbortSignal,
    options: { cwd?: string; env?: NodeJS.ProcessEnv; maxOutput?: number } = {}): Promise<string> {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const limit = options.maxOutput ?? 256 * 1024;
    const child = spawn(bin, args, { shell: false, detached: true, cwd: options.cwd, env: options.env ?? { PATH: '/usr/local/bin:/usr/bin:/bin', LANG: 'C.UTF-8' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', forced: ReturnType<typeof setTimeout> | undefined, failed = false;
    const kill = (name: NodeJS.Signals) => {
      if (child.pid) try { process.kill(-child.pid, name); } catch { /* already ended */ }
    };
    const abort = () => { kill('SIGTERM'); forced = setTimeout(() => kill('SIGKILL'), 1500); forced.unref(); };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    child.stdout?.on('data', (part: Buffer) => {
      if (output.length + part.length <= limit) output += part.toString();
      else if (!failed) { failed = true; abort(); }
    });
    child.stderr?.resume();
    child.once('error', error => { signal.removeEventListener('abort', abort); clearTimeout(forced); reject(error); });
    child.once('close', code => {
      signal.removeEventListener('abort', abort); clearTimeout(forced);
      if (signal.aborted || failed || code !== 0) reject(new Error('Media processing failed or timed out.'));
      else resolve(output);
    });
  });
}
export const localMediaInput = ['-protocol_whitelist', 'file,pipe', '-format_whitelist', 'mp3,ogg,wav,flac,mov,aac,matroska,webm,asf', '-i'] as const;
export const ffmpegBase = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-threads', '2'] as const;

export class RemixCache {
  constructor(private readonly directory: string, private readonly ttl = 24 * 60 * 60_000,
    private readonly maxBytes = 256 * 1024 * 1024) {}
  key(parts: readonly (string | number)[]) { return createHash('sha256').update(JSON.stringify(parts)).digest('hex'); }
  private file(key: string) {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid cache key.');
    return join(this.directory, key + '.mp3');
  }
  async recall(key: string, destination: string) {
    const path = this.file(key);
    try {
      const item = await stat(path);
      if (Date.now() - item.mtimeMs > this.ttl) return false;
      await copyFile(path, destination);
      return true;
    } catch { return false; }
  }
  async store(key: string, source: string) {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    const temporary = join(this.directory, key + '.tmp-' + process.pid + '-' + Math.random().toString(36).slice(2));
    try { await copyFile(source, temporary); await rename(temporary, this.file(key)); }
    finally { await rm(temporary, { force: true }); }
    const files = (await readdir(this.directory)).filter(name => /^[a-f0-9]{64}\.mp3$/.test(name));
    const list = (await Promise.all(files.map(async name => {
      const path = join(this.directory, name);
      const s = await stat(path).catch(() => undefined);
      return s && { path, size: s.size, age: s.mtimeMs };
    }))).filter(item => item !== undefined).sort((a, b) => a.age - b.age);
    let bytes = list.reduce((sum, f) => sum + f.size, 0);
    for (const file of list) if (Date.now() - file.age > this.ttl || bytes > this.maxBytes) {
      await rm(file.path, { force: true }); bytes -= file.size;
    }
  }
}
