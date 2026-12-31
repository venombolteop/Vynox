import { spawn } from 'node:child_process';
import { randomInt, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { LabError } from './jobs.js';

export type ImageModelOption = { id: string; label: string; description: string };
export type ImageJob = {
  id: string;
  prompt: string;
  model: string;
  modelLabel: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled';
  stage: string;
  percent: number;
  detail: string;
  resolution?: string;
  seconds?: number;
  error?: string;
};

export const imageModels: ReadonlyArray<ImageModelOption & { repo: string; zimage?: boolean; size: number; steps: number }> = [
  { id: 'z-image-turbo', label: 'Z-Image Turbo', description: 'Fast 9-step local model · 768px', repo: 'tongyi-mai/z-image-turbo', zimage: true, size: 768, steps: 9 },
  { id: 'realistic-v6', label: 'Realistic Vision V6', description: 'Photoreal portraits and scenes', repo: 'SG161222/Realistic_Vision_V6.0_B1_noVAE', size: 512, steps: 28 },
  { id: 'dreamshaper-8', label: 'DreamShaper 8', description: 'Painterly and stylized art', repo: 'Lykon/dreamshaper-8', size: 512, steps: 28 },
  { id: 'anything-v5', label: 'Anything V5', description: 'Anime and illustration', repo: 'stablediffusionapi/anything-v5', size: 512, steps: 28 },
];
export type ImageRatioOption = { id: string; label: string; long: number; short: number };
export const imageRatios: ReadonlyArray<ImageRatioOption> = [
  { id: '1:1', label: '1:1 Square', long: 768, short: 768 },
  { id: '16:9', label: '16:9 Wide', long: 1024, short: 576 },
  { id: '9:16', label: '9:16 Story', long: 1024, short: 576 },
  { id: '4:3', label: '4:3 Classic', long: 896, short: 672 },
  { id: '3:4', label: '3:4 Portrait', long: 896, short: 672 },
  { id: '3:2', label: '3:2 Photo', long: 960, short: 640 },
  { id: '2:3', label: '2:3 Portrait', long: 960, short: 640 },
  { id: '4:1', label: '4:1 Banner', long: 1024, short: 256 },
  { id: '21:9', label: '21:9 Cinema', long: 1024, short: 448 },
];
type ChildLike = {
  kill: (signal?: NodeJS.Signals | number) => boolean;
  stdout?: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  on: (event: string, fn: (...args: any[]) => void) => unknown;
};
type SpawnFn = (cmd: string, args: string[], opts: { env: NodeJS.ProcessEnv; cwd: string; stdio: ['ignore', 'pipe', 'pipe'] }) => ChildLike;

const repoRoot = resolve(dirname(import.meta.dirname), '../..');
const defaultPython = join(repoRoot, 'models', 'cpython', 'bin', 'python3.14');
const defaultScript = join(repoRoot, 'scripts', 'image_worker.py');
const defaultModelDir = join(repoRoot, 'models', 'zimage');
const defaultHfHome = join(repoRoot, 'models', 'hf');
const activeStates = new Set(['queued', 'running']);

export class LocalImageWorker {
  readonly python: string;
  readonly script: string;
  readonly modelDir: string;
  readonly workDir: string;
  private readonly env: Record<string, string | undefined>;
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
    this.env = env;
    this.spawnFn = options.spawnFn ?? ((cmd, args, opts) => spawn(cmd, args, opts) as unknown as ChildLike);
  }
  get available() {
    return existsSync(this.python) && existsSync(this.script) && existsSync(join(this.modelDir, 'model_index.json'));
  }
  get modelName() { return 'Z-Image-Turbo'; }
  availableModels(): ImageModelOption[] {
    const hfHub = join((this.env.HF_HOME ?? '').trim() || defaultHfHome, 'hub');
    return imageModels.filter(model => model.zimage
      ? existsSync(join(this.modelDir, 'model_index.json'))
      : existsSync(join(hfHub, 'models--' + model.repo.replace('/', '--'), 'snapshots'))).map(({ id, label, description }) => ({ id, label, description }));
  }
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
    let text = '';
    try { text = readFileSync(this.events, 'utf8'); } catch { return; }
    const end = text.lastIndexOf('\n');
    if (end < this.seen) return;
    const chunk = text.slice(this.seen, end + 1);
    this.seen = end + 1;
    for (const line of chunk.split('\n')) {
      if (!line.trim()) continue;
      let info: Record<string, unknown>;
      try { info = JSON.parse(line); } catch { continue; }
      if (this.job.status === 'queued') this.job.status = 'running';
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
  async start(prompt: string, modelId?: string, ratio?: string) {
    if (!this.available) throw new LabError('Local image model is not installed.');
    if (this.job && activeStates.has(this.job.status)) throw new LabError('An image is already generating. Cancel it first.');
    const selected = imageModels.find(m => m.id === (modelId || imageModels[0]?.id));
    if (!selected) throw new LabError('Unknown image model.');
    const models = this.availableModels().map(m => m.id);
    if (!models.includes(selected.id)) throw new LabError('Selected image model is not installed.');
    const chosenRatio = imageRatios.find(r => r.id === (ratio || '1:1'));
    if (!chosenRatio) throw new LabError('Unknown image ratio.');
    await this.prune();
    await mkdir(this.workDir, { recursive: true });
    const id = randomBytes(12).toString('hex');
    this.output = join(this.workDir, id + '.png');
    this.events = this.output + '.events';
    this.seen = 0;
    this.stderr = '';
    this.job = { id, prompt, model: selected.id, modelLabel: selected.label, status: 'queued', stage: 'loading', percent: 3, detail: 'Loading ' + selected.label };
    const args = [
      this.script, '--prompt', prompt, '--output', this.output, '--events', this.events,
      '--model', selected.repo, '--ratio', chosenRatio.id, '--size', String(selected.size),
      '--steps', String(selected.steps), '--seed', String(randomInt(1, 2_147_483_647)),
    ];
    if (!selected.zimage) args.push('--no-hires');
    const child = this.spawnFn(this.python, args, {
      env: {
        ...process.env,
        ...(selected.zimage ? { ZIMAGE_MODEL_DIR: this.modelDir } : {}),
        IMAGE_THREADS: process.env.IMAGE_THREADS || '16',
        HF_HUB_DISABLE_PROGRESS_BARS: '1',
        HF_HUB_OFFLINE: '1',
        HF_HOME: (this.env.HF_HOME ?? '').trim() || defaultHfHome,
        PYTHONHOME: (this.env.PYTHONHOME ?? '').trim() || join(repoRoot, 'models', 'cpython'),
        PYTHONPATH: (this.env.PYTHONPATH ?? '').trim() || join(repoRoot, 'models', 'image-venv', 'lib', 'python3.14', 'site-packages'),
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
