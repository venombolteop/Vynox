import test from 'node:test';
import assert from 'node:assert/strict';
import { createBotReplies, CommandDeliveryError } from '../dist/bot/replies.js';
import { createMusicHandler } from '../dist/bot/handlers/music.js';
import { PlaybackAdmissions } from '../dist/playback/admission.js';
import { isMusicGroup } from '../dist/config/scope.js';
import { Media } from '../dist/media/provider.js';

class MtMessageNotFoundError extends Error {}
const peer = { _: 'inputPeerChannel', channelId: 1, accessHash: 1n };
const gc = { id: -10001, type: 'chat', chatType: 'supergroup', inputPeer: peer };
const usage = 'Use /play <song>';
function incoming(chat, fields = {}) {
  return { id: 455, chat, text: '/play', raw: { _: 'message', message: '/play' },
    isOutgoing: false, isService: false, ...fields };
}
function fixture(error, shutdown = new AbortController()) {
  const sent = [], deleted = [];
  const { commandReply } = createBotReplies({
    cfg: { scope: { cleanCommands: true } }, commandArt: { take() {} },
    emoji: {}, emojiCount: 0, emojiFor: () => undefined, group: isMusicGroup, me: { id: 10 }, shutdown,
    tg: {
      getMessages: async () => [],
      sendRichMessage: async () => { throw error; },
      sendText: async (peer, text, options) => {
        sent.push({ peer, text, options });
        return { id: 458, chat: gc, isOutgoing: true };
      },
      deleteMessagesById: async (_, ids) => { deleted.push(...ids); },
    },
  });
  return { commandReply, sent, deleted };
}
const help = reply => reply('<h4>Play music</h4>', undefined, false, false, false, usage);

test('bare play help survives missing mtcute target in the same group without deleting its command', async () => {
  const { commandReply, sent, deleted } = fixture(new MtMessageNotFoundError());
  const response = commandReply(incoming(gc));
  const result = await help(response.reply);
  await response.finish();
  assert.equal(result.id, 458);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].peer, peer);
  assert.equal(sent[0].text, usage);
  assert.equal(sent[0].options.replyTo, undefined);
  assert.equal(sent[0].options.threadId, undefined);
  assert.deepEqual(deleted, []);
});

test('bare play usage is scoped to the verified forum topic', async () => {
  const { commandReply, sent } = fixture(new MtMessageNotFoundError());
  const chat = { ...gc, isForum: true };
  await help(commandReply(incoming(chat, { isTopicMessage: true, replyToMessage: { threadId: 90 } })).reply);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].options.threadId, 90);
  assert.equal(sent[0].options.replyTo, undefined);
});

test('unknown topic, ambiguous delivery, or non-help cards never send unanchored', async () => {
  const missing = fixture(new MtMessageNotFoundError());
  const forum = { ...gc, isForum: true };
  await assert.rejects(help(missing.commandReply(incoming(forum, { isTopicMessage: true })).reply), CommandDeliveryError);
  await assert.rejects(missing.commandReply(incoming(gc)).reply('<h4>Player</h4>'), CommandDeliveryError);
  assert.deepEqual(missing.sent, []);
  const timeout = fixture(new Error('transport timeout'));
  await assert.rejects(help(timeout.commandReply(incoming(gc)).reply), CommandDeliveryError);
  assert.deepEqual(timeout.sent, []);
});

test('a /vplay keyword can queue the sixth search result at exactly 3 hours, while /play retains the smaller pool', async () => {
  const calls = [], queued = [];
  const results = Array.from({ length: 5 }, (_, i) => ({ id: 'abcdefghij' + i, title: 'Example without known duration' }));
  results.push({ id: 'abcdefghij5', title: 'Example single', duration: 10800 });
  const media = new Media({ mediaBase: 'http://127.0.0.1:3200', ffmpeg: '/usr/bin/ffmpeg' }, async (url, init) => {
    assert.equal(url.pathname, '/v1/search');
    const { limit } = JSON.parse(init.body); calls.push(limit);
    return Response.json({ results: results.slice(0, limit) });
  });
  assert.equal((await media.candidates('Example single')).tracks.length, 5);
  const handle = createMusicHandler({
    add: async (_chat, _actor, tracks) => { queued.push(...tracks); return { current: undefined }; },
    admissions: new PlaybackAdmissions(), assistant: { online: true }, blocked: () => false,
    busy: new Set(), emoji: {}, mediaState: { current: media }, settings: { mode: () => 'open' },
    updater: { waiting: async () => false }, updates: { requesting: false }, shutdown: new AbortController(),
    rooms: { view: () => ({}) }, updatePanel() {}, editPanel: async () => ({}), playerCard: () => 'queued',
  });
  await handle(incoming(gc), gc, { id: 1 }, 'vplay', 'Example single', async () => ({ id: 12 }));
  assert.deepEqual(calls, [5, 15]);
  assert.deepEqual(queued.map(x => [x.id, x.seconds, x.video]), [['abcdefghij5', 10800, true]]);
});

test('bare play still returns usage when the assistant is offline or an update is pending', async () => {
  const handle = createMusicHandler({
    assistant: { online: false }, updates: { requesting: true }, emoji: {},
    updater: { waiting() { assert.fail('usage is read-only and does not need updater'); } },
  });
  const missing = fixture(new MtMessageNotFoundError());
  const msg = incoming(gc);
  const response = missing.commandReply(msg);
  await handle(msg, gc, { id: 1 }, 'play', '', response.reply);
  await response.finish();
  assert.equal(missing.sent.length, 1);
  assert.match(missing.sent[0].text, /Use \/play <song>/);
  assert.deepEqual(missing.deleted, []);
});
