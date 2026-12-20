import test from 'node:test';
import { tl } from '@mtcute/node';
import assert from 'node:assert/strict';
import { ConnectionKind, ConnectionState, MediaSource, StreamDevice, StreamType } from 'ntgcalls';
import { sourceId, TelegramVoice } from '../dist/voice/telegram.js';
import { Rooms } from '../dist/playback/rooms.js';
const chat = -1001234567890, id = BigInt(chat);
const call = { _: 'inputGroupCall', id: 1n, accessHash: 2n };
const track = { source: 'sample', id: 'sample', title: 'Test' };
test('bridge forwards NTgCalls payload, applies Telegram answer and plays local PCM; leaves only the assistant', async () => {
  const calls = [];
  let onConnection, onEnd;
  const engine = {
    onConnectionChange: fn => { onConnection = fn; }, onStreamEnd: fn => { onEnd = fn; },
    createCall: async () => '{"ssrc":4294967295}',
    connect: async (key, payload, presentation) => { calls.push(['connect', key, payload, presentation]); onConnection(key, { state: ConnectionState.CONNECTED, kind: ConnectionKind.NORMAL }); },
    setStreamSources: async (_key, _mode, source) => { assert.equal(source.microphone.mediaSource, MediaSource.FILE); calls.push(['file', source.microphone.input]); },
    stop: async key => { calls.push(['stop', key]); }, pause: async () => true, resume: async () => true,
  };
  const assistant = { getFullChat: async () => ({ id: chat, full: { call } }), call: async req => {
    calls.push([req._, req._ === 'phone.joinGroupCall' ? req.joinAs._ : req.source]);
    return { _: 'updates', updates: [{ _: 'updateGroupCallConnection', params: { data: 'server answer' } }] };
  } };
  const supply = { audio: async () => ({ path: '/tmp/test-audio.pcm', seconds: 4, dispose: async () => { calls.push(['dispose']); } }) };
  const voice = new TelegramVoice(assistant, supply, () => engine);
  const outcomes = [];
  assert.equal(await voice.start(chat, track, failed => outcomes.push(failed)), 4);
  onEnd(id, StreamType.VIDEO, StreamDevice.CAMERA);
  onEnd(id, StreamType.AUDIO, StreamDevice.MICROPHONE);
  onEnd(id, StreamType.AUDIO, StreamDevice.MICROPHONE);
  assert.deepEqual(outcomes, [false]);
  assert.equal(await voice.pause(chat), true);
  await voice.stop(chat);
  assert.deepEqual(calls, [['file','/tmp/test-audio.pcm'], ['phone.joinGroupCall','inputPeerSelf'], ['connect',id,'server answer',false], ['stop',id], ['phone.leaveGroupCall',-1], ['dispose']]);
});
test('bridge denies undefined or mismatched calls without creating native state', async () => {
  for (const full of [{ id: chat + 1, full: { call } }, { id: chat, full: {} }]) {
    const bridge = new TelegramVoice({ getFullChat: async () => full }, { audio: async () => assert.fail('no decode') },
      () => assert.fail('no engine'));
    await assert.rejects(bridge.start(chat, track, () => {}), /Open Voice Chat/);
  }
});
test('ssrc conversion enforces Telegram signed int representation without accepting invalid payload', () => {
  assert.equal(sourceId('{"ssrc":2147483648}'), -2147483648);
  for (const input of ['{}','{"ssrc":0}','{"ssrc":4294967296}','{"ssrc":"1"}']) assert.throws(() => sourceId(input));
});
test('an explicit assistant mute is reported and the attempted join is released', async () => {
  const events = [];
  const assistant = { getFullChat: async () => ({ id: chat, full: { call } }), call: async req => {
    events.push(req._);
    if (req._ === 'phone.joinGroupCall') return { _: 'updates', updates: [{
      _: 'updateGroupCallParticipants',
      participants: [{ self: true, muted: true, canSelfUnmute: false }],
    }] };
    return { _: 'updates', updates: [] };
  } };
  const voice = new TelegramVoice(assistant, {
    audio: async () => ({ path: '/tmp/audio.pcm', seconds: 4, dispose: async () => { events.push('dispose'); } }),
  }, () => ({
    onConnectionChange() {}, onStreamEnd() {}, createCall: async () => '{"ssrc":39}', setStreamSources: async () => {},
    connect: async () => assert.fail('a muted assistant must not connect'),
    stop: async () => { events.push('stop'); },
  }));
  await assert.rejects(voice.start(chat, track, () => assert.fail('failed start cannot report playback')),
    /muted by the group/);
  assert.deepEqual(events.filter(x => x === 'phone.joinGroupCall' || x === 'phone.leaveGroupCall'),
    ['phone.joinGroupCall', 'phone.leaveGroupCall']);
  assert.ok(events.includes('dispose'));
});

test('ambiguous join failure only leaves the attempted source and releases the prepared media', async () => {
  const events = [];
  const assistant = { getFullChat: async () => ({ id: chat, full: { call } }), call: async req => {
    events.push(req);
    if (req._ === 'phone.joinGroupCall') throw new Error('request outcome unknown');
    return { _: 'updates', updates: [] };
  } };
  const voice = new TelegramVoice(assistant, {
    audio: async () => ({ path: '/tmp/audio.pcm', seconds: 4, dispose: async () => { events.push('dispose'); } }),
  }, () => ({
    onConnectionChange() {}, onStreamEnd() {}, createCall: async () => '{"ssrc":39}', setStreamSources: async () => {},
    stop: async () => { events.push('stop'); },
  }));
  await assert.rejects(voice.start(chat, track, () => assert.fail('failed start cannot report playback')), /connection failed/);
  assert.equal(events.filter(x => x?._ === 'phone.joinGroupCall').length, 1);
  assert.deepEqual(events.find(x => x?._ === 'phone.leaveGroupCall'), { _: 'phone.leaveGroupCall', call, source: 39 });
  assert.ok(events.includes('dispose'));
});

test('a confirmed departure aborts media preparation before native join and disposes late output', async () => {
  const controller = new AbortController();
  const late = Promise.withResolvers();
  const preparing = Promise.withResolvers();
  let disposed = false;
  const bridge = new TelegramVoice({
    getFullChat: async () => ({ id: chat, full: { call } }),
    call: async () => assert.fail('must not attempt a Telegram join'),
  }, {
    async audio(_track, _offset, _clip, signal) {
      assert.equal(signal, controller.signal);
      preparing.resolve();
      await late.promise;
      return { path: '/tmp/late.pcm', seconds: 4, dispose: async () => { disposed = true; } };
    },
  }, () => assert.fail('must not create native engine'));
  const outcome = assert.rejects(bridge.start(chat, track, () => {}, 0, undefined, controller.signal), /cancelled/);
  await preparing.promise;
  controller.abort(new Error('Playback preparation was cancelled.'));
  late.resolve();
  await outcome;
  assert.ok(disposed);
});

function retryFixture({ outcomes, leaveFails = false, replacement = false }) {
  const events = [];
  let workers = 0, lookups = 0, joins = 0;
  const voice = new TelegramVoice({
    getFullChat: async () => ({ id: chat, full: { call: replacement && ++lookups > 1 ? { ...call, id: 9n } : call } }),
    call: async req => {
      if (req._ === 'phone.leaveGroupCall') {
        events.push(['leave', req.source]);
        if (leaveFails) throw new Error('leave unknown');
        return { _: 'updates', updates: [] };
      }
      assert.equal(req._, 'phone.joinGroupCall');
      assert.equal(req.call.id, call.id);
      events.push(['join', JSON.parse(req.params.data).ssrc]);
      const result = outcomes[joins++];
      if (typeof result === 'string' && /^FLOOD_WAIT_\d+$/.test(result))
        throw tl.RpcError.fromTl({ errorCode: 420, errorMessage: result });
      if (result === 'duplicate') throw { text: 'GROUPCALL_SSRC_DUPLICATE_MUCH' };
      if (result === 'denied') throw { text: 'CHAT_ADMIN_REQUIRED' };
      if (result === 'muted') return { _: 'updates', updates: [{ _: 'updateGroupCallParticipants',
        participants: [{ self: true, muted: true, canSelfUnmute: false }] }] };
      return { _: 'updates', updates: result === 'no-answer' ? [] : [{ _: 'updateGroupCallConnection', params: { data: result } }] };
    },
  }, {
    audio: async () => {
      events.push('prepare');
      return { path: '/tmp/test.pcm', seconds: 9, dispose: async () => { events.push('dispose'); } };
    },
  }, () => {
    const source = ++workers;
    let changed;
    return {
      onConnectionChange(fn) { changed = fn; }, onStreamEnd() {},
      async createCall() { return JSON.stringify({ ssrc: source }); },
      async setStreamSources() {},
      async connect(key, outcome) {
        changed(key, { kind: ConnectionKind.NORMAL, state: outcome === 'native-failure' ? ConnectionState.FAILED : ConnectionState.CONNECTED });
      },
      async stop() { events.push(['stop', source]); },
    };
  });
  return { events, voice };
}

test('a duplicate source retries the same call once with fresh native state and the same media', async () => {
  const { events, voice } = retryFixture({ outcomes: ['duplicate', 'ok'] });
  assert.equal(await voice.start(chat, track, () => assert.fail('no finish yet')), 9);
  await voice.stop(chat);
  assert.deepEqual(events, ['prepare', ['join', 1], ['stop', 1], ['join', 2], ['stop', 2], ['leave', 2], 'dispose']);
});

test('a failed transport retires only its source before rejoining; the room reports a single start', async () => {
  const { events, voice } = retryFixture({ outcomes: ['native-failure', 'ok'] });
  const observed = [];
  const rooms = new Rooms(voice);
  const view = await rooms.enqueueMany(chat, [{ ...track, requestedBy: 80, label: 'Test' }], event => observed.push(event.phase));
  assert.equal(view.current.id, track.id);
  assert.deepEqual(observed, ['started']);
  assert.deepEqual(events, ['prepare', ['join', 1], ['stop', 1], ['leave', 1], ['join', 2]]);
  await rooms.close();
});

test('failed retry is capped, and the room keeps the track available for manual reconnect', async () => {
  const { voice, events } = retryFixture({ outcomes: ['no-answer', 'native-failure', 'ok'] });
  const rooms = new Rooms(voice);
  const observed = [];
  await assert.rejects(rooms.enqueueMany(chat, [{ ...track, requestedBy: 80, label: 'Test' }], e => observed.push(e.cause)),
    /after an automatic retry/);
  assert.deepEqual(observed, ['call-retry-exhausted']);
  assert.equal(rooms.view(chat).interrupted.id, track.id);
  assert.equal(events.filter(e => Array.isArray(e) && e[0] === 'join').length, 2);
  assert.equal(events.filter(e => e === 'dispose').length, 1);
  await rooms.close();
});

test('uncertain cleanup, a changed call, mute and rejection do not trigger another join', async () => {
  for (const [configuration, reason] of [
    [{ outcomes: ['native-failure'], leaveFails: true }, 'call-native-failed'],
    [{ outcomes: ['no-answer'], replacement: true }, 'call-not-available'],
    [{ outcomes: ['muted'] }, 'call-muted'],
    [{ outcomes: ['denied'] }, 'call-connection-failed'],
  ]) {
    const { voice, events } = retryFixture(configuration);
    await assert.rejects(voice.start(chat, track, () => assert.fail('not started')), error => error.reason === reason);
    assert.equal(events.filter(e => Array.isArray(e) && e[0] === 'join').length, 1);
    assert.equal(events.filter(e => e === 'dispose').length, 1);
  }
});

test('cancellation after the first attempt prevents automatic rejoining', async () => {
  const { voice, events } = retryFixture({ outcomes: ['duplicate', 'ok'] });
  const c = new AbortController();
  const timer = setTimeout(() => c.abort(new Error('cancelled')), 30);
  try {
    await assert.rejects(voice.start(chat, track, () => {}, 0, undefined, c.signal), /abort|cancel/i);
    assert.deepEqual(events, ['prepare', ['join', 1], ['stop', 1], 'dispose']);
  } finally { clearTimeout(timer); }
});

test('an EOF before the startup handshake finishes cannot leave the room stuck playing', async () => {
  const events = [];
  let workers = 0;
  const bridge = new TelegramVoice({
    getFullChat: async () => ({ id: chat, full: { call } }),
    call: async req => {
      if (req._ === 'phone.leaveGroupCall') events.push(req.source);
      return { _: 'updates', updates: [{ _: 'updateGroupCallConnection', params: { data: 'answer' } }] };
    },
  }, { audio: async () => ({ path: '/tmp/test.pcm', seconds: 1, dispose: async () => {} }) }, () => {
    let connection, ended;
    const source = ++workers;
    return {
      onConnectionChange(fn) { connection = fn; }, onStreamEnd(fn) { ended = fn; },
      async createCall() { return JSON.stringify({ ssrc: source }); }, async setStreamSources() {}, async stop() {},
      async connect(key) {
        connection(key, { kind: ConnectionKind.NORMAL, state: ConnectionState.CONNECTED });
        ended(key, StreamType.AUDIO, StreamDevice.MICROPHONE);
      },
    };
  });
  const rooms = new Rooms(bridge);
  await assert.rejects(rooms.enqueue(chat, { ...track, requestedBy: 42, label: 'Test' }), /automatic retry/);
  assert.equal(rooms.view(chat).current, undefined);
  assert.deepEqual(events, [1, 2]);
  await rooms.close();
});

test('a confirmed idle voice chat returns without scanning dialogs or preparing media', async () => {
  const seen = [];
  const assistant = {
    async getFullChat(peer) { seen.push(peer); return { id: chat, full: { _: 'channelFull' } }; },
    async *iterDialogs() { assert.fail('a known idle chat must not scan dialogs'); },
  };
  const timings = [];
  const voice = new TelegramVoice(assistant, { audio: async () => assert.fail('no decode') },
    () => assert.fail('no engine'), () => '@fixture');
  await assert.rejects(voice.start(chat, track, () => {}, 0, undefined, undefined,
    (stage, elapsed) => timings.push([stage, elapsed])), /Open Voice Chat/);
  assert.deepEqual(seen, [chat]);
  assert.equal(timings[0][0], 'call-lookup');
  assert.ok(timings[0][1] >= 0);
});


test('FLOOD_WAIT_3 is a confirmed rejection; waits three seconds then rejoins once without downloading again', async () => {
  const { voice, events } = retryFixture({ outcomes: ['FLOOD_WAIT_3', 'ok'] });
  const started = performance.now();
  assert.equal(await voice.start(chat, track, () => {}), 9);
  assert.ok(performance.now() - started >= 3000);
  assert.deepEqual(events, ['prepare', ['join', 1], ['stop', 1], ['join', 2]]);
  await voice.stop(chat);
});

test('flood retry is cancellable and cannot join a replacement call', async () => {
  const controller = new AbortController();
  const cancelled = retryFixture({ outcomes: ['FLOOD_WAIT_3', 'ok'] });
  const cancelAt = setTimeout(() => controller.abort(), 50);
  try {
    await assert.rejects(cancelled.voice.start(chat, track, () => {}, 0, undefined, controller.signal), { name: 'AbortError' });
    assert.deepEqual(cancelled.events, ['prepare', ['join', 1], ['stop', 1], 'dispose']);
  } finally { clearTimeout(cancelAt); }
  const replaced = retryFixture({ outcomes: ['FLOOD_WAIT_1', 'ok'], replacement: true });
  await assert.rejects(replaced.voice.start(chat, track, () => {}), { reason: 'call-not-available' });
  assert.deepEqual(replaced.events, ['prepare', ['join', 1], ['stop', 1], 'dispose']);
});

test('a second or long flood wait reports rate-limit and does not trigger another join', async () => {
  for (const [outcomes, count] of [[['FLOOD_WAIT_1','FLOOD_WAIT_3','ok'],2],[['FLOOD_WAIT_120','ok'],1]]) {
    const { voice, events } = retryFixture({ outcomes });
    await assert.rejects(voice.start(chat, track, () => {}), { reason: 'call-rate-limited', message: /Telegram rate-limited/ });
    assert.equal(events.filter(e => Array.isArray(e) && e[0] === 'join').length, count);
    assert.ok(events.every(e => e[0] !== 'leave'));
    if (count === 1) {
      await assert.rejects(voice.start(chat, track, () => {}), { reason: 'call-rate-limited' });
      assert.equal(events.filter(e => Array.isArray(e) && e[0] === 'join').length, 1);
    }
  }
});
