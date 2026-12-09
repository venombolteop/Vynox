// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { SETUP_CALLBACK_PREFIX, SetupPresets } from '../../dist/modules/pampa/community/setup.js';

const chat = { type: 'chat', chatType: 'supergroup', id: -10041, inputPeer: { _:'inputPeerChannel' } };
const otherChat = { ...chat, id: -10042 };
const admin = { type: 'user', id: 1, displayName: 'Admin', isBot: false, isDeleted: false };
const otherAdmin = { ...admin, id: 2 };
const client = { getChatMember: async () => ({ status: 'admin', permissions: {} }) };
const pressed = view => view?.buttons?.[0]?.[0]?.callback;
const preview = (setup, preset, tg = client, actor = admin, group = chat) =>
  setup.command(tg, group, { sender: actor }, preset);
const press = (setup, data, tg = client, actor = admin, group = chat) => setup.callback(tg, group, actor, data);
const withSetup = async fn => {
  let now = 1_000;
  const db = new GroupState(':memory:');
  const setup = new SetupPresets(db, () => now);
  try { await fn(db, setup, delta => { now += delta; }); }
  finally { db.close(); }
};

test('setup lists presets and previews exact changes without writing', async () => {
  await withSetup(async (db, setup) => {
    assert.deepEqual((await preview(setup, '')).rows.map(row => row[1]), ['/setup public', '/setup support', '/setup private']);
    db.setGreeting(chat.id, 'goodbye', true);
    const before = db.setupSnapshot(chat.id);
    const view = await preview(setup, 'Public Community');
    assert.equal(view.title, 'Public Community');
    assert.deepEqual(view.rows, [
      ['Karma', 'Off → On'], ['Member reports', 'Off → On'], ['Goodbye messages', 'On → Off'],
    ]);
    assert.ok(pressed(view).startsWith(SETUP_CALLBACK_PREFIX));
    assert.deepEqual(db.setupSnapshot(chat.id), before);
    assert.match((await preview(setup, 'idk')).featured, /not found/);
  });
});

test('apply and undo are one-use and preserve unrelated settings, report destinations and templates', async () => {
  await withSetup(async (db, setup) => {
    db.setSetting(chat.id, 'log.channel.verified', '-10055');
    db.setSetting(chat.id, 'fsub.channel', '-10056');
    db.setGreetingText(chat.id, 'goodbye', 'Preserve this template');
    db.setLock(chat.id, 'photo', true);
    const key = pressed(await preview(setup, 'private'));
    assert.equal((await press(setup, key, client, otherAdmin)).view, undefined);
    assert.equal((await press(setup, key, client, admin, otherChat)).view, undefined);
    const applied = await press(setup, key);
    assert.equal(applied.view.title, 'Preset applied');
    assert.equal(db.karmaOn(chat.id), true);
    assert.equal(db.greeting(chat.id, 'goodbye').enabled, true);
    assert.equal(db.greeting(otherChat.id, 'goodbye').enabled, false);
    assert.equal(db.setting(chat.id, 'log.channel.verified'), '-10055');
    assert.equal(db.setting(chat.id, 'fsub.channel'), '-10056');
    assert.equal(db.isLocked(chat.id, 'photo'), true);
    assert.equal((await press(setup, key)).view, undefined);
    db.setGreetingText(chat.id, 'goodbye', 'Changed by a later command');
    const undo = pressed(applied.view);
    assert.equal((await press(setup, undo)).view.title, 'Preset undone');
    assert.equal(db.karmaOn(chat.id), false);
    assert.deepEqual(db.greeting(chat.id, 'goodbye'), { enabled: false, text: 'Changed by a later command' });
    assert.equal((await press(setup, undo)).view, undefined);
  });
});

test('apply and undo reject conflicting settings updates, including changes that were reverted', async () => {
  await withSetup(async (db, setup) => {
    const key = pressed(await preview(setup, 'public'));
    db.setSetting(chat.id, 'reports', 'on');
    db.setSetting(chat.id, 'reports', null);
    assert.equal((await press(setup, key)).view.title, 'Settings changed');
    assert.equal(db.karmaOn(chat.id), false);
    const applied = await press(setup, pressed(await preview(setup, 'public')));
    db.setKarmaOn(chat.id, false);
    db.setKarmaOn(chat.id, true);
    assert.equal((await press(setup, pressed(applied.view))).view.title, 'Settings changed');
    assert.equal(db.setting(chat.id, 'reports'), 'on', 'undo cannot partially restore');
    assert.equal(db.karmaOn(chat.id), true);
  });
});

test('setup checks live role, rejects non-human or DMs, and expires buttons', async () => {
  await withSetup(async (db, setup, advance) => {
    const member = { getChatMember: async () => ({ status: 'member' }) };
    assert.equal(pressed(await preview(setup, 'private', member)), undefined);
    assert.equal(pressed(await preview(setup, 'private', client, { ...admin, isBot: true })), undefined);
    assert.equal(pressed(await preview(setup, 'private', client, admin, { type: 'user', id: 1 })), undefined);
    const revoked = pressed(await preview(setup, 'private'));
    assert.match((await press(setup, revoked, member)).toast, /current group admin/);
    advance(180_000);
    assert.match((await press(setup, revoked)).toast, /expired/);
    assert.equal(db.karmaOn(chat.id), false);
    const applied = await press(setup, pressed(await preview(setup, 'private')));
    advance(300_000);
    assert.match((await press(setup, pressed(applied.view))).toast, /expired/);
    assert.equal(db.karmaOn(chat.id), true);
  });
});

test('simultaneous taps cannot double apply the same preset', async () => {
  await withSetup(async (db, setup) => {
    const data = pressed(await preview(setup, 'support'));
    const outcomes = await Promise.all([press(setup, data), press(setup, data)]);
    assert.equal(outcomes.filter(o => o.view?.title === 'Preset applied').length, 1);
    assert.equal(db.setupSnapshot(chat.id).reports.revision, 1);
    assert.equal(pressed(await preview(setup, 'support')), undefined);
  });
});
