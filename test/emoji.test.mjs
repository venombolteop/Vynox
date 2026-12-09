import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makePalette, loadEmojiPalette, premiumIcon } from '../dist/ui/emoji.js';
import { playerCard, helpCard, lyricsCard } from '../dist/ui/cards.js';
import { updateCard } from '../dist/modules/update/controller.js';
import { render } from '../dist/ui/telegram-rich.js';

const ids = { music: '5170245200409644210', pause: '5170245200409644211', clock: '5170245200409644212',
  update: '5170245200409644213', lyrics: '5170245200409644214', manual: '5170245200409644215' };
const db = { '🎵': { ids: [ids.music] }, '⏸️': { ids: [ids.pause] }, '🕒': { ids: [ids.clock] },
  '🔄': { ids: [ids.update] }, '🎤': { ids: [ids.lyrics] }, '🎧': { ids: [5170245200409644209] },
  '▶️': { ids: ['9223372036854775808', 5] }, '<script>': { ids: [ids.manual] }, '🚀🧨': { ids: [ids.manual] } };
test('Pampa-compatible catalogue uses exact and nearby glyphs, ignoring lossy or oversized document IDs', () => {
  const { palette, entries } = makePalette(db, { PLAY: ids.manual, PAUSE: ids.manual });
  assert.equal(entries, 5);
  assert.match(premiumIcon('MUSIC', palette), new RegExp(ids.music + '">🎵'));
  assert.match(premiumIcon('PAUSE', palette), new RegExp(ids.pause + '">⏸️'));
  // PLAY can use the catalogue's 🎵 as a nearby fallback before a manual ID.
  assert.match(premiumIcon('PLAY', palette), new RegExp(ids.music));
  assert.equal(premiumIcon('MUSIC', makePalette({}, {}).palette), '🎧');
  assert.match(premiumIcon('PLAY', makePalette({}, { PLAY: ids.manual }).palette), new RegExp(ids.manual));
});
test('cards, tables, rich callbacks and update cards all use the same loaded palette', () => {
  const { palette } = makePalette(db);
  const view = { loop: 'off', votes: 0, pending: [], paused: false, elapsed: 2, run: '1234567890abcdef',
    current: { source: 'sample', id: 'a', title: 'A', requestedBy: 42, label: 'Name', seconds: 10 } };
  const card = playerCard(view, palette);
  assert.match(card, new RegExp('<h4><tg-emoji emoji-id="' + ids.music));
  assert.match(card, new RegExp('<td><tg-emoji emoji-id="' + ids.clock));
  assert.match(card, new RegExp('data="vm:1234567890abcdef:pause"><tg-emoji emoji-id="' + ids.pause));
  assert.match(helpCard(palette), /<td><tg-emoji/);
  assert.match(lyricsCard('Song', 'Line', palette), new RegExp(ids.lyrics));
  assert.match(updateCard('queued', palette), new RegExp(ids.update));
});
test('local catalogue loading tolerates missing, malformed or symlinked files without exposing a path', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vm-emoji-'));
  try {
    const path = join(dir, 'smart_emoji_db.json');
    assert.equal((await loadEmojiPalette(path)).entries, 0);
    await writeFile(path, 'not JSON');
    assert.equal((await loadEmojiPalette(path)).entries, 0);
    await writeFile(path, JSON.stringify(db));
    assert.equal((await loadEmojiPalette(path)).entries, 5);
    await symlink(path, join(dir, 'link'));
    assert.equal((await loadEmojiPalette(join(dir, 'link'))).entries, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('definite premium rejection falls back once without retrying ambiguous Telegram sends', async () => {
  const content = '<h4>' + premiumIcon('MUSIC', makePalette(db).palette) + '</h4>';
  const sends = [];
  await render(content, async card => {
    sends.push(card.content);
    if (sends.length === 1) throw Object.assign(new Error('Rejected'), { text: 'CUSTOM_EMOJI_NOT_ALLOWED' });
  });
  assert.deepEqual(sends, [content, '<h4>🎵</h4>']);
  let attempts = 0;
  await assert.rejects(render(content, async () => { attempts++; throw new Error('Transport timed out'); }), /timed out/);
  assert.equal(attempts, 1);
});
