import { randomUUID } from 'node:crypto';

export type Track = { source: 'sample' | 'api'; id: string; title: string; artist?: string; seconds?: number };
type Request = Track & { requestedBy: number; label: string };
export type PlayView = { current?: Request; pending: Request[]; paused: boolean; run?: string; elapsed: number; failed?: boolean };
export interface VoicePort {
  start(chat: number, track: Track, finish: (failed: boolean) => void): Promise<number | void>;
  pause(chat: number): Promise<boolean>;
  resume(chat: number): Promise<boolean>;
  stop(chat: number): Promise<void>;
}
type Session = { current?: Request; pending: Request[]; paused: boolean; run?: string; since: number; elapsed: number; failed?: boolean };
export type Operation = 'pause' | 'resume' | 'skip' | 'stop';
export class Rooms {
  private rooms = new Map<number, Session>();
  private work = new Map<number, Promise<unknown>>();
  constructor(private readonly voice: VoicePort, private readonly changed: (id: number, view: PlayView) => void = () => {},
    private readonly now = () => performance.now()) {}
  private room(id: number) {
    let r = this.rooms.get(id);
    if (!r) { r = { pending: [], paused: false, since: 0, elapsed: 0 }; this.rooms.set(id, r); }
    return r;
  }
  private serial<T>(id: number, run: () => Promise<T>): Promise<T> {
    const task = (this.work.get(id) ?? Promise.resolve()).catch(() => {}).then(run);
    this.work.set(id, task);
    return task.finally(() => { if (this.work.get(id) === task) this.work.delete(id); });
  }
  view(id: number): PlayView {
    const r = this.rooms.get(id);
    if (!r) return { pending: [], paused: false, elapsed: 0 };
    const elapsed = r.current ? r.elapsed + (!r.paused ? Math.max(0, this.now() - r.since) : 0) : 0;
    return { current: r.current && { ...r.current }, pending: r.pending.map(t => ({ ...t })), paused: r.paused,
      elapsed: Math.floor(elapsed / 1000), run: r.run, failed: r.failed };
  }
  enqueue(id: number, track: Request) { return this.enqueueMany(id, [track]); }
  enqueueMany(id: number, tracks: readonly Request[]) {
    return this.serial(id, async () => {
      const r = this.room(id);
      if (!tracks.length || r.pending.length + tracks.length > 30) throw new Error('This would exceed the 30-track queue.');
      r.pending.push(...tracks);
      if (!r.current) await this.next(id, r, true);
      return this.view(id);
    });
  }
  control(id: number, op: Operation, expectedRun?: string) {
    return this.serial(id, async () => {
      const r = this.rooms.get(id);
      if (!r || (expectedRun && r.run !== expectedRun) || (!r.current && op !== 'stop' && op !== 'skip')) return false;
      if (op === 'stop') {
        r.run = undefined; this.rooms.delete(id);
        await this.voice.stop(id);
      } else if (op === 'skip') {
        if (!r.current && !r.pending.length) return false;
        await this.next(id, r, false);
      } else if (op === 'pause' && !r.paused) {
        if (!await this.voice.pause(id)) return false;
        r.elapsed += Math.max(0, this.now() - r.since);
        r.paused = true;
      } else if (op === 'resume' && r.paused) {
        if (!await this.voice.resume(id)) return false;
        r.since = this.now();
        r.paused = false;
      } else return false;
      this.emit(id);
      return true;
    });
  }
  private emit(id: number) { this.changed(id, this.view(id)); }
  private async next(id: number, r: Session, initial: boolean) {
    if (r.current) { r.run = undefined; r.current = undefined; await this.voice.stop(id); }
    r.paused = false; r.elapsed = 0;
    const track = r.pending.shift();
    if (!track) return;
    const key = randomUUID().replaceAll('-', '').slice(0, 16);
    r.run = key;
    try {
      const seconds = await this.voice.start(id, track, failed => {
        void this.serial(id, async () => {
          if (this.rooms.get(id) !== r || r.run !== key) return;
          if (failed) {
            r.failed = true;
            r.current = undefined; r.run = undefined;
            await this.voice.stop(id);
          } else await this.next(id, r, false);
          this.emit(id);
        }).catch(() => {});
      });
      r.current = typeof seconds === 'number' && seconds > 0 ? { ...track, seconds: Math.ceil(seconds) } : track; r.since = this.now(); r.failed = false;
    } catch (error) {
      r.run = undefined; r.failed = true;
      await this.voice.stop(id);
      if (initial) throw error;
    }
  }
  async close() {
    await Promise.allSettled([...this.rooms].map(([id, r]) => this.serial(id, async () => {
      r.run = undefined; this.rooms.delete(id); await this.voice.stop(id);
    })));
  }
}
