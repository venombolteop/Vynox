import assert from 'node:assert/strict';
import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MediaSource, NTgCalls, StreamMode } from 'ntgcalls';

const group = -1001234567890n;
const engine = new NTgCalls();
const dir = await mkdtemp(join(tmpdir(), 'vm-native-smoke-'));
try {
  const audio = join(dir, 'silence.pcm'), video = join(dir, 'video.i420');
  await writeFile(audio, Buffer.alloc(19_200), { mode: 0o600 });
  await writeFile(video, Buffer.alloc(0), { mode: 0o600 });
  await truncate(video, 1920 * 1080 * 3);
  const payload = JSON.parse(await engine.createCall(group));
  assert.ok(Number.isInteger(payload.ssrc) && payload.ssrc);
  assert.ok(payload.ufrag && payload.pwd && payload.fingerprints?.length);
  await engine.setStreamSources(group, StreamMode.CAPTURE, {
    microphone: { mediaSource: MediaSource.FILE, input: audio, sampleRate: 48_000, channelCount: 2, keepOpen: false },
    camera: { mediaSource: MediaSource.FILE, input: video, width: 1920, height: 1080, fps: 15, keepOpen: false },
  });
  console.log('NTgCalls loaded, generated a join payload, and accepted local PCM and 1080p I420 sources. No Telegram connection was made.');
} finally {
  await engine.stop(group).catch(() => {});
  await rm(dir, { recursive: true, force: true });
}
