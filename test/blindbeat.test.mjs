import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';
import { Blindbeat, blindbeatPlay, blindbeatSelection } from '../dist/modules/blindbeat/game.js';
import { Rooms } from '../dist/playback/rooms.js';
import { openDecoder } from '../dist/media/ffmpeg-stream.js';
import { Media } from '../dist/media/provider.js';

const tracks = ['First Song <mix>', 'Second Song', 'Third Song', 'Fourth Song'].map((title, n) => ({
  source: 'api', id: 'abcdEFG123' + n, title, seconds: 60,
}));
const first = { ...tracks[0], requestedBy: 34, label: 'User' };
const idle = { pending: [], paused: false, elapsed: 0, loop: 'off', votes: 0 };
const tick = () => new Promise(resolve => setImmediate(resolve));

test('Blindbeat selects four distinct public audio titles without preserving private inputs or unknown durations', () => {
  const excluded = [
    { ...tracks[0], source: 'telegram' }, { ...tracks[0], video: true }, { ...tracks[2], seconds: undefined },
    { ...tracks[1], source: 'sample' }, { ...tracks[3], id: 'unsafe' }, { ...tracks[1], seconds: 5 },
  ];
  assert.equal(blindbeatSelection(excluded, () => 0), undefined);
  assert.equal(blindbeatSelection([...tracks.slice(0, 3), { ...tracks[3], title: 'SECOND Song!' }], () => 0), undefined);
  const options = blindbeatSelection([...excluded, ...tracks], () => 0);
  assert.equal(options.choices.length, 4);
  assert.equal(options.answer, 0);
  assert.equal(options.offset, 15);
  assert.deepEqual(options.choices.map(x => x.id), tracks.map(x => x.id));
});

test('reveals once, hides answer metadata, checks exact group/message and reserves the replay once', async () => {
  let playing = false, now = 0;
  const sent = [], edits = [], launches = [];
  const game = new Blindbeat({
    view: () => idle, previewing: () => playing,
    async preview(chat, track, offset) { launches.push([chat, track.id, offset]); return 'completed'; },
  }, {}, () => now, () => 0);
  const cards = { async send(card) { sent.push(card); return 123; }, async edit(id, card) { edits.push([id, card]); } };
  try {
    assert.equal(await game.start(-42, tracks, cards), undefined);
    assert.deepEqual(launches, [[-42, tracks[0].id, 15]]);
    assert.equal(game.occupied(), true);
    assert.doesNotMatch(sent[0], /vmbb:|First Song/);
    const question = edits[0][1];
    assert.doesNotMatch(question, /youtu\.be|youtube\.com|abcdEFG123|:play"/);
    assert.match(question, /First Song &lt;mix&gt;/);
    assert.equal([...question.matchAll(/data="vmbb:/g)].length, 4);
    assert.equal((await _normalizeInputRichMessage({}, { _: 'inputPeerChat', chatId: 42 },
      { type: 'html', content: question }, {}))._, 'inputRichMessageHTML');
    const answer = /data="(vmbb:[a-f0-9]{16}:0)"/.exec(question)[1];
    const wrong = answer.slice(0, -1) + '1';
    const play = answer.slice(0, -1) + 'play';
    assert.equal(blindbeatPlay(play), true);
    assert.match((await game.answer(-43, 17, 123, answer)).notice, /expired/);
    assert.match((await game.answer(-42, 17, 122, answer)).notice, /expired/);
    assert.match((await game.answer(-42, 17, 123, play)).notice, /not available/);
    assert.match((await game.answer(-42, 17, 123, wrong)).notice, /Not quite/);
    assert.match((await game.answer(-42, 17, 123, answer)).notice, /already guessed/);
    assert.match((await game.answer(-42, 18, 123, answer)).notice, /Correct/);
    assert.equal(edits.length, 2);
    assert.equal(game.occupied(), false);
    assert.match(edits[1][1], /https:\/\/www\.youtube\.com\/watch\?v=abcdEFG1230/);
    playing = true;
    assert.match((await game.answer(-42, 18, 123, play)).notice, /Wait/);
    playing = false;
    assert.equal((await game.answer(-42, 19, 123, play)).play.id, tracks[0].id);
    assert.equal((await game.answer(-42, 20, 123, play)).play, undefined);
    assert.equal(await game.start(-43, tracks, cards), undefined);
    now += 30_001;
    assert.match((await game.answer(-43, 18, 123, /data="(vmbb:[a-f0-9]{16}:0)"/.exec(edits.at(-1)[1])[1])).notice, /closed/);
    assert.equal(edits.length, 4);
  } finally { game.close(); }
});

test('failed question send and bot leaving before send completes never launch a mystery clip', async () => {
  const send = Promise.withResolvers();
  let attempts = 0;
  const game = new Blindbeat({ view: () => idle, previewing: () => false, async preview() { attempts++; return true; } }, {});
  const cards = { send: () => send.promise, async edit() { throw new Error('must not edit'); } };
  try {
    const start = game.start(-42, tracks, cards);
    game.leave(-42);
    send.resolve(42);
    await start;
    await game.start(-42, tracks, { ...cards, async send() { throw Error('ambiguous'); } });
    assert.equal(attempts, 0);
  } finally { game.close(); }
});

test('blind preview reserves Voice Chat while preparing and never enters queue, player card or events', async () => {
  const logs = [];
  const ready = Promise.withResolvers();
  let done, stops = 0, time = 0;
  const starts = [];
  const rooms = new Rooms({
    start(id, track, callback, offset, clip) { starts.push([id, track.id, offset, clip?.seconds]); done = callback;
      return clip ? ready.promise : Promise.resolve(60); },
    async stop() { stops++; }, async pause() { return true; }, async resume() { return true; },
  }, undefined, () => time, 1, e => logs.push(e));
  try {
    const preview = rooms.preview(-42, tracks[0], 15);
    assert.equal(rooms.previewing(-42), true);
    assert.equal(rooms.occupied(), true);
    assert.deepEqual(rooms.view(-42), idle);
    assert.equal(await rooms.preview(-43, tracks[1], 15), 'busy');
    ready.resolve(7);
    await tick();
    await assert.rejects(rooms.enqueue(-42, first), /Blindbeat/);
    assert.equal(await rooms.control(-42, 'stop'), false);
    assert.equal(logs.length, 0);
    assert.deepEqual(starts[0], [-42, tracks[0].id, 15, 7]);
    time += 7_000;
    done(false);
    assert.equal(await preview, 'completed');
    await tick();
    assert.equal(stops, 1);
    assert.equal(rooms.previewing(-42), false);
    await rooms.enqueue(-42, first);
    assert.equal(await rooms.preview(-42, tracks[1], 15), 'busy');
    assert.notEqual(rooms.view(-42).current, undefined);
    assert.equal(logs[0].phase, 'started');
  } finally { await rooms.close(); }
});

test('leaving while preview is still opening aborts the exact operation and releases the slot', async () => {
  let signal, stops = 0;
  const started = Promise.withResolvers();
  const rooms = new Rooms({
    async start(_id, _track, _done, _offset, clip) {
      signal = clip.signal;
      started.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(Error('Aborted')), { once: true }));
    },
    async stop() { stops++; },
  });
  const preview = rooms.preview(-42, tracks[0], 5);
  await started.promise;
  await rooms.leave(-42);
  assert.equal(await preview, 'cancelled');
  assert.equal(signal.aborted, true);
  assert.equal(stops, 1);
  assert.equal(rooms.occupied(), false);
  await rooms.close();
});

test('FFmpeg mystery preview is capped to seven seconds of PCM, from an approved API track', { skip: !existsSync('/usr/bin/ffmpeg') }, async () => {
  const tone = Buffer.alloc(44 + 8_000 * 2 * 16);
  tone.write('RIFF', 0); tone.writeUInt32LE(tone.length - 8, 4); tone.write('WAVEfmt ', 8);
  tone.writeUInt32LE(16, 16); tone.writeUInt16LE(1, 20); tone.writeUInt16LE(1, 22);
  tone.writeUInt32LE(8_000, 24); tone.writeUInt32LE(16_000, 28); tone.writeUInt16LE(2, 32);
  tone.writeUInt16LE(16, 34); tone.write('data', 36); tone.writeUInt32LE(tone.length - 44, 40);
  for (let s = 0; s < 16 * 8_000; s++) tone.writeInt16LE(Math.round(Math.sin(s * Math.PI * 2 * 440 / 8_000) * 3000), 44 + s * 2);
  const media = new Media({ mediaBase: 'http://127.0.0.1:3000', ffmpeg: '/usr/bin/ffmpeg' }, async (u, options) => {
    assert.equal(u.pathname, '/v1/download');
    assert.equal(JSON.parse(options.body).url, 'https://www.youtube.com/watch?v=' + tracks[0].id);
    return new Response(tone, { headers: { 'content-length': String(tone.length) } });
  });
  const clip = await media.audio(tracks[0], 5, { seconds: 7, signal: new AbortController().signal });
  try {
    assert.equal(clip.seconds, 7);
    assert.equal((await stat(clip.path)).size, tone.length);
    const stream = openDecoder({ ...clip, offset: 5 }, 'audio');
    try { assert.equal((await stream.read(1_500_000)).length, 7 * 192_000); }
    finally { await stream.close(); }
  } finally { await clip.dispose(); }
});

test('a connected assistant with early or failed media never opens guessing or exposes the answer', async () => {
  for (const [failed, time, expected] of [[false, 180, 'ended too early'], [true, 7_000, 'lost the stream']]) {
    let finish, now = 0, stops = 0;
    const rooms = new Rooms({ async start(_chat, _track, done) { finish = done; return 7; },
      async stop() { stops++; } }, undefined, () => now);
    const game = new Blindbeat(rooms, {}, () => now, () => 0);
    const messages = [];
    const started = game.start(-72, tracks, {
      async send(markup) { messages.push(markup); return 49; },
      async edit(_id, markup) { messages.push(markup); },
    });
    await tick();
    assert.equal(typeof finish, 'function');
    assert.equal(messages.length, 1);
    assert.doesNotMatch(messages[0], /vmbb:|First Song/);
    now = time;
    finish(failed);
    await started;
    assert.equal(stops, 1);
    assert.equal(messages.length, 2);
    assert.match(messages[1], new RegExp(expected));
    assert.doesNotMatch(messages[1], /vmbb:|First Song|revealed/);
    assert.equal(game.occupied(), false);
    game.close();
    await rooms.close();
  }
});

test('Blindbeat verifies only its own joined source; missing and muted sources stop before connection', async () => {
  const { ConnectionKind, ConnectionState } = await import('ntgcalls');
  const { TelegramVoice } = await import('../dist/voice/telegram.js');
  const chat = -42;
  const call = { _: 'inputGroupCall', id: 1n, accessHash: 2n };
  for (const [participants, expected] of [
    [[{ source: 98, peer: { _: 'peerUser', userId: 5 } }], 'join'],
    [[{ source: 99, peer: { _: 'peerUser', userId: 5 }, muted: true, canSelfUnmute: true }], 'muted'],
    [[{ source: 99, peer: { _: 'peerUser', userId: 5 }, left: true }], 'join'],
    [[{ source: 99, peer: { _: 'peerUser', userId: 5 } }], undefined],
  ]) {
    let connected = false, notify, disposed = 0;
    const requests = [];
    const bridge = new TelegramVoice({
      async getFullChat() { return { id: chat, full: { call } }; },
      async call(query) {
        requests.push(query);
        if (query._ === 'phone.getGroupParticipants') return { _: 'phone.groupParticipants', participants };
        if (query._ === 'phone.joinGroupCall') return { _: 'updates',
          updates: [{ _: 'updateGroupCallConnection', params: { data: 'voice' } }] };
        return { _: 'updates', updates: [] };
      },
    }, { async audio() { return { path: '/tmp/clip', seconds: 7, async dispose() { disposed++; } }; } }, () => ({
      onConnectionChange(fn) { notify = fn; }, onStreamEnd() {}, async createCall() { return '{"ssrc":99}'; },
      async setStreamSources() {}, async stop() {}, async connect(key) {
        connected = true;
        notify(key, { state: ConnectionState.CONNECTED, kind: ConnectionKind.NORMAL });
      },
    }));
    const playback = bridge.start(chat, tracks[0], () => {}, 15, { seconds: 7, signal: new AbortController().signal });
    if (expected) await assert.rejects(playback, err => err.stage === expected);
    else { assert.equal(await playback, 7); await bridge.stop(chat); }
    assert.equal(connected, !expected);
    const lookup = requests.find(query => query._ === 'phone.getGroupParticipants');
    assert.deepEqual(lookup.sources, [99]);
    assert.deepEqual(lookup.ids, []);
    assert.equal(lookup.limit, 1);
    assert.equal(requests.find(query => query._ === 'phone.leaveGroupCall').source, 99);
    assert.equal(disposed, 1);
  }
});
