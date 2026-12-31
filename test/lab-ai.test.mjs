import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiAssistant } from '../dist/modules/lab/ai-assistant.js';
import { LocalImageWorker } from '../dist/modules/lab/ai-image-worker.js';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { ListeningRooms, makeRoomServer } from '../dist/modules/lab/listening-room.js';

test('AI assistant enforces loopback endpoints, quota, bounded payloads and never exposes image tokens', async () => {
  const seen = [];
  const fakeFetch = async (url, init = {}) => {
    seen.push({ url: String(url), init });
    const path = new URL(String(url)).pathname;
    if (path.endsWith('/chat/completions')) return new Response(JSON.stringify({ choices: [{ message: { content: 'Namaste! Kya madad karun?' } }] }), { status: 200 });
    if (path.endsWith('/asr')) return new Response(JSON.stringify({ text: 'hello' }), { status: 200 });
    if (path.endsWith('/tts')) return new Response('X'.repeat(64), { status: 200 });
    if (path.includes('/images/')) return new Response(init.headers.authorization === 'Bearer owner-session' ? JSON.stringify({ status: 'queued' }) : 'unauthorized', { status: 200 });
    return new Response('{}', { status: 404 });
  };
  const ai = new AiAssistant({
    VM_AI_IMAGE_URL: 'http://127.0.0.1:8787/',
    VM_AI_IMAGE_TOKEN: 'owner-session',
    VM_AI_MODEL: 'glm-5.3-flash',
  }, { fetcher: fakeFetch });
  assert.deepEqual(ai.status.image, true);
  assert.equal((await ai.chat(7, 'Hi')).reply, 'Namaste! Kya madad karun?');
  assert.equal((await ai.transcribe(7, new Uint8Array(320))).text, 'hello');
  const wav = await ai.speak(7, 'Hello', 'hi');
  assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
  const img = await ai.image(7, 'start', { prompt: 'a neon cat' });
  assert.equal(img.body.toString(), '{"status":"queued"}');
  await assert.rejects(() => ai.image(7, 'delete', {}), /Unknown image action/);
  await assert.rejects(() => ai.chat(7, ''), /Enter a message/);
  await assert.rejects(() => ai.analyze(7, 'not-base64', 'what?'), /Send a JPEG/);
  assert.equal(new AiAssistant({ VM_AI_CHAT_URL: 'http://192.168.1.5:7792/v1/chat/completions' }).chatUrl, undefined);
  const dir = await mkdtemp(join(tmpdir(), 'vynox-ai-guard-'));
  mkdirSync(join(dir, 'zimage'), { recursive: true });
  writeFileSync(join(dir, 'image_worker.py'), '');
  writeFileSync(join(dir, 'zimage', 'model_index.json'), '{}');
  const local = new LocalImageWorker({
    VM_AI_IMAGE_PYTHON: process.execPath,
    VM_AI_IMAGE_SCRIPT: join(dir, 'image_worker.py'),
    VM_AI_IMAGE_MODEL_DIR: join(dir, 'zimage'),
  }, { workDir: dir });
  assert.match(new AiAssistant({ VM_AI_IMAGE_URL: 'http://127.0.0.1:8787/' }, { localImage: local }).status.imageModel, /Z-Image-Turbo \(local\)/);
  assert.ok(!JSON.stringify(ai.status).includes('owner-session'));
  await rm(dir, { recursive: true, force: true });
});

test('Mini App AI routes require active session and proxy ViperRelay image hub with owner bearer', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vynox-ai-http-'));
  const token = '42:fixture-ai';
  let now = Date.now();
  const imageRequests = [];
  const upstream = createServer((req, res) => {
    imageRequests.push({ url: req.url, auth: req.headers.authorization, body: '' });
    res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"status":"queued"}');
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const lib = new PlayerLibrary(join(dir, 'media'), join(dir, 'db'));
  const player = new PlayerApi(lib, () => now);
  const rooms = new ListeningRooms(join(dir, 'rooms'), () => now);
  const ai = new AiAssistant({ VM_AI_IMAGE_URL: `http://127.0.0.1:${upstream.address().port}/`, VM_AI_IMAGE_TOKEN: 'secret-owner', VM_AI_CHAT_URL: 'http://127.0.0.1:9/v1/chat/completions' }, { now: () => now });
  const server = makeRoomServer({ rooms, player, aiAssistant: ai, botToken: token, origin: 'https://music.example.com', member: async () => false, now: () => now });
  const signed = () => {
    const p = new URLSearchParams({ auth_date: String(Math.floor(now / 1000)), user: JSON.stringify({ id: 10, first_name: 'Fixture' }) });
    const d = [...p].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + '=' + v).join('\n');
    p.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(token).digest()).update(d).digest('hex'));
    return p.toString();
  };
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const root = 'http://127.0.0.1:' + server.address().port;
    const req = (path, sid, data) => fetch(root + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { authorization: 'TMA ' + signed(), ...(sid ? { 'x-vynox-session': sid } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(data === undefined ? {} : { body: typeof data === 'string' ? data : JSON.stringify(data) }),
    });
    assert.equal((await req('/api/ai/status')).status, 409);
    const sid = (await (await req('/api/player/bootstrap')).json()).session;
    const status = await (await req('/api/ai/status', sid)).json();
    assert.equal(status.image, true);
    assert.equal((await req('/api/ai/image/start', sid, { prompt: 'a neon cat' })).status, 200);
    assert.equal(imageRequests.length, 1);
    assert.equal(imageRequests[0].url, '/images/start');
    assert.equal(imageRequests[0].auth, 'Bearer secret-owner');
    assert.equal((await req('/api/ai/image/nope', sid, {})).status, 400);
    assert.equal((await req('/api/ai/chat', sid, { message: 'hello' })).status, 400);
  } finally {
    await new Promise(r => server.close(r));
    await new Promise(r => upstream.close(r));
    await rm(dir, { recursive: true, force: true });
  }
});

test('Local Z-Image worker reports progress, serves preview and supports cancellation without external keys', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vynox-zimage-'));
  const script = join(dir, 'image_worker.py');
  const modelDir = join(dir, 'zimage');
  mkdirSync(modelDir, { recursive: true });
  writeFileSync(script, '# local worker\n');
  writeFileSync(join(modelDir, 'model_index.json'), '{}');
  let killed = false;
  const worker = new LocalImageWorker({
    VM_AI_IMAGE_PYTHON: process.execPath,
    VM_AI_IMAGE_SCRIPT: script,
    VM_AI_IMAGE_MODEL_DIR: modelDir,
  }, {
    workDir: dir,
    spawnFn: (_cmd, args, _opts) => {
      const events = args[args.indexOf('--events') + 1];
      const output = args[args.indexOf('--output') + 1];
      const child = new EventEmitter();
      child.stdout = null; child.stderr = null;
      child.kill = () => { killed = true; child.emit('close', null); return true; };
      writeFileSync(events, JSON.stringify({ stage: 'loading', percent: 3, detail: 'Loading local Z-Image Turbo' }) + '\n');
      setTimeout(() => {
        if (killed) return;
        writeFileSync(events, JSON.stringify({ stage: 'base', percent: 60, detail: 'Refining image 5/9' }) + '\n', { flag: 'a' });
        writeFileSync(output, Buffer.from('PNG_PREVIEW_BYTES'));
        writeFileSync(events, JSON.stringify({ done: true, stage: 'done', percent: 100, detail: 'Ready', resolution: '768x768', seconds: 42.5 }) + '\n', { flag: 'a' });
        child.emit('close', 0);
      }, 10);
      return child;
    },
  });
  const ai = new AiAssistant({}, { localImage: worker });
  assert.equal(ai.status.image, true);
  assert.match(ai.status.imageModel, /Z-Image-Turbo \(local\)/);
  const start = JSON.parse((await ai.image(10, 'start', { prompt: 'a red cube' })).body.toString());
  assert.equal(start.status, 'running');
  await new Promise(r => setTimeout(r, 30));
  const status = JSON.parse((await ai.image(10, 'status', {})).body.toString());
  assert.equal(status.status, 'done');
  assert.equal(status.percent, 100);
  assert.equal(status.resolution, '768x768');
  const preview = await ai.image(10, 'preview', {});
  assert.equal(preview.type, 'image/png');
  assert.equal(preview.body.toString(), 'PNG_PREVIEW_BYTES');
  const cancel = JSON.parse((await ai.image(10, 'cancel', {})).body.toString());
  assert.equal(cancel.status, 'idle');
  await rm(dir, { recursive: true, force: true });
});

test('Local image worker streams incremental progress and supports model and aspect-ratio selection', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vynox-img-options-'));
  const script = join(dir, 'image_worker.py');
  const modelDir = join(dir, 'zimage');
  const hfHome = join(dir, 'hf');
  mkdirSync(modelDir, { recursive: true });
  mkdirSync(join(hfHome, 'hub', 'models--Lykon--dreamshaper-8', 'snapshots'), { recursive: true });
  writeFileSync(script, '# local worker\n');
  writeFileSync(join(modelDir, 'model_index.json'), '{}');
  const calls = [];
  const child = new EventEmitter();
  child.stdout = null; child.stderr = null;
  child.kill = () => { child.emit('close', null); return true; };
  let appendEvent;
  const worker = new LocalImageWorker({
    VM_AI_IMAGE_PYTHON: process.execPath,
    VM_AI_IMAGE_SCRIPT: script,
    VM_AI_IMAGE_MODEL_DIR: modelDir,
    VM_AI_IMAGE_WORK_DIR: dir,
    HF_HOME: hfHome,
  }, {
    workDir: dir,
    spawnFn: (_cmd, args) => {
      calls.push(args);
      const events = args[args.indexOf('--events') + 1];
      const output = args[args.indexOf('--output') + 1];
      appendEvent = data => writeFileSync(events, JSON.stringify(data) + '\n', { flag: 'a' });
      appendEvent({ stage: 'loading', percent: 3, detail: 'Loading' });
      writeFileSync(events, '\n', { flag: 'a' });
      child.finish = () => { writeFileSync(output, Buffer.from('PNG_PREVIEW_BYTES')); child.emit('close', 0); };
      return child;
    },
  });
  const ai = new AiAssistant({}, { localImage: worker });
  assert.deepEqual(ai.status.imageModels.map(m => m.id), ['z-image-turbo', 'dreamshaper-8']);
  assert.ok(ai.status.imageRatios.some(r => r.id === '4:1'));
  await assert.rejects(() => ai.image(10, 'start', { prompt: 'x', model: 'unknown' }), /Unknown image model/);
  await assert.rejects(() => ai.image(10, 'start', { prompt: 'x', ratio: '9:9' }), /Unknown image ratio/);
  await assert.rejects(() => ai.image(10, 'start', { prompt: 'x', model: 'realistic-v6' }), /not installed/);
  const start = JSON.parse((await ai.image(10, 'start', { prompt: 'a red cube', model: 'dreamshaper-8', ratio: '16:9' })).body.toString());
  assert.equal(start.model, 'dreamshaper-8');
  assert.equal(start.modelLabel, 'DreamShaper 8');
  assert.equal(calls[0][calls[0].indexOf('--model') + 1], 'Lykon/dreamshaper-8');
  assert.equal(calls[0][calls[0].indexOf('--ratio') + 1], '16:9');
  assert.equal(calls[0][calls[0].indexOf('--steps') + 1], '28');
  appendEvent({ stage: 'base', percent: 42, detail: 'Refining image 4/9' });
  let status = JSON.parse((await ai.image(10, 'status', {})).body.toString());
  assert.equal(status.status, 'running');
  assert.equal(status.percent, 42);
  appendEvent({ stage: 'base', percent: 78, detail: 'Refining image 7/9' });
  status = JSON.parse((await ai.image(10, 'status', {})).body.toString());
  assert.equal(status.percent, 78);
  child.finish();
  status = JSON.parse((await ai.image(10, 'status', {})).body.toString());
  assert.equal(status.status, 'done');
  assert.equal(status.percent, 100);
  await rm(dir, { recursive: true, force: true });
});
