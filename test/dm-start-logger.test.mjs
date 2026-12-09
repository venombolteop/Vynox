import test from 'node:test';
import assert from 'node:assert/strict';
import { DmStartLogger, dmStartCard } from '../dist/modules/logger/dm-start.js';
import { chatConfig } from '../dist/config/scope.js';

const destination = -10042;
const peer = { _: 'inputPeerChannel', channelId: 42, accessHash: 0n };
const user = { id: 42, displayName: 'A <&> ❤️', username: 'aarav_42', isPremium: true, isMin: false,
  language: 'hi-IN', inputPeer: { _: 'inputPeerUser', userId: 42, accessHash: 0n } };
const profilePhoto = {
  inputPhoto: { _: 'inputPhoto', id: 8n, accessHash: 9n, fileReference: new Uint8Array([1]) },
  raw: { dcId: 2, id: 8n, accessHash: 9n, fileReference: new Uint8Array([1]) },
};
const event = { user, at: 1796799379000, withArgument: true };
function setup() {
  const calls = { rich: [], media: [], lookups: [], downloads: [] };
  const state = { public: false, protected: false, wrongId: false, abortSend: false, photo: profilePhoto, publicPhoto: null, changedAfterCard: false };
  const tg = {
    async getFullChat(id) {
      assert.equal(id, destination);
      return { id: destination, inputPeer: peer, isMember: true, chatType: 'supergroup', full: {}, raw: {},
        username: (state.public || (state.changedAfterCard && calls.rich.length)) ? 'public_preview' : null };
    },
    async sendRichMessage(peer, input) {
      calls.rich.push({ peer, ...input });
      if (state.abortSend) throw new Error('timeout');
      return { id: calls.rich.length + 9 };
    },
    async sendText() { throw new Error('Unexpected fallback'); },
    async getFullUser(input) {
      calls.lookups.push(input);
      return { ...user, id: state.wrongId ? 43 : 42, realPhoto: state.photo, publicPhoto: state.publicPhoto, contentProtectionIncoming: state.protected };
    },
    async downloadAsBuffer(loc, opts) {
      calls.downloads.push({ loc, opts });
      return Buffer.from('0000ftypmp42');
    },
    async sendMedia(peer, media, input) { calls.media.push({ peer, media, ...input }); return { id: 56 }; },
  };
  const logger = new DmStartLogger(tg, destination, {}, new AbortController().signal, () => '123456789');
  return { logger, state, calls };
}

test('DM start cards preserve identity, escape input, show a native time quote and omit payload', () => {
  const card = dmStartCard({ ...event, rawPayload: 'DO_NOT_PRINT' }, {}, glyph => glyph === '❤️' ? '123456789' : undefined);
  assert.match(card, /tg:\/\/user\?id=42/);
  assert.match(card, /A &lt;&amp;&gt; <tg-emoji emoji-id="123456789">❤️/);
  assert.match(card, /t\.me\/aarav_42/);
  assert.match(card, /hi-IN/);
  assert.match(card, /<aside><i>[^<]*<tg-time unix="1796799379" format="wDT">/);
  assert.doesNotMatch(card, /DO_NOT_PRINT/);
  assert.equal(chatConfig({ VM_START_LOGGER: '0' }).logDmStarts, false);
});

test('repeat DM starts each send a protected card, with no media for a bot-visible primary photo', async () => {
  const { logger, calls } = setup();
  assert.match(logger.record(event), /Public Photo/);
  logger.record({ ...event, withArgument: false });
  await new Promise(setImmediate);
  assert.equal(calls.rich.length, 2);
  assert.ok(calls.rich.every(call => call.forbidForwards && call.peer === peer));
  assert.equal(calls.lookups.length, 2);
  assert.deepEqual(calls.downloads, []);
  assert.deepEqual(calls.media, []);
});

test('only the separately marked public photo is automatically attached as a protected spoiler', async () => {
  const { logger, calls, state } = setup();
  state.publicPhoto = { ...profilePhoto, inputPhoto: { ...profilePhoto.inputPhoto, id: 80n } };
  logger.record(event);
  await new Promise(setImmediate);
  assert.equal(calls.media.length, 1);
  assert.equal(calls.media[0].media.file.id.id, 80n);
  assert.equal(calls.media[0].media.file.spoiler, true);
  assert.equal(calls.media[0].replyTo, 10);
  assert.equal(calls.media[0].mustReply, true);
  assert.equal(calls.media[0].forbidForwards, true);
});

test('downloads an exact public Telegram video rendition within a byte budget and sends it behind a spoiler', async () => {
  const { logger, calls, state } = setup();
  state.publicPhoto = { ...profilePhoto, raw: { ...profilePhoto.raw, videoSizes: [{ _: 'videoSize', type: 'u', size: 12, w: 320, h: 320 }] } };
  logger.record(event);
  await new Promise(setImmediate);
  assert.equal(calls.downloads[0].loc.thumbSize, 'u');
  assert.equal(calls.media[0].media.type, 'video');
  assert.equal(calls.media[0].media.spoiler, true);
});

test('public logger, unconfirmed receipt, and protected profile never forward media', async () => {
  for (const field of ['public', 'protected', 'abortSend', 'wrongId', 'changedAfterCard']) {
    const { logger, calls, state } = setup();
    state[field] = true;
    state.publicPhoto = profilePhoto;
    logger.record(event);
    await new Promise(setImmediate);
    assert.equal(calls.media.length, 0);
    assert.equal(calls.downloads.length, 0);
    if (field === 'public') assert.equal(calls.rich.length, 0);
    if (field === 'abortSend') {
      assert.equal(calls.rich.length, 1);
      assert.equal(calls.lookups.length, 0);
    }
  }
});
