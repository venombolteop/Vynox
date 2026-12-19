// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogSetting = LogLevel | 'silent';
export type LogValue = string | number | bigint | boolean | null | undefined;
export type LogFields = Readonly<Record<string, LogValue>>;
export type LogSink = (level: LogLevel, line: string) => void;

const priorities: Record<LogSetting, number> = { debug: 10, info: 20, warn: 30, error: 40, silent: Infinity };
const levels: readonly LogLevel[] = ['debug', 'info', 'warn', 'error'];
const keyPattern = /^[a-z][a-zA-Z0-9_.-]{0,39}$/;

function configuredLevel(value = process.env.VM_LOG_LEVEL): LogSetting {
  const normalized = value?.trim().toLowerCase();
  return normalized === 'silent' || (normalized !== undefined && levels.includes(normalized as LogLevel))
    ? normalized as LogSetting : 'info';
}

function safeText(value: string, max = 320) {
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function codeOf(value: object) {
  if (!('code' in value)) return '';
  const code = value.code;
  return typeof code === 'string' || typeof code === 'number' ? safeText(String(code), 60) : '';
}

/** Convert unknown failures into one bounded, single-line diagnostic. */
export function describeError(error: unknown, depth = 0, seen = new Set<object>()): string {
  if (depth >= 4) return '[cause depth limit]';
  if (error instanceof Error) {
    if (seen.has(error)) return '[circular cause]';
    seen.add(error);
    const code = codeOf(error);
    const cause = error.cause === undefined ? '' : ` <- ${describeError(error.cause, depth + 1, seen)}`;
    return `${safeText(error.name || 'Error', 60)}${code ? ' [' + code + ']' : ''}: ${safeText(error.message || 'No message')}${cause}`;
  }
  if (typeof error === 'string') return safeText(error);
  if (typeof error === 'number' || typeof error === 'bigint' || typeof error === 'boolean' || typeof error === 'symbol') {
    return safeText(String(error), 120);
  }
  if (error && typeof error === 'object') {
    const name = 'name' in error && typeof error.name === 'string' ? safeText(error.name, 60) : 'Error';
    const message = 'message' in error && typeof error.message === 'string' ? safeText(error.message) : '';
    const code = codeOf(error);
    if (!message) return `${name}${code ? ' [' + code + ']' : ''}`;
    return `${name}${code ? ' [' + code + ']' : ''}: ${message}`;
  }
  return 'Unknown error';
}

function formatFields(fields: LogFields | undefined) {
  if (!fields) return '';
  const pairs: string[] = [];
  for (const [key, value] of Object.entries(fields)) {
    if (!keyPattern.test(key) || value === undefined) continue;
    if (value === null || value === undefined) { pairs.push(key + '=null'); continue; }
    if (typeof value === 'number' || typeof value === 'bigint' || typeof value === 'boolean') {
      pairs.push(key + '=' + String(value));
    } else {
      pairs.push(key + '=' + JSON.stringify(safeText(String(value), 120)));
    }
  }
  return pairs.length ? ' | ' + pairs.join(' ') : '';
}

export function formatLog(level: LogLevel, scope: string, message: string, error?: unknown, fields?: LogFields, at = new Date()) {
  return `${at.toISOString()} ${level.toUpperCase()} [${safeText(scope, 40)}] ${safeText(message, 240)}` +
    (error === undefined ? '' : ` | error=${JSON.stringify(describeError(error))}`) + formatFields(fields);
}

const defaultSink: LogSink = (level, line) => {
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
};

export function createLogger(scope: string, options: { level?: LogSetting; sink?: LogSink; now?: () => Date } = {}) {
  const minimum = priorities[options.level ?? configuredLevel()];
  const sink = options.sink ?? defaultSink;
  const now = options.now ?? (() => new Date());
  const write = (level: LogLevel, message: string, error?: unknown, fields?: LogFields) => {
    if (priorities[level] < minimum) return;
    try { sink(level, formatLog(level, scope, message, error, fields, now())); }
    catch { /* Logging must never break a bot or playback action. */ }
  };
  return {
    debug: (message: string, error?: unknown, fields?: LogFields) => write('debug', message, error, fields),
    info: (message: string, error?: unknown, fields?: LogFields) => write('info', message, error, fields),
    warn: (message: string, error?: unknown, fields?: LogFields) => write('warn', message, error, fields),
    error: (message: string, error?: unknown, fields?: LogFields) => write('error', message, error, fields),
  };
}

export type Logger = ReturnType<typeof createLogger>;
