// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export function normalizeRules(text: string): string | null {
  const value = text.trim().replace(/\r\n?/g, '\n');
  return value && value.length <= 1800 && value.split('\n').length <= 20 &&
    !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value) ? value : null;
}
export function mayManageRules(status: string | undefined): boolean {
  return status === 'creator' || status === 'admin';
}

export class RulesStore {
  constructor(private readonly directory: string) {}

  private path(chatId: number) {
    if (!Number.isSafeInteger(chatId) || chatId >= 0) throw new Error('Expected a marked group ID');
    return join(this.directory, `rules-${chatId}.txt`);
  }

  async get(chatId: number) {
    return readFile(this.path(chatId), 'utf8').catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return undefined;
      throw e;
    });
  }

  async set(chatId: number, text: string) {
    const value = normalizeRules(text);
    if (!value) throw new Error('Invalid rules');
    const target = this.path(chatId);
    const temp = `${target}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, value, { mode: 0o600, flag: 'wx' });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async clear(chatId: number) {
    await unlink(this.path(chatId)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
}
