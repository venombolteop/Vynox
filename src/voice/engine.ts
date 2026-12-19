import { fork } from 'node:child_process';
import type { NTgCalls, ConnectionInfo, StreamType, StreamDevice } from 'ntgcalls';
import { createLogger } from '../logger.js';

const log = createLogger('voice-engine');

export type Engine = Pick<NTgCalls, 'createCall' | 'connect' | 'onConnectionChange' | 'onStreamEnd' | 'setStreamSources' | 'stop' | 'pause' | 'resume'>;
// The numeric enums are stable for the pinned 3.0.7 binding. Importing the
// native module at runtime here would defeat worker isolation.
export const native = { kindNormal: 0, connected: 2, failed: 4, timedOut: 8, closed: 16,
  audio: 0, microphone: 0, capture: 0, file: 1 } as const;
export const operations = ['createCall', 'connect', 'setStreamSources', 'stop', 'pause', 'resume'] as const;
type Method = typeof operations[number];
type Connection = (id: bigint, info: ConnectionInfo) => void;
type End = (id: bigint, type: StreamType, device: StreamDevice) => void;
type Pending = { resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

export function isolatedEngine(chat: number, worker = new URL('./native-worker.js', import.meta.url), timeoutMs = 10_000): Engine {
  const child = fork(worker, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    execArgv: ['--max-old-space-size=96'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C' } });
  const pending = new Map<number, Pending>();
  let seq = 0, closed = false, intentional = false;
  let onConnection: Connection | undefined, onEnd: End | undefined;
  const key = BigInt(chat);
  const fail = () => {
    if (closed) return;
    closed = true;
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(new Error('Native Voice Chat worker unavailable.'));
    }
    pending.clear();
    if (!intentional) onConnection?.(key, { kind: native.kindNormal, state: native.failed });
  };
  const kill = () => { if (!child.killed) child.kill('SIGKILL'); };
  child.once('error', error => {
    if (!intentional) log.error('Native voice worker errored', error);
    fail(); kill();
  });
  child.once('exit', (code, signal) => {
    if (!intentional && !closed) log.warn('Native voice worker exited unexpectedly', undefined, { code, signal });
    fail();
  });
  child.once('disconnect', () => {
    if (!intentional && !closed) log.warn('Native voice worker disconnected unexpectedly');
    fail(); kill();
  });
  child.on('message', (input: unknown) => {
    if (!input || typeof input !== 'object' || !('kind' in input)) return;
    if (input.kind === 'connection' && 'state' in input && input.state && typeof input.state === 'object' &&
        'kind' in input.state && 'state' in input.state && Number.isInteger(input.state.kind) && Number.isInteger(input.state.state)) {
      onConnection?.(key, input.state as ConnectionInfo);
      return;
    }
    if (input.kind === 'end' && 'type' in input && 'device' in input && Number.isInteger(input.type) && Number.isInteger(input.device)) {
      onEnd?.(key, input.type as StreamType, input.device as StreamDevice);
      return;
    }
    if (input.kind !== 'answer' || !('id' in input) || typeof input.id !== 'number') return;
    const item = pending.get(input.id);
    if (!item) return;
    pending.delete(input.id);
    clearTimeout(item.timer);
    if ('ok' in input && input.ok === true) item.resolve('value' in input ? input.value : undefined);
    else {
      log.warn('Native voice operation failed', undefined, { operation: 'worker', detail: 'error' in input && typeof input.error === 'string' ? input.error : 'unknown' });
      item.reject(new Error('Native Voice Chat operation failed.'));
    }
  });
  function call<T>(op: Method, dest: bigint, ...args: unknown[]): Promise<T> {
    if (dest !== key || closed || pending.size >= 4) return Promise.reject(new Error('Native Voice Chat worker unavailable.'));
    const id = ++seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        log.error('Native voice worker operation timed out', undefined, { operation: op });
        fail(); kill();
      }, timeoutMs);
      pending.set(id, { timer, resolve: value => resolve(value as T), reject });
      child.send({ id, chat, op, args }, error => {
        if (error) {
          log.error('Native voice worker message failed', error, { operation: op });
          fail(); kill();
        }
      });
    });
  }
  return {
    createCall: id => call<string>('createCall', id),
    connect: (id, ...args) => call<void>('connect', id, ...args),
    setStreamSources: (id, ...args) => call<void>('setStreamSources', id, ...args),
    pause: id => call<boolean>('pause', id),
    resume: id => call<boolean>('resume', id),
    async stop(id) {
      intentional = true;
      try { if (!closed) await call<void>('stop', id); }
      finally { fail(); kill(); }
    },
    onConnectionChange: fn => { onConnection = fn; },
    onStreamEnd: fn => { onEnd = fn; },
  };
}
