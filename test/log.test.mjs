import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import assert from 'node:assert/strict';

import { native } from '../dist/voice/engine.js';

const run = promisify(execFile);
const output = (program, values = {}) => run(process.execPath, ['--input-type=module', '-e', program],
  { cwd: new URL('../', import.meta.url), env: { PATH: process.env.PATH, ...values }, timeout: 12_000 });
const lines = stream => stream.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));

test('host logs honor levels, preserve the installed mtcute RPC codes and redact credentials and paths', async () => {
  const { stdout, stderr } = await output(`
    import { tl } from '@mtcute/node';
    import { inLogChat, log, logFailure, safeError } from './dist/log.js';
    log('debug', 'bot', 'not visible');
    log('info', 'bot', 'started');
    const rpc = tl.RpcError.fromTl({errorCode: 420, errorMessage: 'FLOOD_WAIT_27'});
    await inLogChat(-1005, async () => {
      await Promise.resolve();
      logFailure('voice', 'join failed', rpc);
      logFailure('playback', 'outer handler', new Error('generic', {cause: rpc}));
      const e = Object.assign(new Error('Command failed: ffmpeg ' + process.env.VM_BOT_TOKEN), {
        cmd: 'irrelevant', code: 1,
        stderr: 'Invalid data in ' + process.env.VM_STATE_DIR + '/session/cache\\n' +
          'key=' + process.env.VM_MEDIA_KEY + '\\n' +
          'Cookie: SID=cookie-value; X=another-cookie\\n' +
          'session string: printed-test-session\\n' +
          'https://remote-user:remote-pass@example.com/download?api_key=url-secret'
      });
      e.stack = 'Error header\\n    at prepare (file:///opt/app/dist/media/provider.js:52:10)';
      logFailure('media', 'decode failed', e);
      log('warn', 'test', 'Netscape row: .example.com\\tTRUE\\t/\\tTRUE\\t0\\tSID\\trow-value');
      log('warn', 'test', 'authorization: Bearer header-value');
      log('warn', 'test', 'accidental token 987654321:AAHeqQwErTyUiOpNmBvCxZxQwErty');
      if (safeError(new Error('x'.repeat(600)), false).message.length > 500) throw new Error('oversize');
    });
  `, { VM_STATE_DIR: '/var/lib/venom-private state', VM_BOT_TOKEN: '11111111:fake-token-do-not-log',
    VM_MEDIA_KEY: 'tiny-secret', VM_LOG_LEVEL: 'info' });
  assert.deepEqual(lines(stdout).map(l => l.msg), ['started']);
  const logs = lines(stderr);
  assert.equal(logs.length, 5);
  const [join, decode] = logs;
  assert.equal(join.chatId, -1005);
  assert.equal(join.err.code, 'FLOOD_WAIT_27');
  assert.equal(join.err.message, 'FLOOD_WAIT_27');
  assert.equal(join.scope, 'voice');
  assert.ok(!Number.isNaN(Date.parse(join.ts)));
  assert.equal(decode.err.code, '1');
  assert.match(decode.err.message, /Invalid data in \[state-path\]/);
  assert.match(decode.err.stack, /provider\.js:52:10/);
  assert.doesNotMatch(stderr, /fake-token|tiny-secret|venom-private|\/session\/cache|cookie-value|another-cookie|printed-test-session|remote-pass|url-secret|row-value|header-value|AAHeqQw/);
});

test('worker stderr is redacted, the worker receives only the configured level, and IPC keeps op and cause', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-log-worker-'));
  try {
    const worker = join(dir, 'fixture.mjs');
    await writeFile(worker, `
      process.send({ kind: 'native-enums', values: ${JSON.stringify(native)} });
      process.on('message', ({ id, op }) => {
        if (op === 'createCall') {
          process.stderr.write('ERROR native level=' + process.env.VM_NTGCALLS_LOG + ' env-secret=');
          setImmediate(() => process.stderr.write('mock-secret\\n'));
          process.send({ kind: 'answer', id, ok: false, error: {
            name: 'EngineError', code: 'EVOICE', message: 'native create failed'
          }});
        } else process.disconnect();
      });
    `);
    const { stdout, stderr } = await output(`
      import assert from 'node:assert/strict';
      import { pathToFileURL } from 'node:url';
      import { isolatedEngine } from './dist/voice/engine.js';
      import { nativeLogLevel } from './dist/voice/log-config.js';
      assert.equal(nativeLogLevel(''), 'ERROR');
      assert.equal(nativeLogLevel('bogus'), 'ERROR');
      const engine = isolatedEngine(-1007, pathToFileURL(process.env.FIXTURE));
      await assert.rejects(engine.createCall(-1007n), e =>
        e.name === 'EngineError' && e.code === 'EVOICE' && e.message === 'createCall: native create failed');
      await assert.rejects(engine.connect(-1007n, 'simulated answer', false), /connect: Native Voice Chat worker unavailable/);
      await engine.stop(-1007n);
      console.log('verified');
    `, { FIXTURE: worker, VM_NTGCALLS_LOG: 'debug', VM_MEDIA_KEY: 'mock-secret' });
    assert.equal(stdout.trim(), 'verified');
    const diagnostics = lines(stderr);
    assert.ok(diagnostics.some(l => l.scope === 'ntgcalls' && l.chatId === -1007 && /native level=DEBUG/.test(l.msg)));
    assert.ok(diagnostics.some(l => /IPC disconnected unexpectedly/.test(l.msg)), stderr);
    assert.ok(diagnostics.some(l => /Worker exited: code=.+signal=/.test(l.msg)), stderr);
    assert.doesNotMatch(stderr, /mock-secret/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('forced lookup, download, decode, join, connect and stream-end failure each exposes the failing stage', async () => {
  const { stderr } = await output(`
    import { Media } from './dist/media/provider.js';
    import { logMediaFailure } from './dist/media/failure.js';
    import { inLogChat } from './dist/log.js';
    import { TelegramVoice } from './dist/voice/telegram.js';
    import { native } from './dist/voice/engine.js';
    import { Rooms } from './dist/playback/rooms.js';
    const track = {source:'api', id:'7wtfhZwyrcc', title:'local test', requestedBy:1, label:'test'};
    const call = {_: 'inputGroupCall', id: 1n, accessHash: 2n};
    const noNetwork = async () => { throw Object.assign(new Error('Injected upstream outage'),{code:'ECONNRESET'}); };
    const look = new Media({mediaBase:'http://127.0.0.1:3200', ffmpeg:'/usr/bin/ffmpeg'}, noNetwork);
    try { await look.candidates('local test'); } catch(e) { logMediaFailure('Playback lookup failed', e, -101); }
    await inLogChat(-102, () => look.audio(track)).catch(() => {});
    const broken = new Media({mediaBase:'http://127.0.0.1:3200', ffmpeg:'/usr/bin/ffmpeg'},
      async () => new Response('not a media container', {headers:{'content-type':'audio/wav'}}));
    await inLogChat(-103, () => broken.audio(track)).catch(() => {});
    for (const [id, mode] of [[-104,'join'],[-105,'connect'],[-106,'stream']]) {
      let connection;
      const voice = new TelegramVoice({getFullChat:async () => ({id, full:{call}}), call:async ({_:op}) => {
        if (mode === 'join' && op === 'phone.joinGroupCall') throw {text:'GROUPCALL_FORBIDDEN'};
        // An unconfirmed cleanup prevents an automatic transport retry.
        if (op === 'phone.leaveGroupCall' && mode === 'connect') throw {text:'GROUPCALL_INVALID'};
        return {_: 'updates', updates:[{_:'updateGroupCallConnection', params:{data:'fake answer'}}]};
      }}, {audio:async () => ({path:'/tmp/fake-pcm', seconds:5, dispose:async () => {}})}, () => ({
        onConnectionChange(fn) { connection = fn; }, onStreamEnd() {},
        createCall:async () => '{"ssrc":39}', setStreamSources:async () => {}, stop:async () => {},
        connect:async (key) => {
          if (mode === 'connect') throw new Error('Injected connect failure');
          connection(key,{kind:native.kindNormal, state:native.connected});
        },
      }));
      const rooms = new Rooms(voice);
      await rooms.enqueue(id, track).catch(() => {});
      if (mode === 'stream') connection(BigInt(id),{kind:native.kindNormal, state:native.timedOut});
      await rooms.close();
    }
  `);
  const trace = lines(stderr);
  const requireLine = (id, stage, cause) => {
    const matched = trace.filter(l => l.chatId === id && stage.test(l.msg));
    assert.equal(matched.length, 1, stderr);
    assert.match(matched[0].err.message, cause);
  };
  requireLine(-101, /lookup failed/, /Injected upstream outage/);
  requireLine(-102, /download failed/, /Injected upstream outage/);
  requireLine(-103, /decode failed/, /Invalid data|Invalid argument|Error opening/i);
  requireLine(-104, /join failed/, /GROUPCALL_FORBIDDEN/);
  requireLine(-105, /transport failed/, /Injected connect failure/);
  requireLine(-106, /stream interrupted/, /TIMEOUT/);
  assert.ok(!trace.some(l => /Playback startup failed/.test(l.msg)), stderr);
});
