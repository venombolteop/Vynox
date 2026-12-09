import test from 'node:test';
import assert from 'node:assert/strict';
import { Rooms } from '../dist/playback/rooms.js';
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
test('rich cards escape metadata and keep centered quotes, tables and premium callback buttons', async () => {
  const { rooms } = fixture();
  const view = await rooms.enqueue(-1, track('a', '<tg-button>fake</tg-button>'));
  const markup = playerCard(view, { PAUSE: '5170245200409644210' });
  assert.match(markup, /<aside><i>VenomMusic/);
  assert.match(markup, /<table bordered striped compact>/);
  assert.match(markup, /&lt;tg-button&gt;fake/);
  assert.match(markup, /<tg-emoji emoji-id="5170245200409644210">/);
  assert.match(markup, /data="vm:[a-f0-9]{16}:pause"/);
  assert.match(searchCard([track('x','<unsafe>')], 'abcd', {}), /&lt;unsafe&gt;/);
});
