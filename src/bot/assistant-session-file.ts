import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { TelegramClient } from '@mtcute/node';
import { readStringSession } from '@mtcute/node/utils.js';

const limit = 4096;
const fileError = 'Assistant string file must be a readable private regular file (chmod 600).';
const formatError = 'Assistant string file does not contain a supported mtcute user session.';

/** Only the assistant uses this file, and only with fresh in-memory storage. */
export async function importAssistantSessionFile(
  client: Pick<TelegramClient, 'importSession'>, path: string, signal: AbortSignal,
): Promise<void> {
  signal.throwIfAborted();
  let raw: string;
  try {
    // Check the opened inode, not the path. Never block on a FIFO or follow a final symlink.
    const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0 ||
          (process.geteuid && stat.uid !== process.geteuid()) || stat.size > limit) throw new Error();
      const buffer = Buffer.alloc(limit + 1);
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
        if (!bytesRead) break;
        offset += bytesRead;
      }
      if (offset > limit) throw new Error();
      raw = buffer.subarray(0, offset).toString('utf8').trim();
    } finally {
      await file.close();
    }
  } catch {
    throw new Error(fileError);
  }

  signal.throwIfAborted();
  try {
    if (!/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) throw new Error();
    const data = readStringSession(raw);
    if (data.authKey.length !== 256 || data.self?.isBot || data.primaryDcs.main.testMode) throw new Error();
    await client.importSession(data);
  } catch {
    // Do not attach parser/import exceptions: they may include credential material.
    throw new Error(formatError);
  }
}
