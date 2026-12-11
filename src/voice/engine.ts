import { fork } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import { log, safeError } from '../log.js';
import type { NTgCalls, ConnectionInfo, StreamType, StreamDevice } from 'ntgcalls';

export type Engine = Pick<NTgCalls, 'createCall' | 'connect' | 'onConnectionChange' | 'onStreamEnd' | 'setStreamSources' | 'stop' | 'pause' | 'resume'>;
// The numeric enums are stable for the pinned 3.0.7 binding. Importing the
// native module at runtime here would defeat worker isolation.
export const native = { kindNormal: 0, connected: 2, failed: 4, timedOut: 8, closed: 16,
  audio: 0, microphone: 0, capture: 0, file: 1 } as const;
export const operations = ['createCall', 'connect', 'setStreamSources', 'stop', 'pause', 'resume'] as const;
type Method = typeof operations[number];
type Connection = (id: bigint, info: ConnectionInfo) => void;
type End = (id: bigint, type: StreamType, device: StreamDevice) => void;
type Pending = { op: Method; resolve(value: unknown): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> };

const nativeLevels = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'SILENT'] as const;
export function nativeLogLevel(value?: string): typeof nativeLevels[number] {
  const normalized = value?.trim().toUpperCase();
  return nativeLevels.find(level => level === (normalized === 'WARN' ? 'WARNING' : normalized)) ?? 'ERROR';
}

function operationError(op: Method, cause: unknown) {
  const detail = safeError(cause, false);
  return Object.assign(new Error(op + ': ' + detail.message), {
    name: detail.name, ...(detail.code ? { code: detail.code } : {}),
  });
}

export function isolatedEngine(chat: number, worker = new URL('./native-worker.js', import.meta.url), timeoutMs = 10_000): Engine {
  const child = fork(worker, [], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    execArgv: ['--max-old-space-size=96'], env: { PATH: process.env.PATH ?? '/usr/bin:/bin', LC_ALL: 'C', VM_NTGCALLS_LOG: nativeLogLevel(process.env.VM_NTGCALLS_LOG) } });
  const pending = new Map<number, Pending>();
  let seq = 0, closed = false, intentional = false;
  let onConnection: Connection | undefined, onEnd: End | undefined;
  const key = BigInt(chat);
  // Bound unfinished lines. Never log partial lines that could split a sensitive value.
  const decoder = new StringDecoder('utf8');
  let stderr = '', dropping = false;
  const writeStderr = (part: string, end = false) => {
    const lines = part.split('\n');
    if (end) lines.push('');
    for (const [index, line] of lines.entries()) {
      if (stderr.length + line.length > 8192) { stderr = ''; dropping = true; }
      if (!dropping) stderr += line;
      if (index === lines.length - 1) continue;
      const message = stderr.trim();
      if (!dropping && message) {
        const prefix = /^(?:\[[^\]]{1,60}\]\s*)?\[?(DEBUG|INFO|WARN(?:ING)?|ERROR|FATAL)\b/i.exec(message)?.[1]?.toLowerCase();
        log(prefix === 'debug' || prefix === 'info' ? prefix : prefix === 'error' || prefix === 'fatal' ? 'error' : 'warn',
          'ntgcalls', message, chat);
      }
      stderr = ''; dropping = false;
    }
  };
  child.stderr?.on('data', (chunk: Buffer) => writeStderr(decoder.write(chunk)));
  child.stderr?.once('end', () => writeStderr(decoder.end(), true));
  child.stderr?.on('error', error => log('warn', 'ntgcalls', 'Worker stderr read failed', chat, error));
  const fail = (reason = 'Native Voice Chat worker unavailable.') => {
    if (closed) return;
    closed = true;
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(operationError(item.op, new Error(reason)));
    }
    pending.clear();
    if (!intentional) onConnection?.(key, { kind: native.kindNormal, state: native.failed });
  };
  const kill = () => { if (!child.killed) child.kill('SIGKILL'); };
  child.once('error', error => { log('error', 'ntgcalls', 'Worker process error', chat, error); fail(); kill(); });
  child.once('exit', (code, signal) => {
    log(intentional ? 'debug' : 'error', 'ntgcalls', 'Worker exited: code=' + code + ', signal=' + signal, chat);
    fail();
  });
  child.once('disconnect', () => {
    if (!intentional && !closed) log('error', 'ntgcalls', 'Worker IPC disconnected unexpectedly', chat);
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
    else item.reject(operationError(item.op, 'error' in input && input.error && typeof input.error === 'object'
      ? input.error : new Error('Native Voice Chat operation failed.')));
  });
  function call<T>(op: Method, dest: bigint, ...args: unknown[]): Promise<T> {
    if (dest !== key || closed || pending.size >= 4) return Promise.reject(operationError(op, new Error('Native Voice Chat worker unavailable.')));
    const id = ++seq;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => { fail('Native Voice Chat worker unavailable: ' + op + ' timed out.'); kill(); }, timeoutMs);
      pending.set(id, { op, timer, resolve: value => resolve(value as T), reject });
      child.send({ id, chat, op, args }, error => {
        if (error) { log('error', 'ntgcalls', 'Worker IPC send failed: ' + op, chat, error); fail(); kill(); }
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
      if (!closed) intentional = true;
      try { if (!closed) await call<void>('stop', id); }
      finally { fail(); kill(); }
    },
    onConnectionChange: fn => { onConnection = fn; },
    onStreamEnd: fn => { onEnd = fn; },
  };
}
