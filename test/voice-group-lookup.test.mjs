import test from 'node:test';
import assert from 'node:assert/strict';
import { TelegramVoice } from '../dist/voice/telegram.js';

const chat = -1001234567890;
const peer = { _: 'inputPeerChannel', channelId: 1234567890, accessHash: 42n };
const call = { _: 'inputGroupCall', id: 1n, accessHash: 2n };
const track = { source: 'sample', id: 'sample', title: 'Test' };
const exact = { id: chat, inputPeer: peer, full: { call } };
const found = new Error('lookup succeeded before media preparation');

const voiceWith = (assistant, hint) => new TelegramVoice(assistant, {
  async audio() { throw found; },
}, () => assert.fail('lookup tests must not start native transport'), hint);
const start = voice => voice.start(chat, track, () => {});
const succeeded = voice => assert.rejects(start(voice), err => err === found);

test('retries exact voice lookup once, caches the verified input peer, and clears it on departure', async () => {
  const seen = [];
  const voice = voiceWith({
    async getFullChat(candidate) {
      seen.push(candidate);
      if (seen.length === 1) throw new Error('transient lookup failure');
      return exact;
    },
  });
  await succeeded(voice);
  await succeeded(voice);
  voice.invalidateGroup(chat);
  await succeeded(voice);
  assert.deepEqual(seen, [chat, chat, peer, chat]);
});

test('scans beyond 80 dialogs, includes archived chats, and verifies the found peer again', async () => {
  const seen = [];
  const voice = voiceWith({
    async getFullChat(candidate) {
      seen.push(candidate);
      if (candidate === chat) throw new Error('numeric peer not resolved');
      return exact;
    },
    async *iterDialogs(options) {
      assert.equal(options.archived, 'keep');
      assert.ok(options.limit > 110);
      for (let i = 0; i < 110; i++) yield { peer: { type: 'chat', id: -i } };
      yield { peer: { type: 'chat', id: chat, inputPeer: peer } };
      assert.fail('must stop after the exact dialog');
    },
  });
  await succeeded(voice);
  assert.deepEqual(seen, [chat, chat, peer]);
});

test('rejects a mismatched dialog result and does not cache its peer', async () => {
  const seen = [];
  const voice = voiceWith({
    async getFullChat(candidate) {
      seen.push(candidate);
      return { ...exact, id: chat - 1 };
    },
    async *iterDialogs() { yield { peer: { type: 'chat', id: chat, inputPeer: peer } }; },
  });
  for (let i = 0; i < 2; i++) await assert.rejects(start(voice), /Open Voice Chat/);
  assert.deepEqual(seen, [chat, chat, peer, chat, chat, peer]);
});

test('leaving during lookup prevents a stale read from repopulating the verified peer', async () => {
  const late = Promise.withResolvers();
  const seen = [];
  const voice = voiceWith({
    async getFullChat(candidate) {
      seen.push(candidate);
      return seen.length === 1 ? late.promise : exact;
    },
  });
  const pending = assert.rejects(start(voice), /Open Voice Chat/);
  voice.invalidateGroup(chat);
  late.resolve(exact);
  await pending;
  await succeeded(voice);
  assert.deepEqual(seen, [chat, chat]);
});
