import assert from 'node:assert/strict';
import test from 'node:test';
import { playerCard } from '../dist/ui/cards.js';
import { styleRichUi } from '../dist/ui/small-caps.js';
import { renderView } from '../dist/modules/pampa/ui/cards.js';
import { startView, statsView, startupView } from '../dist/modules/pampa/ui/help.js';
import { helpExamples } from '../dist/modules/pampa/ui/help-examples.js';
import { diagnosticsView } from '../dist/modules/pampa/diagnostics/runtime-logs.js';

test('Now Playing uses the authenticated bot display name without styling it as interface copy', () => {
  const bot = { id: 1234, displayName: 'My & Bot <Name> 🎧' };
  const current = { source: 'api', id: 'abcdefghijk', title: 'A Song', requestedBy: 2468, label: 'A Member' };
  const view = { current, pending: [], elapsed: 3, paused: false, votes: 0, loop: 'off' };
  for (const video of [false, true]) {
    const card = styleRichUi(playerCard({ ...view, current: { ...current, video } }, {}, false, bot,
      glyph => glyph === '🎧' ? '5170245200409644210' : undefined));
    assert.match(card, /<a href="tg:\/\/user\?id=1234">My &amp; Bot &lt;Name&gt; <tg-emoji emoji-id="5170245200409644210">🎧<\/tg-emoji><\/a>/);
    assert.doesNotMatch(card, /<Name>|pampa|venommusic/i);
  }
});

test('group help, logs, and stats do not leak inherited branding or unrelated destinations', () => {
  const name = 'My & Bot';
  const stats = statsView({ platform: 'Linux', kernel: '6.0', arch: 'x64', nodeVersion: '24', mtCuteVersion: '0.32',
    ramUsedGiB: 1, ramTotalGiB: 4, diskUsedGiB: 2, diskTotalGiB: 50, coresPhysical: null, coresLogical: 2, cpuGhz: null }, {
    displayName: name, username: 'CustomBot', botId: 1234, uptimeMs: 100, rssMb: 42,
    chats: 0, notes: 0, warnings: 0, filters: 0, approvals: 0, karma: 0, afk: 0,
  });
  const html = renderView(stats).content;
  const mention = '<a href="tg://user?id=1234">My &amp; Bot</a>';
  assert.ok(html.includes(mention));
  assert.match(html, /https:\/\/t\.me\/CustomBot/);
  assert.ok(renderView(startupView({ botId: 1234, displayName: name, startedAt: new Date(0), bootMs: 42 })).content.includes(mention));
  const legacyWelcome = renderView(startView(name, { botId: 1234 })).content;
  assert.equal(legacyWelcome.split(mention).length - 1, 2, 'name links in both heading and introduction');
  assert.doesNotMatch(renderView(diagnosticsView([], 'usage')).content, /pampa/i);
  assert.doesNotMatch(helpExamples.get('hyperlink').join(' '), /pampa|telegram\.me|t\.me/i);
});
