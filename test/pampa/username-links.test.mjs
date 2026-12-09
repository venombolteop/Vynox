// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { renderView, telegramUsername, telegramUsernames } from '../../dist/modules/pampa/ui/cards.js';
import { settingsView, startupView, ageView } from '../../dist/modules/pampa/ui/help.js';

test('only validated Telegram fields link to exact @handles, even inside a rich table', () => {
  const href = (handle) => `<a href="https://t.me/${handle}">@${handle}</a>`;
  const card = renderView({ title: 'Group', rows: [
    ['Username', telegramUsernames(['@VenomChat', 'VENOMCHAT', 'MirrorLink', 'joinchat/secret', 'Another?next=evil'], '<safe>')],
    ['Description', 'Typed @OtherUser'],
    ['Invalid', telegramUsername('name"><script>')],
  ] });
  assert.equal(card.skipEntityDetection, true, 'do not linkify user-written text');
  assert.ok(card.content.includes(`&lt;safe&gt; · ${href('VenomChat')} · ${href('MirrorLink')}`));
  assert.ok(card.content.includes('<td>Typed @OtherUser</td>'));
  for (const unexpected of ['VENOMCHAT', 'joinchat/secret', '?next=evil', '<script>', 'https://t.me/OtherUser']) {
    assert.ok(!card.content.includes(unexpected));
  }
});

test('verified bot and force-subscribe handles are linked in auxiliary cards', () => {
  const start = startupView({ username: 'PampaRobot', startedAt: new Date(0), bootMs: 20 });
  assert.ok(renderView(start).content.includes('<a href="https://t.me/PampaRobot">@PampaRobot</a>'));
  assert.equal(start.buttons, undefined);
  const settings = settingsView({ fsub: 'PampaUpdates', goodbye: false, locks: 0, blacklist: 0,
    filters: 0, approved: 0, karma: false, reports: false });
  assert.ok(renderView(settings).content.includes('<a href="https://t.me/PampaUpdates">@PampaUpdates</a>'));
  const age = ageView({ source: 'unknown', botUsername: 'PampaExampleBot', detail: 'Testing' });
  assert.ok(renderView(age).content.includes('<a href="https://t.me/PampaExampleBot">@PampaExampleBot</a>'));
});
