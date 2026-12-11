import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { Media } from '../dist/media/provider.js';
import { decoderArgs, openDecoder } from '../dist/media/ffmpeg-stream.js';
import { CameraPipe } from '../dist/voice/camera-pipe.js';
import { isolatedEngine } from '../dist/voice/engine.js';
import { TelegramVoice } from '../dist/voice/telegram.js';

const ffmpeg = '/usr/bin/ffmpeg';
const exec = promisify(execFile);
const call = { _: 'inputGroupCall', id: 1n, accessHash: 1n };
const track = { id: 'abcdefghijk', source: 'api', title: '600 second fixture', seconds: 600 };
const workspace = async t => {
  const dir = await mkdtemp('/tmp/venom-stream-test-');
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
};
const tone = (path, seconds) => exec(ffmpeg, ['-loglevel','error','-f','lavfi','-i',
  'sine=f=660:r=8000:d=' + seconds,'-threads','1',path], { timeout: 20_000 });

test('a ten-minute download remains one compact file and a late seek decodes only the requested segment', { timeout: 25000 }, async t => {
  const dir = await workspace(t), path = join(dir, 'ten minutes.mp3');
  await tone(path, 600);
  const original = await readFile(path);
  let downloads = 0;
  const media = new Media({ mediaBase: 'http://127.0.0.1:3200', ffmpeg },
    async () => { downloads++; return new Response(original); });
  const started = performance.now();
  const asset = await media.audio(track);
  t.after(() => asset.dispose());
  assert.ok(asset.seconds >= 599.5 && asset.seconds <= 601);
  assert.equal((await stat(asset.path)).size, original.length);
  assert.deepEqual(await readdir(dirname(asset.path)), ['source']);
  for (const offset of [0, 570]) {
    const spec = { ...asset, offset };
    const args = decoderArgs(spec, 'audio');
    const stream = openDecoder(spec, 'audio');
    try {
      const frame = await stream.read(1920);
      assert.equal(frame.length, 1920);
      // MP3 encoder delay or reservoir priming can make the first frame silent.
      const audible = await stream.read(192000);
      assert.ok(audible.some(byte => byte !== 0));
      if (offset) assert.deepEqual(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2), ['-ss', '570']);
    } finally { await stream.close(); }
  }
  assert.equal(downloads, 1);
  assert.ok(performance.now() - started < 7000, 'should not decode entire source before sending frames');
});

test('live capture camera uses the installed native Shell reader with a source path containing metacharacters', { timeout: 15000 }, async t => {
  const dir = await workspace(t), path = join(dir, "clip ' ; $(something).mkv");
  await exec(ffmpeg, ['-loglevel','error','-f','lavfi','-i','color=s=96x64:r=15',
    '-f','lavfi','-i','sine=f=440','-t','1','-c:v','mpeg4','-c:a','pcm_s16le','-threads','1',path]);
  const decoder = { ffmpeg, duration: 1, limit: 180 }, profile = { width: 1280, height: 720, fps: 15 };
  // First read bytes through a separate cat process. This verifies that the
  // anonymous FIFO is reachable, not just that ShellReader accepted a command.
  const pipe = await CameraPipe.open({ path, offset: 0, decoder, video: profile });
  assert.match(pipe.input, /^cat -- \/proc\/\d+\/fd\/\d+$/);
  const child = spawn('/usr/bin/cat', ['--', pipe.input.split(' ').at(-1)], { stdio: ['ignore','pipe','ignore'] });
  let count = 0, pipeError;
  pipe.start(error => { pipeError = error; });
  try {
    for await (const chunk of child.stdout) {
      count += chunk.length;
      if (count >= 1280 * 720 * 3 / 2) break;
    }
    assert.ok(count >= 1280 * 720 * 3 / 2, String(pipeError));
  } finally { pipe.stopProducer(); child.kill('SIGKILL'); await pipe.close(); }

  const id = -10057n;
  const worker = isolatedEngine(Number(id));
  try {
    await worker.createCall(id);
    await worker.playFile(id, { generation: 1, path, offset: 0, decoder, video: { path, ...profile } });
    await worker.detachTrack(id);
    await worker.playFile(id, { generation: 2, path, offset: 0, decoder });
    assert.equal(await worker.pause(id), true);
  } finally { await worker.stop(id).catch(() => {}); }
  assert.deepEqual(await readdir(dir), ["clip ' ; $(something).mkv"]);
});

test('video seek reopens only FFmpeg on the existing session and preserves the compressed source', async () => {
  let downloads = 0, joins = 0, workers = 0;
  const files = [];
  const decoder = { ffmpeg, duration: 90, limit: 180 };
  const id = -10061;
  const voice = new TelegramVoice({
    async getFullChat() { return { id, full: { call } }; },
    async call(req) {
      if (req._ === 'phone.joinGroupCall') joins++;
      return { _: 'updates', updates: [{ _: 'updateGroupCallConnection', params: { data: '{}' } }] };
    },
  }, { async audio(_track, offset) {
    downloads++;
    return { path: '/tmp/one-copy.mkv', decoder, seconds: 90 - offset,
      video: { path:'/tmp/one-copy.mkv', width:1280, height:720, fps:15 }, async dispose() {} };
  } }, () => {
    workers++;
    let ready;
    return { async createCall() { return '{"ssrc":42}'; }, async setStreamSources() {},
      async connect(id) { ready(id, { kind: 0, state: 2 }); }, async stop() {},
      onConnectionChange(fn) { ready = fn; }, onStreamEnd() {}, onTrackEnd() {},
      async playFile(_id, file) { files.push([file.path, file.offset, file.generation]); },
      async detachTrack() {},
    };
  });
  const video = { ...track, seconds: 90, video: true };
  try {
    assert.equal(await voice.start(id, video, () => {}, 40), 50);
    await voice.detachTrack(id);
    assert.equal(await voice.start(id, video, () => {}, 12), 78);
    assert.deepEqual(files, [['/tmp/one-copy.mkv',40,1], ['/tmp/one-copy.mkv',12,2]]);
    assert.equal(downloads, 1);
    assert.equal(joins, 1);
    assert.equal(workers, 1);
  } finally { await voice.stop(id); }
});
