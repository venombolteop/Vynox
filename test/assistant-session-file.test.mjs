import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MemoryStorage, TelegramClient } from '@mtcute/node';
import { readStringSession, writeStringSession } from '@mtcute/node/utils.js';
import { config } from '../dist/config/env.js';
import { importAssistantSessionFile } from '../dist/bot/assistant-session-file.js';
import { AssistantRecovery } from '../dist/bot/assistant-recovery.js';

const fakeKey = new Uint8Array(256).fill(41);
const credentials = { apiId: 12345, apiHash: 'a'.repeat(32) };
const sample = writeStringSession(readStringSession({ authKey: fakeKey }));
const signal = new AbortController().signal;

async function fixture(t, contents = sample) {
  const dir = await mkdtemp(join(tmpdir(), 'vm-string-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'test-string.txt');
  await writeFile(path, contents, { mode: 0o600 });
  return { dir, path };
}

test('optional assistant setting accepts only an absolute file path', () => {
  const env = { VM_API_ID: '12345', VM_API_HASH: credentials.apiHash };
  assert.equal(config(env).assistantSessionFile, undefined);
  assert.equal(config({ ...env, VM_ASSISTANT_SESSION_FILE: ' /run/assistant.txt ' }).assistantSessionFile, '/run/assistant.txt');
  assert.throws(() => config({ ...env, VM_ASSISTANT_SESSION_FILE: 'assistant.txt' }), /absolute path/);
});

test('a real mtcute memory client can import the session without reaching Telegram', async t => {
  const { path } = await fixture(t, sample + '\r\n');
  const client = new TelegramClient({ ...credentials, storage: new MemoryStorage(), logLevel: 0 });
  t.after(() => client.destroy());
  await importAssistantSessionFile(client, path, signal);
  const roundTrip = readStringSession(await client.exportSession());
  assert.deepEqual(roundTrip.authKey, fakeKey);
});

test('bad permissions, symlinks, oversize files and bot or test credentials never reach import', async t => {
  const { dir, path } = await fixture(t);
  const spy = { importSession: () => assert.fail('unexpected import') };
  const link = join(dir, 'symlink');
  await symlink(path, link);
  await assert.rejects(importAssistantSessionFile(spy, link, signal), /private regular file/);
  await chmod(path, 0o644);
  await assert.rejects(importAssistantSessionFile(spy, path, signal), /private regular file/);
  await chmod(path, 0o600);
  await writeFile(path, 'x'.repeat(4097));
  await assert.rejects(importAssistantSessionFile(spy, path, signal), /private regular file/);
  for (const spec of [{ self: { userId: 11, isBot: true } }, { testMode: true }, { authKey: new Uint8Array(1) }]) {
    await writeFile(path, writeStringSession(readStringSession({ authKey: fakeKey, ...spec })));
    await assert.rejects(importAssistantSessionFile(spy, path, signal), /supported mtcute user session/);
  }
  await writeFile(path, 'bad-secret-example');
  await assert.rejects(importAssistantSessionFile(spy, path, signal),
    error => /supported mtcute/.test(error.message) && !error.message.includes('bad-secret-example'));
  await writeFile(path, sample);
  await assert.rejects(importAssistantSessionFile({ async importSession() { throw new Error('do not log me'); } }, path, signal),
    error => /supported mtcute/.test(error.message) && !error.message.includes('do not log me') && !error.cause);
});

test('recovery prepares the selected session before connecting and never connects on import failure', async () => {
  for (const valid of [true, false]) {
    const calls = [];
    const port = { start: async () => {}, stop: async () => {}, pause: async () => false, resume: async () => false };
    const recovery = new AssistantRecovery({
      create: () => ({
        async connect() { calls.push('connect'); },
        async getMe() { calls.push('getMe'); return { isBot: false, isDeleted: false }; },
        async destroy() {},
      }),
      async prepare(_client, abortSignal) {
        assert.equal(abortSignal.aborted, false);
        calls.push('import');
        if (!valid) throw new Error('invalid session');
      },
      voice: () => port, fallback: port,
    });
    try {
      await recovery.start();
      assert.equal(recovery.online, valid);
      assert.deepEqual(calls, valid ? ['import', 'connect', 'getMe'] : ['import']);
    } finally {
      await recovery.close();
    }
  }
});
