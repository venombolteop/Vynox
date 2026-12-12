import assert from 'node:assert/strict';
import test from 'node:test';
import { createMusicHandler } from '../dist/bot/handlers/music.js';
import { PlaybackAdmissions } from '../dist/playback/admission.js';
import { downloadTelegram, isTelegramPostInput, parseTelegramAudioLink, telegramLinkTrack } from '../dist/media/platforms/telegram.js';

const example = 'https://t.me/FixtureMediaArchive_qa/552208';
const peer = { _: 'inputPeerChannel', channelId: 6789 };
const chat = { id: -1000000006789, type: 'chat', username: 'FixtureMediaArchive_qa', inputPeer: peer };
const audio = { type: 'audio', raw: { id: 900n }, fileSize: 1024, duration: 261, title: 'Fixture Song', performer: 'Fixture Artist' };
const post = { id: 552208, chat, media: audio, canBeForwarded: true };
function fixture() {
  const state = { peer, post, read: 0, resolved: 0, downloaded: 0 };
  return { state, tg: {
    async resolvePeer(name, force) {
      assert.equal(name, '@fixturemediaarchive_qa');
      assert.equal(force, true);
      state.resolved++;
      return state.peer;
    },
    async getMessages(input, ids) {
      assert.equal(input, state.peer);
      assert.deepEqual(ids, [552208]);
      state.read++;
      return [state.post];
    },
    async *downloadAsIterable(media) {
      assert.equal(media, audio);
      state.downloaded++;
      yield Buffer.from('audio');
    },
  } };
}

test('Telegram link parsing accepts exact public posts and topic links, not private or ambiguous targets', async () => {
  for (const link of [example, example + '?single', example + '?thread=123', 'https://t.me/FixtureMediaArchive_qa/123/552208']) {
    assert.equal(isTelegramPostInput(link), true);
    assert.deepEqual(parseTelegramAudioLink(link), { username: 'fixturemediaarchive_qa', message: 552208 });
  }
  for (const link of ['https://t.me/c/123/456', 'https://t.me/+invite', 'https://t.me/FixtureMediaArchive_qa/2147483648',
    'https://t.me/FixtureMediaArchive_qa/0', example + '?comment=3', example + '?single&single', example + '#comment',
    'https://t.me.evil.test/FixtureMediaArchive_qa/552208', 'https://me@t.me/FixtureMediaArchive_qa/552208', 'https://t.me:443/FixtureMediaArchive_qa/552208']) {
    assert.equal(parseTelegramAudioLink(link), undefined);
    await assert.rejects(telegramLinkTrack({ resolvePeer: () => assert.fail('invalid URL must not resolve') }, link), /public Telegram audio post link/);
  }
});

test('/play admits the linked Telegram attachment, never a YouTube search or media API lookup', async () => {
  const { tg, state } = fixture();
  const destination = { id: -10009999, inputPeer: { _: 'inputPeerChannel', channelId: 9999 } };
  const actor = { id: 42 };
  const additions = [];
  const handler = createMusicHandler({
    tg, assistant: { online: true }, updater: { waiting: async () => false }, updates: { requesting: false },
    settings: { mode: () => 'open' }, blocked: () => false, busy: new Set(), admissions: new PlaybackAdmissions(),
    emoji: {}, rooms: { view: () => ({}) }, editPanel: async () => ({ id: 2 }), updatePanel: () => {},
    playerCard: () => 'card', shutdown: new AbortController(),
    mediaState: { current: { playRequest: () => assert.fail('not a YouTube query') } },
    async add(groupId, sender, tracks, log, trace) {
      assert.equal(groupId, destination.id);
      assert.equal(sender, actor);
      assert.equal(log, true);
      assert.equal(trace.source, 'Telegram audio post');
      additions.push(...tracks);
      return {};
    },
  });
  await handler({ id: 10, chat: destination, text: '/play ' + example, raw: {} }, destination, actor,
    'play', example, async () => ({ id: 2 }));
  assert.equal(additions.length, 1);
  const [track] = additions;
  assert.equal(track.title, 'Fixture Song');
  assert.deepEqual(track.telegram, { chat: chat.id, message: 552208, publicUsername: 'fixturemediaarchive_qa' });
  assert.equal(state.downloaded, 0);
  assert.equal((await Array.fromAsync(downloadTelegram(tg, track)))[0].toString(), 'audio');
  assert.equal(state.resolved, 2);
});

test('missing, wrong, protected, expired, oversize or unsupported public posts stay unplayable', async () => {
  const { tg, state } = fixture();
  for (const value of [null, { ...post, id: 123 }, { ...post, canBeForwarded: false }, { ...post, ttlPeriod: 12 },
    { ...post, chat: { ...chat, hasContentProtection: true } }, { ...post, chat: { ...chat, username: null } },
    { ...post, chat: { ...chat, isRestricted: true } }, { ...post, media: { ...audio, type: 'video' } },
    { ...post, media: { ...audio, fileSize: 64 * 1024 * 1024 + 1 } }, { ...post, media: { ...audio, duration: 721 } }]) {
    state.post = value;
    await assert.rejects(telegramLinkTrack(tg, example), /public post the bot can open/);
  }
  state.peer = { _: 'inputPeerUser', userId: 45 };
  const reads = state.read;
  await assert.rejects(telegramLinkTrack(tg, example), /public post/);
  assert.equal(state.read, reads);
  assert.equal(state.downloaded, 0);
});

test('queued audio is not fetched from a private, renamed, or replaced source', async () => {
  const { tg, state } = fixture();
  const track = await telegramLinkTrack(tg, example);
  for (const replacement of [{ ...post, chat: { ...chat, username: null } },
    { ...post, media: { ...audio, raw: { id: 901n } } },
    { ...post, chat: { ...chat, id: -1000000009876 } }]) {
    state.post = replacement;
    await assert.rejects(Array.fromAsync(downloadTelegram(tg, track)), /changed or is unavailable/);
  }
  const denied = new Error('CHANNEL_PRIVATE');
  await assert.rejects(telegramLinkTrack({ ...tg, resolvePeer: async () => { throw denied; } }, example),
    error => error.cause === denied && !error.message.includes('CHANNEL_PRIVATE'));
  assert.equal(state.downloaded, 0);
});

test('cancelling public-post preparation after peer resolution avoids looking up the message', async () => {
  const controller = new AbortController();
  await assert.rejects(telegramLinkTrack({
    async resolvePeer() { controller.abort(new Error('cancelled')); return peer; },
    getMessages() { assert.fail('aborted lookup must not start another RPC'); },
  }, example, controller.signal), /cancelled/);
});
