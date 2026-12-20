// SPDX-License-Identifier: MIT

import { AsyncLocalStorage } from 'node:async_hooks';
import { bounded } from '../../../bot/time.js';
import { markCommandTrace, reportDiagnostic } from './runtime-logs.js';

type ReadKind = 'role' | 'source' | 'group';
const contexts = new AsyncLocalStorage<object>();
const deadline = 'Telegram read timed out.';

export function traceTelegramReads<T>(message: object, work: () => T): T {
  return contexts.run(message, work);
}

/** Bound read-only Telegram checks. Never use this for a mutation or retry a timed-out action. */
export async function readTelegram<T>(kind: ReadKind, read: () => Promise<T>, timeout = 6000): Promise<T> {
  try { return await bounded(Promise.resolve().then(read), timeout, deadline); }
  catch (error) {
    const message = contexts.getStore();
    if (message) markCommandTrace(message, kind === 'role' ? 'role-read-failed' :
      kind === 'source' ? 'source-read-failed' : 'group-read-failed', error);
    else if (error instanceof Error && error.message === deadline) reportDiagnostic('telegram-read-timeout');
    throw error;
  }
}

export function optionalTelegram<T>(kind: ReadKind, read: () => Promise<T>, timeout?: number): Promise<T | null> {
  return readTelegram(kind, read, timeout).catch(() => null);
}
