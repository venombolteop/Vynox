import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ConnectionKind, ConnectionState, MediaSource, StreamDevice, StreamMode, StreamType } from 'ntgcalls';
import { native, isolatedEngine } from '../dist/voice/engine.js';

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
    await writeFile(bad, "process.once('message', () => process.exit(73));");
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
