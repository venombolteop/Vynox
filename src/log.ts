import { AsyncLocalStorage } from 'node:async_hooks';
import { relative, resolve } from 'node:path';

const levels = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = typeof levels[number];
type SafeError = { name: string; message: string; code?: string; stack?: string };
const context = new AsyncLocalStorage<number>();
const reported = new WeakMap<object, Set<number | undefined>>();
const level = (value: string | undefined): LogLevel => {
  const input = value?.trim().toLowerCase();
  return levels.find(item => item === input) ?? 'info';
};

export function inLogChat<T>(chatId: number, run: () => T): T { return context.run(chatId, run); }

function escapePattern(value: string) { return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

export function redact(input: string, limit = 500): string {
  // Never inspect config files. Exact configured secrets are redacted before
  // the generic patterns, including secrets without a recognizable format.
  let text = input.slice(0, 16_384).replace(/[\u001b\u009b]\[[0-?]*[ -/]*[@-~]/g, '');
  for (const [key, raw] of Object.entries(process.env)) {
    if (!raw || !/(?:^VM_MEDIA_KEY$|TOKEN|PASSWORD|PASSWD|COOKIE|SESSION|API[_-]?(?:KEY|HASH)|SECRET|PROXY)/i.test(key)) continue;
    const value = raw.trim();
    if (value.length < 4) continue;
    for (const secret of new Set([value, encodeURIComponent(value)])) {
      if (secret.length <= 16_384) text = text.split(secret).join('[redacted]');
    }
  }
  const state = resolve(process.env.VM_STATE_DIR || 'state');
  if (state !== '/') {
    for (const path of new Set([state, encodeURI(state), './' + relative(process.cwd(), state)])) {
      text = text.replace(new RegExp(escapePattern(path) + '[^\\s"\\x27<>\\])}]*', 'g'), '[state-path]');
    }
  }
  return text
    .replace(/\b\d{5,16}:[\w-]{16,}\b/g, '[bot-token]')
    .replace(/\bfile:\/\/[^\s<>"']+?\/([A-Za-z0-9_.-]+:\d+:\d+)(?=[\s)]|$)/g, '$1')
    .replace(/\b(?:https?|socks(?:4a?|5h?)|ftp|file|tg):\/\/[^\s<>"']+/gi, '[url]')
    .replace(/(?:^|[\r\n])(?:#HttpOnly_)?[^\r\n]*\t(?:TRUE|FALSE)\t[^\r\n]*/gi, '[cookie-row]')
    .replace(/\b(?:set-cookie|cookie)\s*:\s*[^\r\n]*/gi, 'cookie: [redacted]')
    .replace(/\b(?:bearer|basic)\s+[^\s,;]+/gi, '[authorization]')
    .replace(/(["']?\b(?:authorization|set-cookie|ice-pwd|ice-ufrag|credential|(?:[\w-]+[-_])?cookie(?:s)?|(?:[\w-]+[-_])?session(?:[ _-]?(?:string|id))?|(?:[\w-]+[-_])?(?:access[-_]?token|bot[-_]?token|token|api[ _-]?(?:key|hash)|password|passwd|secret))\b["']?\s*[:=]\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|(?!\[redacted\])[^\r\n,}\])]+)/gi, '$1[redacted]')
    .replace(/(?:^|[\s"'(])\/(?:[^\s"'():]+\/)*[^\s"',():]+/g, match => (match.startsWith('/') ? '' : match[0]) + '[path]')
    .replace(/\b[A-Za-z0-9+/_=-]{32,}\b/g, '[opaque]')
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, ' ')
    .slice(0, limit);
}

function field(object: object, name: string): unknown {
  try { return (object as Record<string, unknown>)[name]; } catch { return undefined; }
}
const str = (value: unknown): string | undefined => typeof value === 'string' ? value : undefined;
const rpc = (value: unknown) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{1,110}$/.test(value) ? value : undefined;
function rpcCode(error: object) {
  const text = str(field(error, 'text'));
  // mtcute 0.32.9 replaces numeric arguments in .text with %d,
  // but preserves the original server code in the Error message.
  if (text && /^[A-Z][A-Z0-9_]*%d[A-Z0-9_]*$/.test(text)) {
    const raw = /^Telegram API error \d+: ([A-Z][A-Z0-9_]+)$/.exec(str(field(error, 'message')) ?? '')?.[1];
    return rpc(raw) ?? text;
  }
  return rpc(text);
}
const errorCode = (value: unknown) => rpc(value) ?? (typeof value === 'string' && /^-?\d{1,16}$/.test(value) ? value : undefined) ?? (typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : undefined);
export function errorCause(error: unknown): unknown {
  let current = error;
  for (let depth = 0; depth < 6 && current && typeof current === 'object'; depth++) {
    // A Telegram RPC code is already its most useful diagnostic.
    if (rpcCode(current)) break;
    const cause = field(current, 'cause');
    if (cause === undefined || cause === current) break;
    current = cause;
  }
  return current;
}

/** Render only known fields. Never stringify an arbitrary thrown object. */
export function safeError(error: unknown, includeStack = true): SafeError {
  const value = error && typeof error === 'object' ? error : undefined;
  const name = value ? str(field(value, 'name')) : undefined;
  const rpcText = value ? rpcCode(value) : undefined;
  const code = rpcText ?? (value ? errorCode(field(value, 'code')) : undefined);
  const header = value ? str(field(value, 'message')) : str(error);
  const stderr = value ? str(field(value, 'stderr')) : undefined;
  // execFile's default message includes the entire argv. Use stderr instead.
  const message = rpcText ?? (header?.startsWith('Command failed:') || value && typeof field(value, 'cmd') === 'string'
    ? stderr?.trim() || 'Subprocess exited unsuccessfully.' : header) ?? 'Unknown error';
  const stack = includeStack && value ? str(field(value, 'stack'))?.split('\n').filter(line => /^\s+at /.test(line)).slice(0, 8).join('\n') : undefined;
  const preserveRpc = (input: string) => {
    if (!rpcText || input !== rpcText) return redact(input);
    const safe = redact(input);
    // Long symbolic RPC codes contain no payload; keep them for journal searches.
    return safe === '[opaque]' ? input : safe;
  };
  return { name: redact(name || 'Error', 80), message: preserveRpc(message),
    ...(code ? { code: preserveRpc(code) } : {}), ...(stack ? { stack: redact(stack, 1800) } : {}) };
}

export function log(severity: LogLevel, scope: string, msg: string, chatId = context.getStore(), error?: unknown): void {
  if (levels.indexOf(severity) < levels.indexOf(level(process.env.VM_LOG_LEVEL))) return;
  try {
    const line = JSON.stringify({ ts: new Date().toISOString(), level: severity, scope: redact(scope, 80),
      ...(Number.isSafeInteger(chatId) ? { chatId } : {}), msg: redact(msg),
      ...(error !== undefined ? { err: safeError(error) } : {}) });
    (severity === 'warn' || severity === 'error' ? process.stderr : process.stdout).write(line + '\n');
  } catch { /* A log failure must never change bot behavior. */ }
}

/** The pipeline logs a failure at its most specific boundary, not again at every catch. */
export function logFailure(scope: string, msg: string, error: unknown, chatId = context.getStore()): void {
  const root = errorCause(error);
  if (root && typeof root === 'object') {
    let seen = reported.get(root);
    if (seen?.has(chatId)) return;
    if (!seen) reported.set(root, seen = new Set());
    if (seen.size < 16) seen.add(chatId);
  }
  log('error', scope, msg, chatId, root);
}
