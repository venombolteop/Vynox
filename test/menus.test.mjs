import test from 'node:test';
import assert from 'node:assert/strict';
import { homeCard, helpCard, helpTopic, menuCard, statusCard } from '../dist/ui/menus.js';
import { MenuSessions } from '../dist/modules/menu/sessions.js';
import { makePalette, progressIcons } from '../dist/ui/emoji.js';
import { playerCard, searchCard, info } from '../dist/ui/cards.js';
import { editableReply } from '../dist/ui/telegram-rich.js';

const token = 'a1b2c3d4e5f67890';
const ctx = { botUsername: 'VenomNextBot', assistantOnline: true, mediaConfigured: true, owner: false, inGroup: false };
const ids = makePalette(Object.fromEntries(['🎧','🤖','✅','📖','👥','🔎','⏩','📋','⚙️','📊','🟩','⬛']
  .map((glyph, i) => [glyph, { ids: [String(5100000000000000100n + BigInt(i))] }]))).palette;
test('start in a DM and in groups has correct context, links and themed rich buttons', () => {
  const dm = homeCard(ctx, ids, token);
  assert.match(dm, /<aside><i>Voice Chat music · Group tools/);
  assert.match(dm, /<table bordered striped compact>/);
  assert.match(dm, /data="vmnav:a1b2c3d4e5f67890:help"><tg-emoji/);
  assert.match(dm, /https:\/\/t.me\/VenomNextBot\?startgroup=music/);
  assert.doesNotMatch(homeCard({ ...ctx, inGroup: true }, ids, token), /startgroup=/);
  assert.doesNotMatch(homeCard({ ...ctx, botUsername: 'fake"><script>' }, ids, token), /startgroup=|<script>/);
});
test('help topics have commands, paging and owner-only navigation', () => {
  assert.equal(helpTopic('/seek', false), 'control');
  assert.equal(helpTopic('/endmusic', false), 'control');
  assert.equal(helpTopic('/np', false), 'queue');
  assert.equal(helpTopic('/stop', false), undefined);
  assert.match(menuCard('control', ctx, ids, token), /\/end.*\/endmusic/);
  assert.equal(helpTopic('updatestatus', false), undefined);
  assert.equal(helpTopic('updatestatus', true), 'owner');
  assert.match(helpCard(ids, ctx, token), /Playback Controls/);
  assert.doesNotMatch(helpCard(ids, ctx, token), /Owner Tools/);
  const topic = menuCard('queue', ctx, ids, token);
  assert.match(topic, /Music Help · 2 \/ 5/);
  assert.match(topic, /Previous/);
  assert.match(topic, /Next/);
  assert.match(topic, /All Topics/);
  assert.match(helpCard(ids, ctx, token, undefined, true), /Topic not found/);
  assert.match(menuCard('owner', { ...ctx, owner: true }, ids, token), /updatestatus/);
  assert.doesNotMatch(menuCard('owner', ctx, ids, token), /updatestatus/);
});
test('status, search and alerts share theme, and progress uses readable segments irrespective of DB', () => {
  assert.match(statusCard({ ...ctx, inGroup: true, queue: { upcoming: 4, playing: true, paused: true, interrupted: false } }, ids), /Paused/);
  assert.match(searchCard([{ title: 'Music' }], token, ids), /data="vmselect:[^"]+">▶️ 1<\/tg-button/);
  assert.match(info('Playback unavailable','Audio failed',ids), /❌ Playback unavailable/);
  const track = { source: 'sample', id: 'a', title: 'Title', requestedBy: 1, label: 'Name', seconds: 20 };
  const result = playerCard({ pending: [], loop: 'off', votes:0, current:track, paused:false, elapsed:10,run:token }, ids);
  assert.match(result, /:progress">[^<]*0:10 ▰▰▰▰▰▱▱▱▱▱ 0:20<\/tg-button>/);
  assert.doesNotMatch(result, /🟩|⬛/);
  assert.equal(progressIcons(2), '▰▰▱▱▱▱▱▱▱▱');
  assert.equal(progressIcons(0), '▱'.repeat(10));
  assert.equal(progressIcons(10), '▰'.repeat(10));
});
test('menu callbacks are bound to actor, exact message and chat, with TTL and single-flight edits', () => {
  let now = 100;
  const sessions = new MenuSessions(()=>now, 4, 25);
  const t = sessions.open(-123, 44);
  const click = { chat: -123, actor: 44, owner: false, message: 100 };
  assert.equal(sessions.claim(`vmnav:${t}:help`,click), null);
  sessions.bind(t,100);
  assert.equal(sessions.claim(`vmnav:${t}:owner`,click), null);
  assert.equal(sessions.claim(`vmnav:${t}:help`,{ ...click, actor:50 }), null);
  assert.equal(sessions.claim(`vmnav:${t}:help`,{ ...click, message:51 }), null);
  assert.equal(sessions.claim(`vmnav:${t}:help`,{ ...click, chat:45 }), null);
  const first = sessions.claim(`vmnav:${t}:help`,click);
  assert.equal(first.page,'help');
  assert.equal(sessions.claim(`vmnav:${t}:home`,click), null);
  first.release();
  assert.equal(sessions.claim(`vmnav:${t}:home`,click).page,'home');
  now += 30;
  assert.equal(sessions.claim(`vmnav:${t}:help`,click), null);
});
test('premium anchors are group-only, cleaned up and never cause ambiguous card resends', async () => {
  const seen = [];
  const c = { preferAnchor: true, anchor: async () => { seen.push('anchor'); return 90; },
    send: async id => { seen.push(['send',id]); return 91; }, clean: async id => { seen.push(['clean',id]); } };
  await editableReply({ ...c, replyTo: 42 });
  assert.deepEqual(seen, ['anchor',['send',90],['clean',90]]);
  seen.length = 0;
  await editableReply(c);
  assert.deepEqual(seen,[['send',undefined]]);
  seen.length = 0;
  await assert.rejects(editableReply({ ...c, replyTo: 42, send: async id => {
    seen.push(['send',id]); throw new Error('network timeout');
  } }), /network timeout/);
  assert.deepEqual(seen, ['anchor',['send',90],['clean',90]]);
  seen.length = 0;
  await editableReply({ ...c, replyTo: 42, send: async id => {
    seen.push(['send',id]);
    if (id === 90) throw Object.assign(new Error('reply gone'),{ text:'REPLY_TO_INVALID' });
    return 92;
  } });
  assert.deepEqual(seen,['anchor',['send',90],['send',undefined],['clean',90]]);
});
