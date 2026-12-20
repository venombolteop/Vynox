import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Mixtapes, mixCard, parseMixCode } from '../dist/modules/mixtape/mixtape.js';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

const primary = { source: 'api', id: 'abcdefghi_1', title: 'Song <One>', seconds: 65,
  artist: 'Unneeded Artist', label: 'Private Actor', requestedBy: 123 };
const other = { ...primary, id: 'abcdefghi_2', title: 'Song Two', seconds: 120 };
const third = { ...primary, id: 'abcdefghi_3', title: 'Song Three', seconds: undefined };
const options = { chatId: -300, actorId: 202 };
const mark = (m, track, chatId = -101, phase = 'started') => m.observe({ chatId, track, phase });

test('captures only distinct public, actually played tracks in the source group', t => {
  let now = 0;
  const m = new Mixtapes(undefined, () => now);
  t.after(() => m.close());
  mark(m, primary, -101, 'queued');
  mark(m, { ...primary, source: 'telegram', telegram: { chat: -101, message: 86 } });
  mark(m, { ...primary, id: 'invalid' });
  mark(m, third, -102);
  assert.equal(m.create(-101), undefined);
  mark(m, primary);
  mark(m, other);
  mark(m, primary);
  const mix = m.create(-101, 'Late Night & Drive @MyHandle https://t.me/private');
  assert.deepEqual(mix.tracks.map(t => t.id), [other.id, primary.id]);
  assert.equal(mix.name, 'Late Night & Drive');
  assert.notEqual(mix.code, m.create(-101).code);
  assert.doesNotMatch(JSON.stringify(mix), /Private Actor|Unneeded Artist|requestedBy|chatId/);
  assert.equal(parseMixCode('mix_' + mix.code), mix.code);
  assert.equal(parseMixCode('mix_invalid'), undefined);
  assert.equal(m.create(-102).tracks[0].id, third.id);
  m.forget(-102);
  assert.equal(m.create(-102), undefined);
  now += 24 * 60 * 60_000 + 1;
  assert.equal(m.create(-101), undefined);
});

test('published mixes survive restart and expire after seven days', t => {
  let now = 1_000;
  const folder = mkdtempSync(join(tmpdir(), 'vm-mix-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const filepath = join(folder, 'mixes.sqlite');
  const m = new Mixtapes(filepath, () => now);
  mark(m, primary);
  const saved = m.create(-101);
  m.close();
  const later = new Mixtapes(filepath, () => now);
  t.after(() => later.close());
  assert.deepEqual(later.get(saved.code), saved);
  now += 7 * 24 * 60 * 60_000;
  assert.equal(later.get(saved.code), undefined);
});

test('replay tickets require exact target actor, chat and confirmed message and cannot duplicate a mutation', t => {
  let now = 0;
  const m = new Mixtapes(undefined, () => now);
  t.after(() => m.close());
  mark(m, primary);
  const mix = m.create(-101);
  const first = m.offer(mix.code, options), second = m.offer(mix.code, { ...options, actorId: 444 });
  const match = { ...options, messageId: 60 };
  assert.equal(m.offer(mix.code, { ...options, chatId: 101 }), undefined);
  assert.equal(m.claim('vmmix:' + first, match), undefined);
  m.bind(first, 60);
  m.bind(first, 61);
  m.bind(second, 62);
  for (const input of [{ ...match, actorId: 444 }, { ...match, messageId: 61 }, { ...match, chatId: -101 }]) {
    assert.equal(m.claim('vmmix:' + first, input), undefined);
  }
  const claimed = m.claim('vmmix:' + first, match);
  assert.deepEqual(claimed.mix, mix);
  assert.equal(m.claim('vmmix:' + first, match), undefined);
  assert.equal(m.claim('vmmix:' + second, { ...options, actorId: 444, messageId: 62 }), undefined);
  claimed.finish(false);
  const retry = m.claim('vmmix:' + first, match);
  retry.finish(true);
  assert.equal(m.claim('vmmix:' + first, match), undefined);
  assert.equal(m.claim('vmmix:' + second, { ...options, actorId: 444, messageId: 62 }), undefined);
  now += 15 * 60_000 + 1;
  assert.equal(m.claim('vmmix:' + second, { ...options, actorId: 444, messageId: 62 }), undefined);
});

test('renders native rich public track links and deep links, with Play This Mix only in a bound group preview', async t => {
  const m = new Mixtapes();
  t.after(() => m.close());
  mark(m, primary);
  mark(m, third);
  const mix = m.create(-101, 'Late Night & Drive');
  const ticket = m.offer(mix.code, options);
  const ids = {};
  const markup = mixCard(mix, ids, { botUsername: 'VenomMusicBot', inGroup: true, ticket });
  assert.match(markup, /Song &lt;One&gt;/);
  assert.match(markup, /youtube\.com\/watch\?v=abcdefghi_1/);
  assert.match(markup, /Late Night &amp; Drive/);
  assert.match(markup, /≥ 1:05/);
  assert.match(markup, new RegExp('data="vmmix:' + ticket + '"'));
  assert.match(markup, new RegExp('t.me/VenomMusicBot\\?start=mix_' + mix.code));
  assert.match(markup, new RegExp('t.me/VenomMusicBot\\?startgroup=mix_' + mix.code));
  const dm = mixCard(mix, ids, { botUsername: 'VenomMusicBot', inGroup: false, ticket });
  assert.doesNotMatch(dm, /data="vmmix:|Private Actor|Unneeded Artist/);
  const raw = await _normalizeInputRichMessage({}, { _: 'inputPeerChat', chatId: 9 }, { type: 'html', content: markup }, {});
  assert.equal(raw._, 'inputRichMessageHTML');
});

test('recent tracks survive a restart, are scoped to the original group, and expire after 24 hours', t => {
  let now = 3_000;
  const folder = mkdtempSync(join(tmpdir(), 'vm-mix-recent-'));
  const filepath = join(folder, 'mixes.sqlite');
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const first = new Mixtapes(filepath, () => now);
  mark(first, primary, -101);
  mark(first, other, -102);
  mark(first, { ...third, source: 'telegram' }, -101);
  first.close();
  const later = new Mixtapes(filepath, () => now);
  t.after(() => later.close());
  assert.deepEqual(later.create(-101).tracks.map(t => t.id), [primary.id]);
  assert.deepEqual(later.create(-102).tracks.map(t => t.id), [other.id]);
  assert.equal(later.create(-103), undefined);
  later.forget(-102);
  assert.equal(later.create(-102), undefined);
  now += 24 * 60 * 60_000 + 1;
  assert.equal(later.create(-101), undefined);
});

test('recent history keeps the last twelve distinct starts in order, including timestamp ties', t => {
  const m = new Mixtapes(undefined, () => 5_000);
  t.after(() => m.close());
  const ids = Array.from({ length: 15 }, (_, i) => 'abcdefghi' + String(i).padStart(2, '0'));
  for (const id of ids) mark(m, { ...primary, id });
  mark(m, { ...primary, id: ids[5] });
  assert.deepEqual(m.create(-101).tracks.map(t => t.id), [...ids.slice(3).filter((_, i) => i !== 2), ids[5]]);
});

test('confirmed Voice Chat playback feeds Mixtape history, but failed or merely queued tracks do not', async t => {
  const { Rooms } = await import('../dist/playback/rooms.js');
  const m = new Mixtapes();
  t.after(() => m.close());
  const voice = {
    async start(chatId, track) { if (chatId === -102) throw new Error('no call'); return track.seconds; },
    async pause() { return true; }, async resume() { return true; }, async stop() {},
  };
  const player = new Rooms(voice, undefined, undefined, 4, event => m.observe(event));
  await player.enqueueMany(-101, [primary, other]);
  assert.deepEqual(m.create(-101).tracks.map(track => track.id), [primary.id]);
  await assert.rejects(player.enqueue(-102, third), /no call/);
  assert.equal(m.create(-102), undefined);
  await player.close();
});
