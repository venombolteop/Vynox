import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms, VoiceStartError } from '../dist/playback/rooms.js';
import { mayControl, parseCommand } from '../dist/modules/music/access.js';
import { playerCard, searchCard } from '../dist/ui/cards.js';

const track = (id, title = 'Track ' + id) => ({ id, title, source: 'sample', requestedBy: 42, label: 'Ayush' });
const tick = () => new Promise(resolve => setImmediate(resolve));
function fixture() {
  const events = [];
  const starts = [];
  let now = 0;
  const voice = {
    start: async (chat, t, ended) => { events.push(['start', chat, t.id]); starts.push(ended); return 100; },
    stop: async chat => { events.push(['stop', chat]); },
    pause: async () => true, resume: async () => true,
  };
  return { starts, events, voice, rooms: new Rooms(voice, () => {}, () => now), time: n => { now = n; } };
}
test('concurrent commands serialize per group and track-end auto-advances once', async () => {
  const { rooms, starts, events } = fixture();
  await Promise.all([rooms.enqueue(-1, track('a')), rooms.enqueue(-1, track('b')), rooms.enqueue(-2, track('z'))]);
  assert.equal(rooms.view(-1).current.id, 'a');
  assert.equal(rooms.view(-2).current.id, 'z');
  assert.equal(rooms.view(-1).current.seconds, 100);
  const ended = starts[0];
  ended(false); ended(false);
  await tick();
  assert.equal(rooms.view(-1).current.id, 'b');
  assert.equal(events.filter(e => e[0] === 'start' && e[2] === 'b').length, 1);
  await rooms.close();
});
test('old buttons cannot stop the next song, and stop clears the queue', async () => {
  const { rooms, starts } = fixture();
  const first = await rooms.enqueueMany(-1, [track('a'), track('b'), track('c')]);
  await rooms.control(-1, 'skip', first.run);
  starts[0](false);
  await tick();
  assert.equal(rooms.view(-1).current.id, 'b');
  assert.equal(await rooms.control(-1, 'stop', first.run), false);
  assert.equal(await rooms.control(-1, 'stop', rooms.view(-1).run), true);
  assert.equal(rooms.view(-1).pending.length, 0);
});
test('pause freezes progress and resume preserves it', async () => {
  const { rooms, time } = fixture();
  await rooms.enqueue(-1, track('a'));
  time(2_500);
  assert.equal(await rooms.control(-1, 'pause'), true);
  time(6_000);
  assert.equal(rooms.view(-1).elapsed, 2);
  await rooms.control(-1, 'resume');
  time(7_200);
  assert.equal(rooms.view(-1).elapsed, 3);
});
test('disconnect preserves the pending queue and never falsely continues playing', async () => {
  const { rooms, starts } = fixture();
  await rooms.enqueueMany(-1, [track('a'), track('b')]);
  starts[0](true);
  await tick();
  assert.equal(rooms.view(-1).current, undefined);
  assert.equal(rooms.view(-1).failed, true);
  assert.equal(rooms.view(-1).pending[0].id, 'b');
});
test('batch queue limit is checked without appending one by one', async () => {
  const { rooms } = fixture();
  await rooms.enqueue(-1, track('a'));
  await assert.rejects(rooms.enqueueMany(-1, Array.from({ length: 31 }, (_, i) => track('t' + i))), /30-track/);
  assert.equal(rooms.view(-1).pending.length, 0);
});
test('current requester or a verified admin can use controls', async () => {
  const chat = { inputPeer: 2 };
  const fake = { getChatMember: async () => ({ status: 'member' }) };
  assert.equal(await mayControl(fake, { id: 42 }, chat, 42), true);
  assert.equal(await mayControl(fake, { id: 43 }, chat, 42), false);
  assert.equal(await mayControl({ getChatMember: async () => ({ status: 'admin' }) }, { id: 43 }, chat, 42), true);
  assert.equal(await mayControl(fake, { id: 42, isBot: true }, chat, 42), false);
  assert.equal(parseCommand('/play@DifferentBot clip', 'ThisBot'), null);
  assert.deepEqual(parseCommand('/PLAY@ThisBOT A song', 'thisbot'), { name: 'play', args: 'A song' });
});
test('rich cards escape metadata and keep centered quotes, tables and legible callback buttons', async () => {
  const { rooms } = fixture();
  const view = await rooms.enqueue(-1, track('a', '<tg-button>fake</tg-button>'));
  const markup = playerCard(view, { PAUSE: '5170245200409644210' });
  assert.match(markup, /<aside><i>Music · Voice Chat/);
  assert.match(markup, /<table bordered striped compact>/);
  assert.match(markup, /&lt;tg-button&gt;fake/);
  assert.match(markup, /<tg-emoji emoji-id="5170245200409644210">[^<]+<\/tg-emoji> Pause/);
  assert.match(markup, /data="vm:[a-f0-9]{16}:pause"/);
  assert.match(searchCard([track('x','<unsafe>')], 'abcd', {}), /&lt;unsafe&gt;/);
});

test('vote skip counts unique voters for the current generation only', async () => {
  const { rooms } = fixture();
  const first = await rooms.enqueueMany(-1, [track('a'), track('b')]);
  assert.deepEqual(await rooms.vote(-1, 51, first.run), { count: 1, skipped: false });
  assert.deepEqual(await rooms.vote(-1, 51, first.run), { count: 1, skipped: false });
  await rooms.vote(-1, 52, first.run);
  assert.deepEqual(await rooms.vote(-1, 53, first.run), { count: 3, skipped: true });
  assert.equal(rooms.view(-1).current.id, 'b');
  assert.equal(rooms.view(-1).votes, 0);
  assert.equal(await rooms.vote(-1, 54, first.run), null);
});
test('track loop does not enqueue duplicates and a manual skip ignores the loop', async () => {
  const { rooms, starts } = fixture();
  const first = await rooms.enqueueMany(-1, [track('a'), track('b')]);
  await rooms.change(-1, { type: 'loop', mode: 'track' }, first.run);
  starts[0](false);
  await tick();
  assert.equal(rooms.view(-1).current.id, 'a');
  assert.deepEqual(rooms.view(-1).pending.map(x => x.id), ['b']);
  await rooms.control(-1, 'skip', rooms.view(-1).run);
  assert.equal(rooms.view(-1).current.id, 'b');
  assert.equal(rooms.view(-1).pending.length, 0);
});
test('seek and reconnect keep the elapsed offset, pending order and stale-button protection', async () => {
  const starts = [];
  let now = 0;
  const r = new Rooms({ start: async (_chat, _track, end, offset) => {
    starts.push([end, offset]);
    return 100 - offset;
  }, pause: async () => true, resume: async () => true, stop: async () => {} }, () => {}, () => now);
  const first = await r.enqueueMany(-1, [track('a'), track('b')]);
  assert.equal(await r.seek(-1, 100, first.run), false);
  assert.equal(await r.seek(-1, 35, first.run), true);
  assert.equal(await r.control(-1, 'stop', first.run), false);
  now = 7500;
  starts[1][0](true);
  await tick();
  const dropped = r.view(-1);
  assert.equal(dropped.interrupted.id, 'a');
  assert.equal(dropped.elapsed, 42);
  await r.enqueue(-1, track('c'));
  assert.equal(r.view(-1).current, undefined, 'a new request cannot cause an automatic rejoin');
  assert.equal(await r.reconnect(-1, dropped.interruption), true);
  assert.deepEqual(starts.map(x => x[1]), [0, 35, 42]);
  assert.deepEqual(r.view(-1).pending.map(x => x.id), ['b', 'c']);
  assert.equal(await r.control(-1, 'stop', null), false, 'a stale interrupted-state command cannot stop a new track');
  assert.equal(r.view(-1).current.seconds, 100);
  await r.close();
  await assert.rejects(r.enqueue(-1, track('d')), /shutting down/);
});
test('admin play mode persists across restarts and is scoped to one group', async () => {
  const { Settings } = await import('../dist/modules/settings/store.js');
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'vm-settings-test-'));
  try {
    const file = join(dir, 'settings.sqlite');
    const first = new Settings(file);
    first.setMode(-1, 'admins');
    first.close();
    const reopened = new Settings(file);
    assert.equal(reopened.mode(-1), 'admins');
    assert.equal(reopened.mode(-2), 'open');
    assert.throws(() => reopened.setMode(11, 'admins'), /Invalid/);
    reopened.close();
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('native failure releases the active slot for another group without dropping its own queue', async () => {
  const starts = new Map();
  const rooms = new Rooms({
    start: async (id, _track, ended) => { starts.set(id, ended); return 120; },
    stop: async () => {}, pause: async () => true, resume: async () => true,
  }, () => {}, () => 0, 1);
  await rooms.enqueueMany(-1, [track('a'), track('b')]);
  await assert.rejects(rooms.enqueue(-2, track('c')), /playback slots are busy/);
  starts.get(-1)(true);
  await tick();
  assert.equal(rooms.view(-1).pending[0].id, 'b');
  assert.equal(await rooms.reconnect(-2, rooms.view(-2).interruption), true);
  assert.equal(rooms.view(-2).current.id, 'c');
  await rooms.close();
});

test('a reconnect or stop authorized against a stale interruption cannot act on a newer one', async () => {
  const { rooms, starts } = fixture();
  await rooms.enqueue(-1, track('same'));
  starts[0](true);
  await tick();
  const old = rooms.view(-1).interruption;
  assert.ok(old);
  assert.equal(await rooms.reconnect(-1, old), true);
  starts[1](true);
  await tick();
  assert.notEqual(rooms.view(-1).interruption, old);
  assert.equal(await rooms.reconnect(-1, old), false);
  assert.equal(await rooms.control(-1, 'stop', null, old), false);
  assert.equal(await rooms.control(-1, 'stop', null, rooms.view(-1).interruption), true);
});

test('room capacity does not silently evict interrupted playback or queued tracks', async () => {
  const r = new Rooms({
    async start() { throw new Error('Offline'); },
    async stop() {}, async pause() { return false; }, async resume() { return false; },
  });
  await assert.rejects(r.enqueueMany(-1, [track('waiting'), track('queued')]), /Offline/);
  for (let i = 2; i <= 128; i++) await assert.rejects(r.enqueue(-i, track('offline')), /Offline/);
  await assert.rejects(r.enqueue(-129, track('extra')), /Player is busy/);
  assert.equal(r.view(-1).interrupted.id, 'waiting');
  assert.equal(r.view(-1).pending[0].id, 'queued');
});

test('leaving one Telegram group releases only its playback and queue', async () => {
  const { rooms, events } = fixture();
  await rooms.enqueueMany(-1, [track('playing'), track('queued')]);
  await rooms.enqueue(-2, track('other'));
  await rooms.leave(-1);
  assert.equal(rooms.view(-1).current, undefined);
  assert.equal(rooms.view(-1).pending.length, 0);
  assert.equal(rooms.view(-2).current.id, 'other');
  assert.deepEqual(events.filter(x=>x[0]==='stop'), [['stop', -1]]);
});

test('playback lifecycle reports verified activity and startup latency without blocking playback', async () => {
  const events = [];
  const finished = [];
  let now = 0;
  const r = new Rooms({
    async start(chat, track, end) { now += 250; finished.push(end); return 60; },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, () => {}, () => now, 4, entry => { events.push(entry); if(entry.phase === 'paused') throw new Error('logger unavailable'); });
  await r.enqueueMany(-1, [track('a'), track('b')]);
  assert.equal(await r.control(-1,'pause'), true);
  assert.equal(await r.control(-1,'resume'), true);
  finished[0](false);
  await tick();
  await r.control(-1,'stop');
  assert.deepEqual(events.map(x=>x.phase),['queued','started','paused','resumed','finished','started','ended']);
  assert.equal(events[1].startedMs,250);
  assert.ok(events.every(x => x.chatId === -1));
  assert.equal(events.at(-1).cleared, 0);
  assert.equal(events[0].added,1);
  assert.equal(events.at(-1).track.id,'b');
});

test('leaving while media is preparing cancels the start and suppresses its queued successor without affecting other groups', async () => {
  const entering = Promise.withResolvers();
  const events = [];
  const starts = [];
  const rooms = new Rooms({
    async start(chat, track, _finish, _offset, _clip, signal) {
      starts.push([chat, track.id]);
      if (chat !== -1) return 10;
      entering.resolve();
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => events.push(event));
  await rooms.enqueue(-2, track('other'));
  const first = assert.rejects(rooms.enqueue(-1, track('first')), /cancelled/);
  await entering.promise;
  const second = assert.rejects(rooms.enqueue(-1, track('second')), /leaving/);
  const departure = rooms.leave(-1);
  assert.equal(rooms.leave(-1), departure);
  await Promise.all([first, second, departure]);
  assert.deepEqual(starts, [[-2, 'other'], [-1, 'first']]);
  assert.equal(rooms.view(-1).pending.length, 0);
  assert.equal(rooms.view(-1).interrupted, undefined);
  assert.equal(rooms.view(-2).current.id, 'other');
  assert.equal(events.some(event => event.chatId === -1 && ['started', 'failed'].includes(event.phase)), false);
  await rooms.close();
});

test('the /play observer ends with its request and never sees controls or automatic advances', async () => {
  const { voice, starts } = fixture();
  const requests = [], global = [];
  const rooms = new Rooms(voice, undefined, undefined, 16, e => global.push(e.phase));
  await rooms.enqueueMany(-1, [track('a')], e => requests.push([e.phase, e.track.id]));
  await rooms.enqueueMany(-1, [track('b')], e => requests.push([e.phase, e.track.id]));
  await rooms.enqueue(-1, track('c'));
  await rooms.control(-1, 'pause');
  await rooms.control(-1, 'resume');
  await rooms.control(-1, 'skip');
  starts[1](false);
  await tick();
  await rooms.control(-1, 'stop');
  assert.deepEqual(requests, [['started', 'a'], ['queued', 'b']]);
  assert.deepEqual(global, ['started', 'queued', 'queued', 'paused', 'resumed', 'skipped', 'started', 'finished', 'started', 'ended']);
  await rooms.close();
});

test('initial playback failures remain visible to the active /play observer', async () => {
  const { voice } = fixture();
  voice.start = async () => { throw new Error('test failure'); };
  const rooms = new Rooms(voice);
  const requests = [];
  await assert.rejects(rooms.enqueueMany(-1, [track('a')], e => requests.push(e)), /test failure/);
  assert.deepEqual(requests.map(e => [e.phase, e.cause, e.track.id]), [['failed', 'start-failed', 'a']]);
  await rooms.close();
});

test('a seek on a paused track never leaves a replacement stream playing if pause is rejected', async () => {
  const { rooms, voice, events } = fixture();
  await rooms.enqueueMany(-1, [track('a'), track('b')]);
  await rooms.control(-1, 'pause');
  voice.pause = async () => false;
  await assert.rejects(rooms.seek(-1, 20, rooms.view(-1).run), /restore the paused playback state/);
  const view = rooms.view(-1);
  assert.equal(view.current, undefined);
  assert.equal(view.interrupted.id, 'a');
  assert.equal(view.elapsed, 20);
  assert.deepEqual(view.pending.map(item => item.id), ['b']);
  assert.deepEqual(events.map(([action]) => action), ['start', 'stop', 'start', 'stop']);
  voice.pause = async () => true;
  assert.equal(await rooms.reconnect(-1, view.interruption), true);
  assert.equal(rooms.view(-1).paused, true);
  await rooms.close();
});

test('new playback replaces a failed startup and preserves older queued tracks', async () => {
  const { voice, rooms } = fixture();
  const start = voice.start;
  const attempted = [];
  voice.start = async (chat, track, ...rest) => {
    attempted.push(track.id);
    if (track.id === 'broken') throw new Error('Audio could not be prepared. Check the source, media API and FFmpeg.');
    return start(chat, track, ...rest);
  };
  await assert.rejects(rooms.enqueueMany(-1, [track('broken'), track('old-queue')]), /Audio could not be prepared/);
  const old = rooms.view(-1).interruption;
  const view = await rooms.enqueueMany(-1, [track('new-first'), track('new-second')]);
  assert.deepEqual(attempted, ['broken', 'new-first']);
  assert.equal(view.current.id, 'new-first');
  assert.deepEqual(view.pending.map(t => t.id), ['new-second', 'old-queue']);
  assert.equal(view.interrupted, undefined);
  assert.equal(await rooms.reconnect(-1, old), false);
  await rooms.close();
});

test('new tracks do not replace a previously playing track saved for reconnect', async () => {
  const { rooms, starts } = fixture();
  await rooms.enqueue(-1, track('playing'));
  starts[0](true);
  await tick();
  const interrupted = rooms.view(-1);
  const view = await rooms.enqueue(-1, track('waiting'));
  assert.equal(view.interruption, interrupted.interruption);
  assert.equal(view.interrupted.id, 'playing');
  assert.equal(view.pending[0].id, 'waiting');
  assert.equal(starts.length, 1);
  await rooms.close();
});

test('automatic advance reports the queued request’s input platform and reference', async () => {
  const events = [];
  let finish;
  const rooms = new Rooms({
    async start(_chat, song, ended) {
      if (song.id === 'broken') throw new Error('Audio could not be prepared. Check local yt-dlp and FFmpeg.');
      finish = ended;
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => events.push(event));
  const diagnosticTrace = { command: '/play', source: 'SoundCloud', reference: 'VM-1234567890' };
  await rooms.enqueue(-1, track('playing'));
  await rooms.enqueue(-1, { ...track('broken'), diagnosticTrace });
  finish(false);
  await tick();
  await rooms.change(-1, { type: 'loop', mode: 'off' });
  const failed = events.find(e => e.phase === 'failed');
  assert.equal(failed?.cause, 'media-prepare-failed');
  assert.deepEqual(failed?.track.diagnosticTrace, diagnosticTrace);
  await rooms.close();
});

test('cancelling a captured preparation aborts immediately, clears its queue, and never stops another room', async () => {
  const { rooms, voice } = fixture();
  const start = voice.start;
  voice.start = async (chat, song, ended, offset, clip, signal) => {
    if (song.id !== 'slow') return start(chat, song, ended, offset, clip, signal);
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  await rooms.enqueue(-2, track('other-room'));
  const work = rooms.enqueueMany(-1, [track('slow'), track('queued')]);
  const rejected = assert.rejects(work, /preparation was cancelled/);
  await tick();
  const preparing = rooms.preparing(-1);
  assert.equal(preparing.requestedBy, 42);
  assert.equal(await rooms.cancelPreparation(-1, 'stale'), false);
  assert.equal(await rooms.cancelPreparation(-1, preparing.run), true);
  await rejected;
  assert.equal(rooms.view(-1).pending.length, 0);
  assert.equal(rooms.view(-1).interrupted, undefined);
  assert.equal(rooms.view(-2).current.id, 'other-room');
  await rooms.close();
});

test('playlist advances past known unavailable items but does not churn on a provider outage', async () => {
  const { MediaFailure } = await import('../dist/media/failure.js');
  const { rooms, voice } = fixture();
  const start = voice.start;
  const attempted = [];
  voice.start = async (id, song, ...args) => {
    attempted.push(song.id);
    if (song.id === 'removed') throw new MediaFailure('Unavailable', { stage: 'download',
      api: { stage: 'download', reason: 'http', status: 404, serverCode: 'unavailable' } });
    if (song.id === 'outage') throw new MediaFailure('Network issue', { stage: 'download',
      api: { stage: 'download', reason: 'network' } });
    return start(id, song, ...args);
  };
  const ready = await rooms.enqueueMany(-1, [track('removed'), track('good'), track('later')]);
  assert.equal(ready.current.id, 'good');
  assert.deepEqual(ready.pending.map(t => t.id), ['later']);
  await assert.rejects(rooms.enqueueMany(-2, [track('outage'), track('leave-queued')]), /Network issue/);
  assert.equal(rooms.view(-2).interrupted.id, 'outage');
  assert.deepEqual(attempted, ['removed', 'good', 'outage']);
  await rooms.close();
});

test('a queued admission cannot restart a room while its in-flight attempt is being cancelled', async () => {
  const { rooms, voice, events } = fixture();
  const start = voice.start;
  voice.start = async (id, song, ended, offset, clip, signal) => {
    if (song.id !== 'slow') return start(id, song, ended, offset, clip, signal);
    await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
  };
  const starting = assert.rejects(rooms.enqueue(-1, track('slow')), /cancelled/);
  await tick();
  const next = assert.rejects(rooms.enqueue(-1, track('stale-admission')), /cancelled/);
  const cancelled = rooms.cancelPreparation(-1, rooms.preparing(-1).run);
  await Promise.all([starting, next, cancelled]);
  assert.equal(rooms.view(-1).current, undefined);
  assert.equal(events.some(e => e[2] === 'stale-admission'), false);
  await rooms.enqueue(-1, track('fresh'));
  assert.equal(rooms.view(-1).current.id, 'fresh');
  await rooms.close();
});

test('a failed first track does not pin idle host updates, but a pending playlist still does', async () => {
  const { rooms, voice } = fixture();
  voice.start = async () => { throw new Error('offline'); };
  await assert.rejects(rooms.enqueue(-1, track('failed')));
  assert.equal(rooms.occupied(), false);
  await assert.rejects(rooms.enqueueMany(-2, [track('failed'), track('waiting')]));
  assert.equal(rooms.occupied(), true);
  await rooms.close();
});


test('a transient automatic advance failure retries once, skips exhausted tracks and reaches the next song', async () => {
  const attempts = [];
  const events = [];
  const ready = Promise.withResolvers();
  let ended;
  const rooms = new Rooms({
    async start(_chat, song, finish) {
      attempts.push(song.id);
      if (song.id === 'b' || song.id === 'c' && attempts.filter(id => id === 'c').length === 1)
        throw new Error('downloader timed out');
      ended = finish;
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => {
    events.push(event);
    if (event.phase === 'started' && event.track.id === 'c') ready.resolve();
  });
  try {
    await rooms.enqueueMany(-1, [track('a'), track('b'), track('c')]);
    ended(false);
    await ready.promise;
    assert.deepEqual(attempts, ['a', 'b', 'b', 'c', 'c']);
    assert.deepEqual(events.filter(e => e.phase === 'failed').map(e => e.track.id), ['b']);
    assert.equal(rooms.view(-1).current.id, 'c');
    assert.equal(rooms.view(-1).interrupted, undefined);
  } finally { await rooms.close(); }
});

test('three exhausted automatic advances preserve the failed song and remaining queue for reconnect', async () => {
  const attempts = [];
  const events = [];
  let ended;
  const rooms = new Rooms({
    async start(_chat, song, finish) {
      attempts.push(song.id);
      if (['b', 'c', 'd'].includes(song.id)) throw new Error('downloader timed out');
      ended = finish;
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => events.push(event));
  try {
    await rooms.enqueueMany(-1, [track('a'), track('b'), track('c'), track('d'), track('e')]);
    ended(false);
    await rooms.change(-1, { type: 'loop', mode: 'off' });
    assert.deepEqual(attempts, ['a', 'b', 'b', 'c', 'c', 'd', 'd']);
    assert.deepEqual(events.filter(e => e.phase === 'failed').map(e => e.track.id), ['b', 'c', 'd']);
    const view = rooms.view(-1);
    assert.equal(view.failed, true);
    assert.equal(view.current, undefined);
    assert.equal(view.interrupted.id, 'd');
    assert.ok(view.interruption);
    assert.deepEqual(view.pending.map(t => t.id), ['e']);
  } finally { await rooms.close(); }
});

test('skip aborts exactly the preparing track and acknowledges before the replacement is ready', async () => {
  const first = Promise.withResolvers(), second = Promise.withResolvers(), release = Promise.withResolvers();
  let ended;
  let joined = true, leaves = 0, detaches = 0;
  const events = [];
  const rooms = new Rooms({
    async start(_chat, song, finish, _offset, _clip, signal) {
      if (song.id === 'a') {
        ended = finish;
        await new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          first.resolve();
        });
      } else if (song.id === 'b') {
        second.resolve();
        await release.promise;
      }
      return 90;
    },
    async stop() { throw new Error('session transport should use endSession'); },
    hasSession: () => joined,
    async detachTrack() { detaches++; },
    async endSession() { leaves++; joined = false; },
    async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => events.push(event));
  try {
    const ticket = new AbortController();
    const request = rooms.enqueueMany(-1, [track('a'), track('b'), track('c')], undefined, ticket.signal);
    await first.promise;
    const run = rooms.preparing(-1).run;
    assert.equal(await rooms.skipPreparation(-1, 'stale'), false);
    assert.equal(await rooms.skipPreparation(-1, run), true);
    await second.promise;
    assert.equal(await rooms.skipPreparation(-1, run), false);
    assert.equal(ticket.signal.aborted, false);
    assert.equal(detaches, 1);
    assert.equal(leaves, 0);
    ended(false);
    release.resolve();
    assert.equal((await request).current.id, 'b');
    await tick();
    assert.deepEqual(rooms.view(-1).pending.map(t => t.id), ['c']);
    assert.deepEqual(events.filter(e => ['failed', 'skipped', 'started'].includes(e.phase)).map(e => [e.phase, e.track.id]), [
      ['skipped', 'a'], ['started', 'b'],
    ]);
    assert.equal(await rooms.control(-1, 'stop', rooms.view(-1).run), true);
    assert.equal(leaves, 1);
  } finally { release.resolve(); await rooms.close(); }
});

test('stop cancels the retry delay and prevents advancing the queue after cancellation', async () => {
  const attempts = [];
  const failed = Promise.withResolvers();
  let ended;
  const rooms = new Rooms({
    async start(_chat, song, finish) {
      attempts.push(song.id);
      if (song.id === 'b') { failed.resolve(); throw new Error('downloader timed out'); }
      ended = finish;
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  });
  try {
    await rooms.enqueueMany(-1, [track('a'), track('b'), track('c')]);
    ended(false);
    await failed.promise;
    await tick();
    assert.equal(await rooms.cancelPreparation(-1, rooms.preparing(-1).run), true);
    assert.deepEqual(attempts, ['a', 'b']);
    assert.deepEqual(rooms.view(-1).pending, []);
    assert.equal(rooms.view(-1).interrupted, undefined);
  } finally { await rooms.close(); }
});


test('automatic advance does not start another join after an unconfirmed Telegram join', async () => {
  const attempts = [];
  const events = [];
  let ended;
  const rooms = new Rooms({
    async start(_chat, song, finish) {
      attempts.push(song.id);
      if (song.id === 'b') throw new VoiceStartError('call-join-unconfirmed', 'Join outcome unknown');
      ended = finish;
    },
    async stop() {}, async pause() { return true; }, async resume() { return true; },
  }, undefined, undefined, 2, event => events.push(event));
  try {
    await rooms.enqueueMany(-1, [track('a'), track('b'), track('c')]);
    ended(false);
    await rooms.change(-1, { type: 'loop', mode: 'off' });
    assert.deepEqual(attempts, ['a', 'b']);
    assert.deepEqual(events.filter(e => e.phase === 'failed').map(e => e.cause), ['call-join-unconfirmed']);
    assert.equal(rooms.view(-1).interrupted.id, 'b');
    assert.deepEqual(rooms.view(-1).pending.map(t => t.id), ['c']);
  } finally { await rooms.close(); }
});

test('queue loop keeps every track when the queue is full', async () => {
  const { rooms, starts } = fixture();
  const first = await rooms.enqueueMany(-1, [track('a')]);
  await rooms.enqueueMany(-1, Array.from({ length: 30 }, (_, i) => track('q' + i)));
  assert.equal(await rooms.change(-1, { type: 'loop', mode: 'queue' }, first.run), true);
  starts[0](false);
  await tick();
  const view = rooms.view(-1);
  assert.equal(view.current.id, 'q0');
  assert.deepEqual(view.pending.map(t => t.id), [
    ...Array.from({ length: 29 }, (_, i) => 'q' + (i + 1)), 'a',
  ]);
});

test('skipping a failed track clears the failed state', async () => {
  const { rooms, starts } = fixture();
  await rooms.enqueueMany(-1, [track('a')]);
  starts[0](true);
  await tick();
  const failed = rooms.view(-1);
  assert.equal(failed.failed, true);
  assert.equal(await rooms.control(-1, 'skip', null, failed.interruption), true);
  const after = rooms.view(-1);
  assert.equal(after.failed, false);
  assert.equal(after.interrupted, undefined);
  assert.equal(after.current, undefined);
});
