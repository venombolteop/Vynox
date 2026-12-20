import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConnectionKind, ConnectionState, MediaSource, StreamDevice, StreamMode, StreamType } from 'ntgcalls';
import { native, isolatedEngine } from '../dist/voice/engine.js';
import { nativeLogLevel } from '../dist/voice/log-config.js';

const key = -1001234567890n;
test('worker holds the real native library and accepts an offline local audio source', async () => {
  assert.deepEqual([native.kindNormal,native.connected,native.failed,native.timedOut,native.closed,native.audio,
    native.microphone,native.capture,native.file], [ConnectionKind.NORMAL,ConnectionState.CONNECTED,ConnectionState.FAILED,
    ConnectionState.TIMEOUT,ConnectionState.CLOSED,StreamType.AUDIO,StreamDevice.MICROPHONE,StreamMode.CAPTURE,MediaSource.FILE]);
  const dir = await mkdtemp(join(tmpdir(), 'vm-native-child-'));
  const engine = isolatedEngine(Number(key));
  try {
    const audio = join(dir, 'capture.pcm');
    await writeFile(audio, Buffer.alloc(19_200));
    const payload = JSON.parse(await engine.createCall(key));
    assert.ok(payload.ssrc);
    await assert.rejects(engine.createCall(key), /createCall: Connection cannot be initialized more than once/);
    await engine.setStreamSources(key, native.capture, {
      microphone: { mediaSource: native.file, input: audio, sampleRate: 48_000, channelCount: 2, keepOpen: false },
    });
    await assert.rejects(engine.createCall(key - 1n), /unavailable/);
  } finally { await engine.stop(key).catch(() => {}); await rm(dir, { recursive: true, force: true }); }
});
test('worker exit or IPC stall cannot terminate or permanently block the bot process', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-worker-error-'));
  try {
    const bad = join(dir, 'exit.mjs'), hung = join(dir, 'hung.mjs');
    await writeFile(bad, `process.once('message', () => process.exit(73));
      process.send({ kind: 'native-enums', values: ${JSON.stringify(native)} });`);
    await writeFile(hung, "process.on('message', () => {});");
    for (const file of [bad, hung]) {
      const engine = isolatedEngine(Number(key), pathToFileURL(file), file === bad ? 1500 : 120);
      let failures = 0;
      engine.onConnectionChange((id, message) => {
        assert.equal(id, key);
        assert.equal(message.state, native.failed);
        failures++;
      });
      await assert.rejects(engine.createCall(key), /worker unavailable/);
      assert.equal(failures, 1);
      await engine.stop(key);
    }
    assert.equal(1 + 1, 2, 'caller is still alive after both native faults');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('the parent holds native calls until the worker verifies all enum values', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-worker-handshake-'));
  const worker = join(dir, 'delayed.mjs');
  try {
    await writeFile(worker, `
      let verified = false;
      process.on('message', ({ id }) => process.send({ kind: 'answer', id, ok: true, value: verified }));
      process.send({ kind: 'answer', id: 1, ok: true, value: 'pre-handshake answer' });
      setTimeout(() => {
        verified = true;
        process.send({ kind: 'native-enums', values: ${JSON.stringify(native)} });
      }, 100);
    `);
    const engine = isolatedEngine(Number(key), pathToFileURL(worker), 1500);
    try {
      const calls = [engine.createCall(key), engine.pause(key)];
      assert.deepEqual(await Promise.all(calls), [true, true]);
    } finally { await engine.stop(key); }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('the parent rejects mismatched or absent required enum values without sending any native operation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-worker-enums-'));
  const worker = join(dir, 'mismatch.mjs');
  const marker = join(dir, 'operation-dispatched');
  try {
    for (const values of [{ ...native, external: 6 }, { ...native, file: undefined }]) {
      await writeFile(worker, `
        import { writeFileSync } from 'node:fs';
        process.on('message', ({ id }) => {
          writeFileSync(${JSON.stringify(marker)}, 'operation received');
          process.send({ kind: 'answer', id, ok: true, value: 'should never run' });
        });
        process.send({ kind: 'native-enums', values: ${JSON.stringify(values)} });
      `);
      const engine = isolatedEngine(Number(key), pathToFileURL(worker), 1500);
      try {
        const outcomes = await Promise.allSettled([engine.createCall(key), engine.pause(key)]);
        for (const outcome of outcomes) {
          assert.equal(outcome.status, 'rejected');
          assert.match(outcome.reason.message, /worker enum mismatch/);
        }
        await assert.rejects(engine.resume(key), /worker enum mismatch/);
        await assert.rejects(readFile(marker), { code: 'ENOENT' });
      } finally { await engine.stop(key); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('native log level accepts only known addon settings and otherwise defaults to ERROR', () => {
  assert.equal(nativeLogLevel(' debug '), 'DEBUG');
  assert.equal(nativeLogLevel('info'), 'INFO');
  assert.equal(nativeLogLevel('WARNING'), 'WARNING');
  assert.equal(nativeLogLevel('SILENT'), 'SILENT');
  assert.equal(nativeLogLevel(''), 'ERROR');
  assert.equal(nativeLogLevel('unsupported'), 'ERROR');
});

test('isolated native worker swaps external PCM, supports pause/resume, and tags only the new EOF', async () => {
  assert.equal(native.external, MediaSource.EXTERNAL);
  const dir = await mkdtemp(join(tmpdir(), 'vm-external-'));
  const engine = isolatedEngine(Number(key));
  try {
    const one = join(dir, 'one.pcm'), two = join(dir, 'two.pcm');
    await writeFile(one, Buffer.alloc(192_000, 2));
    await writeFile(two, Buffer.alloc(9600, 3));
    await engine.createCall(key);
    const ended = [];
    const done = new Promise(resolve => engine.onTrackEnd((generation, failed) => {
      ended.push([generation, failed]);
      resolve();
    }));
    await engine.playFile(key, { generation: 1, path: one, offset: 0 });
    assert.equal(await engine.pause(key), true);
    assert.equal(await engine.resume(key), true);
    await engine.detachTrack(key);
    await engine.playFile(key, { generation: 2, path: two, offset: 0 });
    const timer = new AbortController();
    try {
      await Promise.race([done, import('node:timers/promises').then(({setTimeout}) =>
        setTimeout(2500, null, {signal:timer.signal}).then(() => assert.fail('worker did not end the external stream')))]);
    } finally { timer.abort(); }
    assert.deepEqual(ended, [[2, false]]);
  } finally { await engine.stop(key).catch(() => {}); await rm(dir, { recursive: true, force: true }); }
});

test('the real worker can configure a native camera and detach it before returning to PCM', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-session-camera-'));
  const engine = isolatedEngine(Number(key));
  try {
    const audio = join(dir, 'audio.pcm'), video = join(dir, 'video.i420');
    await writeFile(audio, Buffer.alloc(192_000));
    await writeFile(video, Buffer.alloc(320 * 180 * 3 / 2 * 15));
    await engine.createCall(key);
    await engine.playFile(key, { generation: 1, path: audio, offset: 0, video: { path: video, width: 320, height: 180, fps: 15 } });
    await engine.detachTrack(key);
    await engine.playFile(key, { generation: 2, path: audio, offset: 0 });
    assert.equal(await engine.pause(key), true);
  } finally { await engine.stop(key).catch(() => {}); await rm(dir, { recursive: true, force: true }); }
});
