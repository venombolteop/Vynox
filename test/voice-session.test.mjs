import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { native } from '../dist/voice/engine.js';
import { TelegramVoice } from '../dist/voice/telegram.js';
import { Rooms } from '../dist/playback/rooms.js';

const chat = -100703;
const track = (id, extra = {}) => ({ source: 'api', id, title: id, seconds: 80, requestedBy: 69, label: 'test', ...extra });
async function until(ok) {
  for (let i = 0; i < 250; i++) { if (ok()) return; await delay(4); }
  assert.fail('Expected playback transition did not finish.');
}
function fixture(idle = 200, slots = 3) {
  const events = [], workers = new Map();
  let engineCount = 0;
  let now = 0;
  const port = new TelegramVoice({
    async getFullChat(chat) { events.push(['lookup', chat]); return { id: chat, full: { call: { _: 'inputGroupCall', id: 1n, accessHash: 2n } } }; },
    async call(req) {
      if (req._ === 'phone.joinGroupCall') events.push(['join', req.videoStopped]);
      else if (req._ === 'phone.leaveGroupCall') events.push(['leave', req.source]);
      else if (req._ === 'phone.editGroupCallParticipant') events.push(['video', req.videoStopped]);
      else if (req._ === 'phone.getGroupParticipants') return { participants: [{ source: req.sources[0], peer: { _: 'peerUser' } }] };
      return { _: 'updates', updates: [{ _: 'updateGroupCallConnection', params: { data: 'answer' } }] };
    },
  }, {
    async audio(track, offset, clip, signal) {
      signal?.throwIfAborted();
      events.push(['decode', track.id, offset, !!clip]);
      return { path: '/tmp/' + track.id, seconds: clip ? 7 : 80 - offset,
        ...(track.video ? { video: { path: '/tmp/video', width: 320, height: 180, fps: 15 } } : {}),
        async dispose() { events.push(['dispose', track.id]); } };
    },
  }, id => {
    engineCount++;
    events.push(['fork', id]);
    let connection, ended, oldEnd, generation, paused = false;
    const source = engineCount;
    workers.set(id, {
      fileEnd: (n = generation, error = false) => ended(n, error),
      nativeEnd: () => oldEnd(BigInt(id), native.audio, native.microphone),
      fatal: () => connection(BigInt(id), { kind: native.kindNormal, state: native.failed }),
    });
    return {
      onConnectionChange(fn) { connection = fn; },
      onStreamEnd(fn) { oldEnd = fn; },
      onTrackEnd(fn) { ended = fn; },
      async connect(key) { connection(key, { kind: native.kindNormal, state: native.connected }); },
      async createCall() { return JSON.stringify({ ssrc: source }); },
      async setStreamSources(_key, _mode, config) { assert.equal(config.microphone.mediaSource, native.external); },
      async playFile(_key, file) {
        generation = file.generation;
        paused = false;
        events.push(['play', file.path, file.offset, generation]);
      },
      async pause() { if (paused) return false; paused = true; return true; },
      async resume() { if (!paused) return false; paused = false; return true; },
      async detachTrack() { events.push(['detach']); },
      async stop() { events.push(['stop']); },
    };
  });
  return { rooms: new Rooms(port, undefined, () => now, slots, undefined, idle), workers, events, setNow: t => { now = t; } };
}

test('queue, skip, pause, seek and loop reuse one join and fence native and stale EOF', async t => {
  const { rooms, events, workers } = fixture();
  t.after(() => rooms.close());
  await rooms.enqueueMany(chat, [track('first'), track('second'), track('third')]);
  await until(() => events.some(x => x[0] === 'decode' && x[1] === 'second'));
  assert.equal(await rooms.control(chat, 'skip', rooms.view(chat).run), true);
  assert.equal(rooms.view(chat).current.id, 'second');
  const w = workers.get(chat);
  assert.equal(await rooms.control(chat, 'pause', rooms.view(chat).run), true);
  assert.equal(await rooms.seek(chat, 23, rooms.view(chat).run), true);
  assert.equal(rooms.view(chat).elapsed, 23);
  assert.equal(rooms.view(chat).paused, true);
  assert.equal(await rooms.control(chat, 'resume', rooms.view(chat).run), true);
  w.fileEnd(1);
  w.fileEnd(2, true);
  w.nativeEnd();
  await delay(10);
  assert.equal(rooms.view(chat).current.id, 'second');
  w.fileEnd();
  await until(() => rooms.view(chat).current?.id === 'third');
  assert.ok(await rooms.change(chat, {type:'loop', mode:'track'}, rooms.view(chat).run));
  const previous = rooms.view(chat).run;
  w.fileEnd();
  await until(() => rooms.view(chat).run !== previous && rooms.view(chat).current?.id === 'third');
  assert.equal(events.filter(x => x[0] === 'join').length, 1);
  assert.equal(events.filter(x => x[0] === 'lookup').length, 1);
  assert.equal(events.filter(x => x[0] === 'fork').length, 1);
  assert.equal(events.filter(x => x[0] === 'decode' && x[1] === 'second').length, 1);
  assert.deepEqual(events.filter(x => x[0] === 'play').map(x => x.slice(1,3)),
    [['/tmp/first', 0], ['/tmp/second', 0], ['/tmp/second', 23], ['/tmp/third', 0], ['/tmp/third', 0]]);
  assert.equal(events.filter(x => x[0] === 'leave').length, 0);
  assert.ok(await rooms.control(chat, 'stop', rooms.view(chat).run));
  assert.equal(events.filter(x => x[0] === 'leave').length, 1);
});

test('idle holds a slot, new tracks cancel the old idle timer, and idle expiry releases once', async t => {
  const { rooms, events, workers } = fixture(100, 1);
  t.after(() => rooms.close());
  await rooms.enqueue(chat, track('one'));
  workers.get(chat).fileEnd();
  await until(() => !rooms.view(chat).current);
  await assert.rejects(rooms.enqueue(chat - 1, track('more')), /slots are busy/);
  await rooms.enqueue(chat, track('two'));
  await delay(125);
  assert.equal(rooms.view(chat).current.id, 'two');
  assert.equal(events.filter(x => x[0] === 'join').length, 1);
  assert.equal(events.filter(x => x[0] === 'leave').length, 0);
  workers.get(chat).fileEnd();
  await until(() => events.filter(x => x[0] === 'leave').length === 1);
  assert.ok(await rooms.enqueue(chat - 1, track('another')));
  assert.equal(events.filter(x => x[0] === 'join').length, 2);
});

test('fatal transport interrupts only the current generation and reconnect opens exactly one fresh session', async t => {
  const { rooms, events, workers } = fixture();
  t.after(() => rooms.close());
  await rooms.enqueue(chat, track('one'));
  const stale = workers.get(chat);
  stale.fatal();
  await until(() => rooms.view(chat).failed && !rooms.view(chat).current);
  const interrupted = rooms.view(chat).interruption;
  assert.ok(await rooms.reconnect(chat, interrupted));
  stale.fileEnd();
  assert.equal(rooms.view(chat).current.id, 'one');
  assert.equal(events.filter(x => x[0] === 'join').length, 2);
  assert.equal(events.filter(x => x[0] === 'leave').length, 1);
});

test('Blindbeat can reuse an idle session and video toggles without leaving', async t => {
  const { rooms, events, workers, setNow } = fixture(300);
  t.after(() => rooms.close());
  await rooms.enqueue(chat, track('music'));
  workers.get(chat).fileEnd();
  await until(() => !rooms.view(chat).current);
  const preview = rooms.preview(chat, track('clip'), 12);
  await until(() => events.some(x => x[0] === 'play' && x[1] === '/tmp/clip'));
  await delay(10);
  setNow(7000);
  workers.get(chat).fileEnd();
  assert.equal(await preview, 'completed');
  assert.equal(rooms.view(chat).current, undefined);
  await rooms.enqueue(chat, track('video', { video: true }));
  await rooms.enqueue(chat, track('audio'));
  await rooms.control(chat, 'skip', rooms.view(chat).run);
  assert.deepEqual(events.filter(x => x[0] === 'video').map(x => x[1]), [false,true]);
  assert.equal(events.filter(x => x[0] === 'join').length, 1);
  assert.equal(events.filter(x => x[0] === 'leave').length, 0);
});
