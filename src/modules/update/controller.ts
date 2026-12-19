import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { open, rename, rm, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import type { EmojiPalette } from '../../ui/emoji.js';
import { isGroupChat } from '../../config/scope.js';
import { info } from '../../ui/cards.js';
import { createLogger } from '../../logger.js';

const log = createLogger('updater');

const defaultRoot = '/var/lib/venommusic-next-update';
const sha = /^[0-9a-f]{40}$/;
const phase = {
  building: 'Checking main and building the next release.',
  restarting: 'Waiting for the new release to finish Telegram startup.',
  ready: 'The updated release reached Telegram readiness.',
  unchanged: 'Already on the latest release; no restart.',
  failed: 'The update failed before switching releases.',
  'rolled-back': 'The update failed. The previous release started again.',
  'recovery-needed': 'The update failed and automatic recovery could not verify readiness.',
} as const;
type Phase = keyof typeof phase;
type Scope = { mode: 'dm' | 'group'; userId: number };
type Result = keyof typeof results;
const results = {
  disabled: 'Updates are off on this host. Enable the systemd updater first.',
  queued: 'Queued for this Next server. Use /updatestatus to follow progress.',
  busy: 'An update is already queued or running.',
  occupied: 'Music, a queue, or a group operation is active. Let it finish before updating.',
  invalid: 'Send /update without arguments. Only the configured main branch is accepted.',
  unavailable: 'The host updater could not accept the request. Check its systemd setup.',
} as const;

export function ownerScope(message: { chat: { type: string; id: number; chatType?: string }; sender: {
  type: string; id: number; isBot?: boolean; isDeleted?: boolean }; isOutgoing?: boolean }): Scope | undefined {
  const { chat, sender } = message;
  if (message.isOutgoing || sender.type !== 'user' || sender.isBot || sender.isDeleted ||
    !Number.isSafeInteger(sender.id) || sender.id <= 0) return;
  if (chat.type === 'user' && chat.id === sender.id) return { mode: 'dm', userId: sender.id };
  if (isGroupChat(chat))
    return { mode: 'group', userId: sender.id };
}
async function safeRead(path: string, limit: number) {
  let file;
  try {
    file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const s = await file.stat();
    if (!s.isFile() || s.size > limit) return;
    const bytes = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    if (bytesRead <= limit) return bytes.subarray(0, bytesRead).toString('utf8');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') log.warn('Could not read updater state', error);
    return;
  }
  finally { await file?.close().catch(error => log.debug('Updater state file close failed', error)); }
}
export async function deployedRevision(releaseDir = process.cwd()) {
  const value = (await safeRead(join(releaseDir, '.vm-revision'), 64))?.trim() ?? '';
  return sha.test(value) ? value : undefined;
}
export async function markReady(state: string, revision: string, pid = process.pid) {
  if (!sha.test(revision) || !Number.isSafeInteger(pid) || pid < 1) throw new Error('Invalid release identity.');
  const path = join(state, '.vm-ready.' + randomBytes(8).toString('hex'));
  try {
    await writeFile(path, revision + ' ' + pid + '\n', { flag: 'wx', mode: 0o600 });
    await rename(path, join(state, '.vm-ready'));
  } finally { await rm(path, { force: true }).catch(error => log.debug('Temporary readiness marker cleanup failed', error)); }
}
export function parseUpdateStatus(data: string | undefined, clock = Date.now()) {
  const m = /^v1\n([a-z-]+)\n([1-9][0-9]{8,11})\n(-|[a-f0-9]{40})\n$/.exec(data ?? '');
  if (!m || !Object.hasOwn(phase, m[1]!)) return;
  const age = clock - Number(m[2]) * 1000;
  if (age < -60_000 || age > 30 * 86_400_000) return;
  return { phase: m[1] as Phase, revision: m[3] === '-' ? undefined : m[3], age };
}
export function parseCandidate(data: string | undefined, clock = Date.now()) {
  const match = /^v1\n([1-9][0-9]{8,11})\n([0-9a-f]{40})\n$/.exec(data ?? '');
  if (!match) return;
  const age = clock - Number(match[1]) * 1000;
  return age < -60_000 || age > 12 * 60_000 ? undefined : match[2];
}
export class Updater {
  private requesting = false;
  constructor(private readonly owner: number | undefined, private readonly enabled: boolean,
    private readonly root = defaultRoot, private readonly clock = Date.now) {}
  isOwner(scope: Scope | undefined): scope is Scope {
    return !!this.owner && !!scope && this.owner === scope.userId;
  }
  private get marker() { return join(this.root, 'queue', 'request'); }
  async waiting() {
    if (!this.enabled) return false;
    return await lstat(this.marker).then(() => true, () => false);
  }
  async attached() {
    return this.enabled && await safeRead(join(this.root, 'backend'), 24) === 'systemd\n';
  }
  async request(scope: Scope | undefined, args: string, occupied: () => boolean): Promise<Result | undefined> {
    if (!this.isOwner(scope)) return;
    if (args.trim()) return 'invalid';
    if (this.requesting) return 'busy';
    if (occupied()) return 'occupied';
    this.requesting = true;
    try {
      if (!await this.attached()) return 'disabled';
      if (occupied()) return 'occupied';
      const lock = await open(this.marker, 'wx', 0o600);
      await lock.close();
      return 'queued';
    } catch (error) {
      if ((error as { code?: string }).code === 'EEXIST') return 'busy';
      log.warn('Host updater request was not accepted', error);
      return 'unavailable';
    } finally { this.requesting = false; }
  }
  async autoRequest(revision: string | undefined, occupied: () => boolean): Promise<Result | undefined> {
    if (!this.owner || !revision || !sha.test(revision) || occupied() || !await this.attached() || await this.waiting()) return;
    const candidate = parseCandidate(await safeRead(join(this.root, 'available'), 96), this.clock());
    if (!candidate || revision === candidate) return;
    const last = parseUpdateStatus(await safeRead(join(this.root, 'status'), 128), this.clock());
    if (last?.revision === candidate && ['failed', 'rolled-back', 'recovery-needed'].includes(last.phase)) return;
    return this.request({ mode: 'dm', userId: this.owner }, '', occupied);
  }
  async status(scope: Scope | undefined, revision?: string, args = '') {
    if (!this.isOwner(scope)) return;
    if (args.trim()) return 'Send /updatestatus without arguments.';
    if (!await this.attached()) return results.disabled;
    const waiting = await this.waiting();
    const report = parseUpdateStatus(await safeRead(join(this.root, 'status'), 128), this.clock());
    if (!report) return waiting ? 'Queued; waiting for the host updater.' : 'No update report has been recorded.';
    const running = report.phase === 'building' || report.phase === 'restarting';
    const state = waiting && !running ? 'Queued; waiting for the host updater.' :
      running && (!waiting || report.age > 1_350_000) ? 'The latest update status is stale. Check the systemd updater.' : phase[report.phase];
    const commit = scope.mode === 'dm' && revision && sha.test(revision) ? ' Running build: ' + revision.slice(0, 12) + '.' : '';
    return state + commit;
  }
}
export const updateCard = (state: Result, emoji?: EmojiPalette) => info('VenomMusic Next update', results[state], emoji);
