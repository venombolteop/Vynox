import { setTimeout as delay } from 'node:timers/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AssistantRecovery } from '../dist/bot/assistant-recovery.js';

const human = { isBot: false, isDeleted: false };
const fallback = {
  async start() { throw new Error('offline'); },
  async pause() { return false; },
  async resume() { return false; },
  async stop() {},
};
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
async function until(predicate) {
  const deadline = Date.now() + 2500;
  while (!predicate() && Date.now() < deadline) await delay(5);
  assert.ok(predicate(), 'condition did not become true');
}

test('assistant retries after boot failure, updating live health and the existing Rooms port', async t => {
  let attempts = 0;
  let destroyed = 0;
  let connectionChanged;
  let unsubscriptions = 0;
  const played = [];
  const failures = [];
  const login = deferred();
  const controller = new AssistantRecovery({
    create() {
      const attempt = ++attempts;
      return {
        isConnected: false,
        async connect() {
          if (attempt === 1) throw new Error('temporary MTProto connection failure');
          await login.promise;
          this.isConnected = true;
        },
        async getMe() { return human; },
        async destroy() { destroyed++; },
      };
    },
    fallback,
    watchConnection(_client, listener) {
      connectionChanged = listener;
      return () => { unsubscriptions++; connectionChanged = undefined; };
    },
    voice: () => ({ ...fallback, async start(...args) { played.push(args[0]); }, hasSession: () => true }),
    initialRetryMs: 10, maxRetryMs: 30,
    onFailure: error => failures.push(error.message),
  });
  t.after(() => controller.close());
  const port = controller.port;
  await Promise.all([controller.start(), controller.start()]);
  assert.equal(attempts, 1);
  assert.deepEqual(failures, ['temporary MTProto connection failure']);
  assert.equal(controller.online, false);
  await assert.rejects(port.start(123), /offline/);
  await until(() => attempts === 2);
  assert.equal(destroyed, 1);
  assert.equal(controller.online, false);
  login.resolve();
  await until(() => controller.online);
  assert.equal(controller.account, human);
  assert.equal(controller.mediaClient?.isConnected, true);
  await port.start(123);
  assert.deepEqual(played, [123]);
  assert.equal(port.hasSession(123), true);
  connectionChanged('offline');
  assert.equal(controller.mediaClient, undefined);
  assert.equal(controller.online, false);
  assert.equal(port.hasSession(123), true, 'retain session ownership during MTProto reconnect');
  connectionChanged('connecting');
  assert.equal(controller.online, false);
  connectionChanged('connected');
  assert.equal(controller.online, true);
  controller.stopAttempts();
  assert.equal(controller.mediaClient, undefined);
  assert.equal(controller.online, true);
  await controller.close();
  assert.equal(controller.online, false);
  assert.equal(destroyed, 2);
  assert.equal(unsubscriptions, 2);
});

test('a timed-out login never overlaps session cleanup or publishes a stale client', async t => {
  const login = deferred();
  const cleanup = deferred();
  let attempts = 0;
  let staleLookups = 0;
  let destroys = 0;
  const controller = new AssistantRecovery({
    create() {
      const attempt = ++attempts;
      return {
        isConnected: true,
        async connect() { if (attempt === 1) await login.promise; },
        async getMe() { if (attempt === 1) staleLookups++; return human; },
        async destroy() { destroys++; if (attempt === 1) await cleanup.promise; },
      };
    },
    fallback, voice: () => fallback,
    timeoutMs: 12, initialRetryMs: 5, maxRetryMs: 10,
  });
  t.after(async () => { cleanup.resolve(); login.resolve(); await controller.close(); });
  await controller.start();
  assert.equal(destroys, 1);
  await delay(30);
  assert.equal(attempts, 1);
  login.resolve();
  await delay(5);
  assert.equal(staleLookups, 0);
  cleanup.resolve();
  await until(() => controller.online);
  assert.equal(attempts, 2);
});

test('bot and deleted sessions are rejected; shutdown cancels the pending retry', async t => {
  let attempts = 0;
  const controller = new AssistantRecovery({
    create: () => ({
      isConnected: true,
      async connect() { attempts++; },
      async getMe() { return { isBot: attempts === 1, isDeleted: attempts === 2 }; },
      async destroy() {},
    }),
    fallback,
    voice: () => assert.fail('invalid assistant promoted'),
    initialRetryMs: 10, maxRetryMs: 100,
  });
  t.after(() => controller.close());
  await controller.start();
  await until(() => attempts === 2);
  await controller.close();
  await delay(35);
  assert.equal(attempts, 2);
  assert.equal(controller.online, false);
});
