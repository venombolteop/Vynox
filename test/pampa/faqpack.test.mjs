// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FaqPacks } from '../../dist/modules/pampa/community/faqpack.js';
import { GroupState } from '../../dist/modules/pampa/community/group-state.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const source = { id: -1101, type: 'chat', chatType: 'supergroup', inputPeer: 'source', hasContentProtection: false };
const target = { id: -1102, type: 'chat', chatType: 'supergroup', inputPeer: 'target', hasContentProtection: false };
const actor = { id: 42, type: 'user', isBot: false, isDeleted: false };
const other = { ...actor, id: 43 };
const callbackOf = view => view.buttons[0][0].callback;

function harness() {
  const state = new GroupState(':memory:');
  let now = 1_000_000;
  const faq = new FaqPacks(state, ':memory:', () => now);
  const member = { status: 'admin', permissions: { anonymous: false } };
  const tg = { getChatMember: async () => member };
  const command = (args, chat = source, sender = actor) => faq.command(tg, chat, { sender }, args);
  const tap = (view, chat = source, user = actor) => faq.callback(tg, chat, user, callbackOf(view));
  const publish = async args => {
    const p = await tap(await command('export ' + args));
    assert.equal(p.toast, 'FAQ pack published.');
    return p.view.rows[0][1];
  };
  return { state, faq, member, command, tap, publish,
    tick: delta => { now += delta; },
    close: () => { faq.close(); state.close(); } };
}

test('export previews only chosen notes and escapes their exact text before publishing', async t => {
  const h = harness();
  t.after(h.close);
  const selected = 'Use <read> & click\nSecond line';
  h.state.saveNote(source.id, 'faq', selected);
  h.state.saveNote(source.id, 'secret', 'Unselected private text');
  const preview = await h.command('export #faq');
  const rendered = renderView(preview).content;
  assert.match(rendered, /&lt;read&gt; &amp; click<br>Second line/);
  assert.doesNotMatch(rendered, /Unselected private text|<read>|FAQ-[A-Za-z0-9_-]{24}/);
  assert.match(rendered, /Anyone with the code/);
  const result = await h.tap(preview);
  assert.match(result.view.rows[0][1], /^FAQ-[A-Za-z0-9_-]{24}$/);
  assert.doesNotMatch(renderView(result.view).content, /Unselected private text|1101/);
  const copied = await h.command('import ' + result.view.rows[0][1], target);
  assert.match(renderView(copied).content, /&lt;read&gt; &amp; click<br>Second line/);
  await h.tap(copied, target);
  assert.equal(h.state.getNote(target.id, 'faq'), selected);
  assert.equal(h.state.getNote(target.id, 'secret'), undefined);
});

test('preview and tap require a current named human admin in the bound group', async t => {
  const h = harness();
  t.after(h.close);
  h.state.saveNote(source.id, 'faq', 'Public information');
  assert.equal((await h.command('export faq', source, { ...actor, isBot: true })).buttons, undefined);
  h.member.permissions.anonymous = true;
  assert.equal((await h.command('export faq')).buttons, undefined);
  h.member.permissions.anonymous = false;
  const preview = await h.command('export faq');
  assert.match((await h.tap(preview, target)).toast, /belongs/);
  assert.match((await h.tap(preview, source, other)).toast, /belongs/);
  h.member.status = 'member';
  assert.match((await h.tap(preview)).toast, /current group admin/);
  h.member.status = 'admin';
  const [one, two] = await Promise.all([h.tap(preview), h.tap(preview)]);
  assert.equal([one, two].filter(x => x.toast === 'FAQ pack published.').length, 1);
  assert.match((await h.tap(preview)).toast, /expired|used/);
});

test('stale selection, protection toggles, oversized packs and expired previews never publish', async t => {
  const h = harness();
  t.after(h.close);
  const protectedSource = { ...source, hasContentProtection: true };
  h.state.saveNote(source.id, 'faq', 'Public information');
  assert.match((await h.command('export faq', protectedSource)).featured, /protected/);
  let preview = await h.command('export faq');
  assert.match((await h.tap(preview, protectedSource)).toast, /protected/);
  preview = await h.command('export faq');
  h.state.saveNote(source.id, 'faq', 'Changed after the preview');
  assert.match((await h.tap(preview)).toast, /changed/);
  preview = await h.command('export faq');
  h.tick(181_000);
  assert.match((await h.tap(preview)).toast, /expired/);
  h.state.saveNote(source.id, 'too-long', 'x'.repeat(421));
  assert.equal((await h.command('export too-long')).buttons, undefined);
  assert.equal((await h.command('export faq faq')).buttons, undefined);
  assert.equal((await h.command('export missing')).buttons, undefined);
});

test('imports honor late collisions and group note capacity without overwriting', async t => {
  const h = harness();
  t.after(h.close);
  const destination = { ...target, hasContentProtection: true };
  for (const key of ['faq', 'added', 'full']) h.state.saveNote(source.id, key, 'Original ' + key);
  for (let n = 0; n < 98; n++) h.state.saveNote(target.id, 'existing' + n, 'Old ' + n);
  const code = await h.publish('faq added full');
  const preview = await h.command('import ' + code, destination);
  assert.equal(h.state.getNote(target.id, 'added'), undefined);
  h.state.saveNote(target.id, 'faq', 'Local change after preview');
  const done = await h.tap(preview, destination);
  assert.deepEqual(done.view.rows, [['Added', '#added'], ['Already exists', '#faq'], ['Group note limit', '#full']]);
  assert.equal(h.state.getNote(target.id, 'faq'), 'Local change after preview');
  assert.equal(h.state.getNote(target.id, 'added'), 'Original added');
  assert.equal(h.state.getNote(target.id, 'full'), undefined);
});

test('only source group can revoke and existing import previews respect revocation and expiry', async t => {
  const h = harness();
  t.after(h.close);
  h.state.saveNote(source.id, 'faq', 'Public answer');
  const code = await h.publish('faq');
  assert.equal((await h.command('revoke ' + code, target)).buttons, undefined);
  const pending = await h.command('import ' + code, target);
  const revoke = await h.tap(await h.command('revoke ' + code));
  assert.match(revoke.toast, /revoked/);
  assert.match((await h.tap(pending, target)).toast, /unavailable/);
  assert.equal(h.state.getNote(target.id, 'faq'), undefined);

  const expired = await h.publish('faq');
  h.tick(7 * 86_400_000);
  assert.equal((await h.command('import ' + expired, target)).buttons, undefined);
  for (let i = 0; i < 5; i++) await h.publish('faq');
  assert.match((await h.tap(await h.command('export faq'))).toast, /limit/);
});

test('published codes survive restart but cannot be imported by another bot database', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-faq-'));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  const state = new GroupState(':memory:');
  t.after(() => state.close());
  const tg = { getChatMember: async () => ({ status: 'creator' }) };
  const pathname = join(dir, 'faq.sqlite');
  const one = new FaqPacks(state, pathname);
  const preview = await one.command(tg, source, { sender: actor }, 'export faq');
  assert.equal(preview.buttons, undefined);
  state.saveNote(source.id, 'faq', 'Public answer');
  const selected = await one.command(tg, source, { sender: actor }, 'export faq');
  const published = await one.callback(tg, source, actor, callbackOf(selected));
  const code = published.view.rows[0][1];
  one.close();
  const reopened = new FaqPacks(state, pathname);
  const another = new FaqPacks(state, join(dir, 'another-bot.sqlite'));
  t.after(() => { reopened.close(); another.close(); });
  assert.ok((await reopened.command(tg, target, { sender: actor }, 'import ' + code)).buttons);
  assert.equal((await another.command(tg, target, { sender: actor }, 'import ' + code)).buttons, undefined);
});
