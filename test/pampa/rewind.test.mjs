// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';
import { RewindStore, rewindCommand } from '../../dist/modules/pampa/community/rewind.js';

const group = { type: 'chat', chatType: 'supergroup', id: -1001, title: 'Secret Room', inputPeer: { _: 'fake' } };
const other = { ...group, id: -1002 };
const member = (id, displayName) => ({ id, displayName, type: 'user', isBot: false, isDeleted: false, inputPeer: { id } });
const alice = member(42, 'Private <Alice>');
const bob = member(51, 'Private <Bob>');
const charlie = member(60, 'Charlie');
const admin = { getChatMember: async () => ({ status: 'admin' }) };
const day = 86_400_000;
const first = Date.UTC(2026, 11, 1);

async function withStore(run) {
  const directory = await mkdtemp(join(tmpdir(), 'pampa-rewind-'));
  const filename = join(directory, 'rewind.sqlite');
  let now = first;
  const store = new RewindStore(filename, () => now);
  try { await run({ store, filename, setNow: (value) => { now = value; } }); }
  finally {
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test('Rewind is opt-in, verified admins only, and turning it off erases only this group’s recap', async () => {
  await withStore(async ({ store }) => {
    const actor = { sender: alice };
    store.record(group.id, alice, bob, 1);
    assert.equal(store.recap(group.id, true).boosts, 0);
    assert.match((await rewindCommand(admin, store, group, actor, '')).featured, /off/);
    const regular = { getChatMember: async () => ({ status: 'member' }) };
    assert.match((await rewindCommand(regular, store, group, actor, 'on')).featured, /verified group admin/);
    assert.match((await rewindCommand(admin, store, group, { sender: { type: 'chat' } }, 'on')).featured, /anonymous/);
    assert.equal(store.enabled(group.id), false);
    assert.match((await rewindCommand(admin, store, group, actor, 'on')).featured, /Rewind is on/);
    store.setEnabled(other.id, true);
    store.record(group.id, alice, bob, 1);
    store.record(other.id, alice, charlie, 1);
    assert.equal(store.recap(group.id, true).boosts, 1);
    assert.match((await rewindCommand(admin, store, group, actor, 'off')).featured, /history was cleared/);
    assert.equal(store.enabled(group.id), false);
    store.setEnabled(group.id, true);
    assert.equal(store.recap(group.id, false).boosts, 0);
    assert.equal(store.recap(group.id, false).received, undefined);
    assert.equal(store.recap(other.id, false).boosts, 1);
  });
});

test('local Rewind spotlights members, but share rendering contains only counts and the bot link', async () => {
  await withStore(async ({ store, setNow }) => {
    store.setEnabled(group.id, true);
    store.record(group.id, alice, bob, 1);
    store.record(group.id, alice, bob, 1);
    store.record(group.id, charlie, alice, 1);
    setNow(first + day);
    store.record(group.id, alice, bob, -1);
    store.record(group.id, charlie, bob, 1);
    store.record(group.id, alice, alice, 1);
    const local = renderView(await rewindCommand(admin, store, group, { sender: alice }, '', 'PampaRobot')).content;
    assert.match(local, /Member spotlight/);
    assert.match(local, /Private &lt;Bob&gt;/);
    assert.match(local, /tg:\/\/user\?id=51/);
    assert.match(local, /Private &lt;Alice&gt;/);
    const share = renderView(await rewindCommand(admin, store, group, { sender: alice }, 'share', 'PampaRobot')).content;
    assert.match(share, /7-DAY TOTAL/);
    assert.match(share, /2026-12-01 · 3 boosts/);
    assert.match(share, /https:\/\/t\.me\/PampaRobot\?startgroup=true/);
    assert.doesNotMatch(share, /tg:\/\/user|Private|Alice|Bob|Charlie|Secret Room|-1001|Member spotlight/);
    const recap = store.recap(group.id, true);
    assert.deepEqual([recap.boosts, recap.dips, recap.received, recap.gave], [4, 1, undefined, undefined]);
    assert.ok(!((await rewindCommand(admin, store, group, { sender: alice }, 'share', 'bad?bot')).buttons));
  });
});

test('weekly recap uses seven UTC dates, and expired aggregate and member rows are pruned on access', async () => {
  await withStore(async ({ store, filename, setNow }) => {
    store.setEnabled(group.id, true);
    store.record(group.id, alice, bob, 1);
    setNow(first + 6 * day);
    assert.equal(store.recap(group.id, true).boosts, 1);
    setNow(first + 7 * day);
    const recap = store.recap(group.id, true);
    assert.match(recap.period, /2026-12-02 → 2026-12-08/);
    assert.equal(recap.boosts, 0);
    store.record(group.id, alice, charlie, 1);
    setNow(first + 14 * day);
    store.recap(group.id, true);
    const db = new DatabaseSync(filename, { readOnly: true });
    try {
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rewind_day').get().n, 1);
      assert.equal(db.prepare('SELECT COUNT(*) AS n FROM rewind_member').get().n, 2);
    } finally { db.close(); }
  });
});
