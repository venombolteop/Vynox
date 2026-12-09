import test from 'node:test';
import assert from 'node:assert/strict';
import { ConnectionKind, ConnectionState, MediaSource, StreamDevice, StreamType } from 'ntgcalls';
import { sourceId, TelegramVoice } from '../dist/voice/telegram.js';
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
  assert.deepEqual(calls, [['phone.joinGroupCall','inputPeerSelf'], ['connect',id,'server answer',false],
    ['file','/tmp/test-audio.pcm'], ['stop',id], ['phone.leaveGroupCall',-1], ['dispose']]);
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
