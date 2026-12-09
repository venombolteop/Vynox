// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatMode, commandTarget, TapGuard } from '../../dist/modules/pampa/ui/delivery.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { rulesView } from '../../dist/modules/pampa/ui/cards.js';
import { mayManageRules, normalizeRules, RulesStore } from '../../dist/modules/pampa/community/rules.js';
import { commandArgument } from '../../dist/modules/pampa/commands.js';

test('commands use real replies in DMs and groups; only groups get topic metadata', () => {
  assert.equal(chatMode({ type: 'user', isBot: false }), 'dm');
  assert.equal(chatMode({ type: 'user', isBot: true }), null);
  assert.equal(chatMode({ type: 'chat', chatType: 'channel' }), null);
  assert.equal(chatMode({ type: 'chat', chatType: 'supergroup' }), 'group');
  assert.deepEqual(commandTarget('dm', 24, 12), { replyTo: 24, mustReply: true });
  assert.deepEqual(commandTarget('group', 24, 12), { replyTo: 24, mustReply: true, threadId: 12 });
  assert.deepEqual(commandTarget('group', 24, 1), { replyTo: 24, mustReply: true });
});

test('callback guard blocks double taps and isolates groups', () => {
  let now = 10000;
  const guard = new TapGuard(() => now);
  assert.ok(guard.tryEnter(-100));
  assert.ok(!guard.tryEnter(-100));
  assert.ok(guard.tryEnter(-200));
  guard.leave(-100);
  assert.ok(!guard.tryEnter(-100));
  now += 1200;
  assert.ok(guard.tryEnter(-100));
});

test('rules persist per chat, only verified admins qualify, and special text renders literally', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-rules-test-'));
  try {
    const store = new RulesStore(dir);
    assert.equal(await store.get(-100), undefined);
    await store.set(-100, ' First line\r\n<tg-button> & no spam ');
    assert.equal(await new RulesStore(dir).get(-100), 'First line\n<tg-button> & no spam');
    assert.equal((await stat(join(dir, 'rules--100.txt'))).mode & 0o777, 0o600);
    assert.equal(await store.get(-101), undefined);
    const html = renderView(rulesView(true, await store.get(-100)), {}, 'rules').content;
    assert.match(html, /&lt;tg-button&gt; &amp; no spam/);
    assert.doesNotMatch(renderView(rulesView(false, 'other group rules')).content, /other group rules/);
    await store.clear(-100);
    await store.clear(-100);
    assert.equal(await store.get(-100), undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  for (const status of ['creator', 'admin']) assert.ok(mayManageRules(status));
  for (const status of [undefined, 'member', 'restricted', 'banned']) assert.ok(!mayManageRules(status));
  assert.equal(normalizeRules('x\n'.repeat(21)), null);
  assert.equal(normalizeRules('a'.repeat(1801)), null);
});

test('command arguments preserve replies and strip an addressed bot username', () => {
  assert.equal(commandArgument('/save@PampaBot first <value>'), 'first <value>');
  assert.equal(commandArgument('/pin'), '');
});
