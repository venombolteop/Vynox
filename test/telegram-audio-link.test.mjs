import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createMusicHandler } from '../dist/bot/handlers/music.js';
import { TelegramVoice } from '../dist/voice/telegram.js';
import { Media } from '../dist/media/provider.js';
import { openDecoder } from '../dist/media/ffmpeg-stream.js';
import { PlaybackAdmissions } from '../dist/playback/admission.js';
import { downloadTelegram, isTelegramPostInput, parseTelegramAudioLink, telegramLinkTrack } from '../dist/media/platforms/telegram.js';

const example = 'https://t.me/FixtureMediaArchive_qa/552208';
const peer = { _: 'inputPeerChannel', channelId: 6789 };
const chat = { id: -1000000006789, type: 'chat', chatType: 'supergroup', username: 'FixtureMediaArchive_qa', inputPeer: peer };
const audio = { type: 'audio', raw: { id: 900n }, fileSize: 1024, duration: 261, title: 'Fixture Song', performer: 'Fixture Artist' };
const post = { id: 552208, chat, media: audio, canBeForwarded: true };
function fixture() {
  const state = { peer, post, chat, read: 0, resolved: 0, downloaded: 0, bytes: Buffer.from('audio') };
  return { state, tg: {
    async resolvePeer(name, force) {
      assert.equal(name, '@fixturemediaarchive_qa');
      assert.equal(force, true);
      state.resolved++;
      return state.peer;
    },
    async getFullChat(input) { assert.equal(input, state.peer); return state.chat; },
    async getMessages(input, ids) {
      assert.equal(input, state.peer);
      assert.deepEqual(ids, [552208]);
      state.read++;
      return [state.post];
    },
    async *downloadAsIterable(media) {
      assert.equal(media, state.post.media);
      state.downloaded++;
      yield state.bytes;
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
    await assert.rejects(telegramLinkTrack({ resolvePeer: () => assert.fail('invalid URL must not resolve') }, link), /public Telegram post link/);
  }
});

test('/play admits the linked Telegram attachment, never a YouTube search or media API lookup', async () => {
  const { tg, state } = fixture();
  const destination = { id: -10009999, inputPeer: { _: 'inputPeerChannel', channelId: 9999 } };
  const actor = { id: 42 };
  const additions = [];
  const handler = createMusicHandler({
    tg: { resolvePeer: () => assert.fail('public media must not use the bot account'),
      getMessages: () => assert.fail('public media must not use the bot account') },
    assistant: { online: true, mediaClient: tg }, updater: { waiting: async () => false }, updates: { requesting: false },
    settings: { mode: () => 'open' }, blocked: () => false, busy: new Set(), admissions: new PlaybackAdmissions(),
    emoji: {}, rooms: { view: () => ({}) }, editPanel: async () => ({ id: 2 }), updatePanel: () => {},
    playerCard: () => 'card', shutdown: new AbortController(),
    mediaState: { current: { playRequest: () => assert.fail('not a YouTube query'), candidates: () => assert.fail('not a YouTube query') } },
    async add(groupId, sender, tracks, log, trace) {
      assert.equal(groupId, destination.id);
      assert.equal(sender, actor);
      assert.equal(log, true, 'both audio and video playback use the private logger');
      assert.ok(['Telegram audio post', 'Telegram video post'].includes(trace.source));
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

  state.post = { ...post, media: { ...audio, type: 'video', duration: 90, fileName: 'clip.mp4' } };
  const videoChat = { ...chat, chatType: 'channel' };
  state.chat = videoChat;
  state.post.chat = videoChat;
  await handler({ id: 11, chat: destination, text: '/vplay ' + example, raw: {} }, destination, actor,
    'vplay', example, async () => ({ id: 3 }));
  assert.equal(additions.length, 2);
  assert.equal(additions[1].title, 'clip.mp4');
  assert.equal(additions[1].video, true);
});

test('missing, wrong, protected, expired, oversize or unsupported public posts stay unplayable', async () => {
  const { tg, state } = fixture();
  for (const value of [null, { ...post, id: 123 }, { ...post, canBeForwarded: false }, { ...post, ttlPeriod: 12 },
    { ...post, chat: { ...chat, hasContentProtection: true } }, { ...post, chat: { ...chat, id: -1000000009999 } },
    { ...post, chat: { ...chat, isRestricted: true } }, { ...post, media: { ...audio, type: 'video', isAnimation: true } },
    { ...post, media: { ...audio, fileSize: 512 * 1024 * 1024 + 1 } }, { ...post, media: { ...audio, duration: 10801 } }]) {
    state.post = value;
    await assert.rejects(telegramLinkTrack(tg, example), /public Telegram post the assistant can open/);
  }
  state.peer = { _: 'inputPeerUser', userId: 45 };
  const reads = state.read;
  await assert.rejects(telegramLinkTrack(tg, example), /public Telegram post/);
  assert.equal(state.read, reads);
  assert.equal(state.downloaded, 0);
});

test('queued audio is not fetched from a private, renamed, or replaced source', async () => {
  const { tg, state } = fixture();
  const track = await telegramLinkTrack(tg, example);
  for (const replacement of [{ ...post, chat: { ...chat, id: -1000000009999 } },
    { ...post, media: { ...audio, raw: { id: 901n } } },
    { ...post, chat: { ...chat, id: -1000000009876 } }]) {
    state.post = replacement;
    await assert.rejects(Array.fromAsync(downloadTelegram(tg, track)), /changed or is unavailable|did not return the requested/);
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

test('public media lookup does not read posts using private membership privileges', async () => {
  const { tg, state } = fixture();
  for (const replacement of [
    { ...chat, username: null }, { ...chat, hasJoinRequests: true },
    { ...chat, hasHiddenHistory: true }, { ...chat, historyMinId: 552209 },
    { ...chat, hasContentProtection: true }, { ...chat, chatType: 'monoforum' },
  ]) {
    state.chat = replacement;
    await assert.rejects(telegramLinkTrack(tg, example), /public Telegram post/);
  }
  assert.equal(state.read, 0, 'no message lookup in any rejected chat');
  state.chat = chat;
  const track = await telegramLinkTrack(tg, example);
  state.chat = { ...chat, id: -1000000005678 };
  await assert.rejects(Array.fromAsync(downloadTelegram(tg, track)), /no longer public/);
  assert.equal(state.read, 1, 'reassigned peer never gets read on download');
  assert.equal(state.downloaded, 0);
});

test('Telegram video streams through existing FFmpeg playback, and /play extracts only its audio', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'vm-telegram-video-test-'));
  try {
    const clip = join(directory, 'clip.mp4');
    execFileSync('/usr/bin/ffmpeg', ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=96x64:rate=15',
      '-f', 'lavfi', '-i', 'sine=frequency=900', '-t', '0.5', '-c:v', 'mpeg4', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-threads', '1', clip]);
    const { tg, state } = fixture();
    state.bytes = await readFile(clip);
    state.post = { ...post, media: { type: 'video', raw: { id: 901n }, fileSize: state.bytes.length, duration: 0.5 } };
    const provider = new Media({ ffmpeg: '/usr/bin/ffmpeg' }, () => assert.fail('media API must never fetch a Telegram post'),
      (track, signal) => downloadTelegram(tg, track, signal));
    for (const video of [false, true]) {
      const track = await telegramLinkTrack(tg, example, undefined, video);
      assert.equal(!!track.video, video);
      const prepared = await provider.audio(track);
      try {
        assert.equal(!!prepared.video, video);
        assert.deepEqual(await readdir(dirname(prepared.path)), ['telegram-media']);
        const decoder = openDecoder({ ...prepared, offset: 0 }, video ? 'video' : 'audio');
        try { assert.ok((await decoder.read(video ? 96 * 64 * 3 / 2 : 1920)).length > 0); }
        finally { await decoder.close(); }
      } finally { await prepared.dispose(); }
    }
    state.post.media.duration = 10800;
    for (const video of [false, true]) {
      assert.equal((await telegramLinkTrack(tg, example, undefined, video)).seconds, 10800);
    }
    state.post.media.duration = 10801;
    await assert.rejects(telegramLinkTrack(tg, example, undefined, true), /3 hours/);
    await assert.rejects(telegramLinkTrack(tg, example), /3 hours/);
    await assert.rejects(telegramLinkTrack(undefined, example), /assistant is offline/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('queued public Telegram posts are not downloaded speculatively', async () => {
  const { tg } = fixture();
  const track = await telegramLinkTrack(tg, example);
  let requests = 0;
  const voice = new TelegramVoice({}, { async audio() { requests++; throw new Error('unexpected preparation'); } });
  voice.prepareNext(-10009999, track);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests, 0);
});
