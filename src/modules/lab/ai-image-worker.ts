import { spawn } from 'node:child_process';
import { randomInt, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LabError } from './jobs.js';

export type ImageJob = {
  id: string;
  prompt: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  stage: string;
  percent: number;
  detail: string;
  resolution?: string;
  seconds?: number;
  error?: string;
};
type ChildLike = {
  kill: (signal?: NodeJS.Signals | number) => boolean;
  stdout?: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  on: (event: string, fn: (...args: any[]) => void) => unknown;
};
type SpawnFn = (cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; stdio: ['ignore', 'pipe', 'pipe'] }) => ChildLike;

const defaultPython = '/home/ubuntu/Venom-Userbot/.venomx-vcai/image-venv/bin/python';
const defaultScript = '/home/ubuntu/Venom-Userbot/image_worker.py';
const defaultModelDir = '/home/ubuntu/Venom-Userbot/.venomx-vcai/zimage';
const activeStates = new Set(['queued', 'running']);

export class LocalImageWorker {
  readonly python: string;
  readonly script: string;
  readonly modelDir: string;
  readonly workDir: string;
  private readonly spawnFn: SpawnFn;
  private child: ChildLike | null = null;
  private job: ImageJob | null = null;
  private seen = 0;
  private output = '';
  private events = '';
  private stderr = '';
  private cleanupTimer: NodeJS.Timeout | null = null;

  constructor(env: Record<string, string | undefined> = process.env, options: { spawnFn?: SpawnFn; workDir?: string } = {}) {
    this.python = (env.VM_AI_IMAGE_PYTHON ?? '').trim() || defaultPython;
    this.script = (env.VM_AI_IMAGE_SCRIPT ?? '').trim() || defaultScript;
    this.modelDir = (env.VM_AI_IMAGE_MODEL_DIR ?? '').trim() || defaultModelDir;
    this.workDir = options.workDir ?? ((env.VM_AI_IMAGE_WORK_DIR ?? '').trim() || join(tmpdir(), 'vynox-ai-image'));
    this.spawnFn = options.spawnFn ?? ((cmd, args, opts) => spawn(cmd, args, opts) as unknown as ChildLike);
  }
  get available() {
    return existsSync(this.python) && existsSync(this.script) && existsSync(join(this.modelDir, 'model_index.json'));
  }
  get modelName() { return 'Z-Image-Turbo'; }
  private async prune() {
    try {
      const files = await readdir(this.workDir);
      const aged = [];
      for (const name of files) {
        const path = join(this.workDir, name);
        try {
          const info = await stat(path);
          if (Date.now() - info.mtimeMs > 60 * 60_000) aged.push(path);
        } catch { aged.push(path); }
      }
      for (const path of aged) await rm(path, { force: true }).catch(() => {});
    } catch {}
  }
  private readEvents() {
    if (!this.job || !activeStates.has(this.job.status)) return;
    let lines: string[] = [];
    try { lines = readFileSync(this.events, 'utf8').split('\n'); } catch { return; }
    for (const line of lines.slice(this.seen)) {
      this.seen++;
      if (!line.trim()) continue;
      let info: Record<string, unknown>;
      try { info = JSON.parse(line); } catch { continue; }
      if (typeof info.stage === 'string') this.job.stage = info.stage;
      if (typeof info.percent === 'number') this.job.percent = Math.max(0, Math.min(100, Math.round(info.percent)));
      if (typeof info.detail === 'string') this.job.detail = info.detail.slice(0, 240);
      if (typeof info.resolution === 'string') this.job.resolution = info.resolution;
      if (typeof info.seconds === 'number') this.job.seconds = info.seconds;
      if (info.error) {
        this.job.status = 'failed';
        this.job.error = String(info.error).slice(0, 400);
        this.job.detail = 'Generation failed';
      } else if (info.done) {
        this.job.status = 'done';
        this.job.percent = 100;
        this.job.stage = 'done';
        this.job.detail = 'Ready';
      }
    }
  }
  private finish(code: number | null) {
    this.readEvents();
    if (!this.job) return;
    if (this.job.status === 'cancelled') return;
    if (this.job.status === 'done' && existsSync(this.output)) return;
    if (code === 0 && existsSync(this.output)) {
      this.job.status = 'done'; this.job.percent = 100; this.job.stage = 'done'; this.job.detail = 'Ready';
      return;
    }
    this.job.status = 'failed';
    this.job.error = this.job.error || this.stderr.slice(-400) || 'Image worker exited unexpectedly.';
    this.job.detail = 'Generation failed';
  }
  private bind(child: ChildLike) {
    child.stdout?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString()).slice(-2000); });
    child.stderr?.on('data', (chunk: Buffer) => { this.stderr = (this.stderr + chunk.toString()).slice(-2000); });
    child.on('error', (err: Error) => {
      this.stderr = (this.stderr + ' ' + err.message).slice(-2000);
      this.finish(null);
    });
    child.on('close', (code: number | null) => this.finish(code));
  }
  async start(prompt: string) {
    if (!this.available) throw new LabError('Local image model is not installed.');
    if (this.job && activeStates.has(this.job.status)) throw new LabError('An image is already generating. Cancel it first.');
    await this.prune();
    await mkdir(this.workDir, { recursive: true });
    const id = randomBytes(12).toString('hex');
    this.output = join(this.workDir, id + '.png');
    this.events = this.output + '.events';
    this.seen = 0;
    this.stderr = '';
    this.job = { id, prompt, status: 'queued', stage: 'loading', percent: 3, detail: 'Loading local Z-Image Turbo' };
    const child = this.spawnFn(this.python, [
      this.script, '--prompt', prompt, '--output', this.output, '--events', this.events,
      '--model', 'tongyi-mai/z-image-turbo', '--size', '768', '--seed', String(randomInt(1, 2_147_483_647)),
    ], {
      env: {
        ...process.env,
        ZIMAGE_MODEL_DIR: this.modelDir,
        IMAGE_THREADS: process.env.IMAGE_THREADS || '16',
        HF_HUB_DISABLE_PROGRESS_BARS: '1',
        HF_HOME: join(this.modelDir, '..', '.imgcache'),
      },
      cwd: this.workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    this.child = child;
    this.bind(child);
    this.readEvents();
    return { ...this.job };
  }
  status() {
    this.readEvents();
    return this.job ? { ...this.job } : { status: 'idle' };
  }
  preview() {
    this.readEvents();
    if (this.job?.status !== 'done' || !existsSync(this.output)) throw new LabError('Image is not ready.');
    return { type: 'image/png', body: readFileSync(this.output) };
  }
  async cancel() {
    this.readEvents();
    if (this.child && this.job && activeStates.has(this.job.status)) {
      try { this.child.kill('SIGKILL'); } catch {}
      this.job.status = 'cancelled';
      this.job.detail = 'Cancelled';
      clearTimeout(this.cleanupTimer ?? undefined);
      this.cleanupTimer = setTimeout(async () => {
        await rm(this.events, { force: true }).catch(() => {});
        await rm(this.output, { force: true }).catch(() => {});
      }, 2000);
    } else {
      this.job = null;
    }
    return { ...(this.job ?? { status: 'idle' }) };
  }
}
