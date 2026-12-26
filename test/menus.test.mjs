import test from 'node:test';
import assert from 'node:assert/strict';
import { homeCard, helpCard, helpTopic, menuCard, statusCard, helpForInput } from '../dist/ui/menus.js';
import { MenuSessions } from '../dist/modules/menu/sessions.js';
import { makePalette, progressIcons } from '../dist/ui/emoji.js';
import { playerCard, searchCard, info } from '../dist/ui/cards.js';
import { stableReply } from '../dist/ui/telegram-rich.js';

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
  assert.match(helpCard(ids, ctx, token), /Music Lab/);
  assert.match(menuCard('lab', ctx, ids, token), /cmd_visualizer/);
  assert.doesNotMatch(helpCard(ids, ctx, token), /Owner Tools/);
  const topic = menuCard('queue', ctx, ids, token);
  assert.match(topic, /Music Help · 2 \/ 6/);
  assert.match(topic, /Previous/);
  assert.match(topic, /Next/);
  assert.match(topic, /All Topics/);
  assert.match(helpCard(ids, ctx, token, undefined, true), /Topic not found/);
  assert.match(menuCard('owner', { ...ctx, owner: true }, ids, token), /updatestatus/);
  assert.doesNotMatch(menuCard('owner', ctx, ids, token), /updatestatus/);
});
test('status, search and alerts share theme, and progress uses readable segments irrespective of DB', () => {
  assert.match(statusCard({ ...ctx, owner: true, privateStatus: true }, ids), /Venom Media API/);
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
test('native replies keep the original anchor without creating and deleting a temporary premium message', async () => {
  const seen = [];
  const send = async id => { seen.push(id); return 91; };
  assert.deepEqual(await stableReply(42, undefined, send), { sent: 91, replyTo: 42 });
  assert.deepEqual(await stableReply(42, 23, send), { sent: 91, replyTo: 23 });
  assert.deepEqual(seen, [42, 23]);
  seen.length = 0;
  await assert.rejects(stableReply(42, 23, async id => {
    seen.push(id); throw new Error('network timeout');
  }), /network timeout/);
  assert.deepEqual(seen, [23]);
  seen.length = 0;
  assert.deepEqual(await stableReply(42, 23, async id => {
    seen.push(id);
    if (id === 23) throw Object.assign(new Error('reply gone'), { text: 'REPLY_TO_INVALID' });
    return 92;
  }), { sent: 92, replyTo: 42 });
  assert.deepEqual(seen, [23, 42]);
  seen.length = 0;
  assert.deepEqual(await stableReply(42, undefined, async id => {
    seen.push(id);
    if (id === 42) throw Object.assign(new Error('reply gone'), { text: 'REPLY_MESSAGE_ID_INVALID' });
    return 92;
  }, [40]), { sent: 92, replyTo: 40 });
  assert.deepEqual(seen, [42, 40]);
  seen.length = 0;
  await assert.rejects(stableReply(42, undefined, async id => {
    seen.push(id);
    throw Object.assign(new Error('reply gone'), { text: 'REPLY_MESSAGE_ID_INVALID' });
  }), /No live Telegram reply target/);
  assert.deepEqual(seen, [42]);
});

test('personal welcome starts with a safe mention and keeps public rich links in home navigation', async () => {
  const { welcomeLinks } = await import('../dist/config/welcome-links.js');
  const { renderUi } = await import('../dist/ui/telegram-rich.js');
  const { _normalizeInputRichMessage } = await import('../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js');
  const welcome = {
    actor: { id: 42, displayName: 'Real <User> & Co.' },
    bot: { id: 456, displayName: 'Real Venom Bot' },
    links: welcomeLinks({ VM_LOGGER_CHAT_ID: '-10011111111' }, 7048354045),
  };
  const markup = menuCard('home', { ...ctx, welcome }, ids, token);
  assert.match(markup, /^<h4>.* Hey <a href="tg:\/\/user\?id=42">Real &lt;User&gt; &amp; Co\.<\/a>!/);
  assert.match(markup, /I am <a href="tg:\/\/user\?id=456">Real Venom Bot<\/a>/);
  assert.match(markup, /I play music in Telegram Voice Chats and help manage your groups/);
  for (const url of ['https://t.me/ll_dark_poison_ll', 'https://t.me/TomatoFist', 'https://t.me/venom_chatting', 'https://github.com/venombolteop/VenomMusic']) {
    assert.ok(markup.includes('type="url"'));
    assert.ok(markup.includes('url="' + url + '"'));
  }
  assert.match(markup, /data="vmnav:a1b2c3d4e5f67890:help"/);
  assert.doesNotMatch(markup, /VenomMusic-Next|10011111111|:grouphelp"|Group Tools<\/tg-button>/);
  assert.match(markup, /<code>\/grouphelp<\/code>/);
  const styled = await renderUi(markup, async content => content, undefined, undefined, ids);
  assert.match(styled.content, /ʜᴇʏ <a href="tg:\/\/user\?id=42">Real &lt;User&gt; &amp; Co\.<\/a>/);
  assert.match(styled.content, /ɪ ᴀᴍ <a href="tg:\/\/user\?id=456">Real Venom Bot<\/a>/);
  assert.equal((await _normalizeInputRichMessage({}, { _: 'inputPeerChat', chatId: 9 }, styled, {}))._, 'inputRichMessageHTML');
});

test('welcome links accept public overrides and never include private invites or a logger address', async () => {
  const { welcomeLinks } = await import('../dist/config/welcome-links.js');
  const links = welcomeLinks({ VM_OWNER_PROFILE: ' @TestOwner ', VM_SUPPORT_CHANNEL: 'https://t.me/+Invite',
    VM_SUPPORT_GROUP: 'https://t.me/DevGroup/', LOGGER_ID: '-10011111111' }, 55);
  assert.equal(links.owner, 'https://t.me/TestOwner');
  assert.equal(links.channel, 'https://t.me/TomatoFist');
  assert.equal(links.group, 'https://t.me/DevGroup');
  assert.equal(welcomeLinks({ VM_OWNER_PROFILE: 'https://t.me.evil.example/Owner' }, 55).owner, 'tg://user?id=55');
});

test('status shows standalone YouTube even when the Media API is not configured', () => {
  const card = menuCard('status', { ...ctx, owner: true, privateStatus: true, localYoutube: true, mediaConfigured: false }, ids, token);
  assert.match(card, /Local yt-dlp/);
  assert.doesNotMatch(card, /Local files and Telegram audio only/);
  assert.match(menuCard('status', { ...ctx, owner: true, privateStatus: true, localYoutube: true, mediaConfigured: true }, ids, token), /Configured · lyrics/);
});

test('status separates Media API selection from detected local tools without exposing paths', () => {
  const card = menuCard('status', { ...ctx, owner: true, privateStatus: true, mediaConfigured: true, localYoutube: false,
    mediaTools: { ytDlp: true, runtimes: ['Node', 'Deno'], ffmpeg: true, aria2: false, wpc: 'detected' } }, ids, token);
  assert.match(card, /YouTube source/);
  assert.match(card, /Venom Media API/);
  assert.match(card, /yt-dlp/);
  assert.match(card, /Node · Deno/);
  assert.match(card, /Detected · inactive/);
});

test('status button, help, commands and old callbacks require the exact owner DM', async () => {
  const { mayReadPrivateStatus } = await import('../dist/config/scope.js');
  const { parseCommand } = await import('../dist/modules/music/access.js');
  const owner = { type: 'user', id: 55 };
  const stranger = { type: 'user', id: 66 };
  const group = { type: 'chat', id: -123, chatType: 'supergroup' };
  const channel = { type: 'chat', id: -124, chatType: 'channel' };
  assert.equal(mayReadPrivateStatus(owner, owner, 55), true);
  assert.equal(mayReadPrivateStatus(stranger, stranger, 55), false);
  assert.equal(mayReadPrivateStatus(stranger, owner, 55), false);
  assert.equal(mayReadPrivateStatus(group, owner, 55), false);
  assert.equal(mayReadPrivateStatus(channel, undefined, 55), false);
  assert.equal(mayReadPrivateStatus(owner, { ...owner, isBot: true }, 55), false);
  assert.equal(parseCommand('/health').name, 'status');

  const ownerDm = { ...ctx, owner: true, privateStatus: true };
  const ownerGroup = { ...ctx, owner: true, inGroup: true };
  for (const publicCtx of [ctx, ownerGroup]) {
    assert.doesNotMatch(homeCard(publicCtx, ids, token), /:status"/);
    assert.doesNotMatch(menuCard('settings', publicCtx, ids, token), /\/status|cmd_status/);
    assert.doesNotMatch(menuCard('owner', publicCtx, ids, token), /\/status|cmd_status/);
    assert.doesNotMatch(helpForInput(ids, publicCtx, 'health', token), /Music status|\/status/);
    assert.doesNotMatch(statusCard(publicCtx, ids), /YouTube source|Media API|FFmpeg/);
  }
  assert.match(homeCard(ownerDm, ids, token), /:status"/);
  assert.match(helpForInput(ids, ownerDm, 'status', token), /Owner DM only/);

  const menus = new MenuSessions();
  for (const [chat, allowed] of [[55, true], [-123, false]]) {
    const id = menus.open(chat, 55);
    menus.bind(id, 22);
    for (const page of ['status', 'cmd_status']) {
      const hit = menus.claim('vmnav:' + id + ':' + page, { chat, actor: 55, owner: true, privateStatus: allowed, message: 22 });
      assert.equal(!!hit, allowed);
      hit?.release();
    }
  }
});

test('status identifies the local fallback while the configured API remains primary', () => {
  const card = menuCard('status', { ...ctx, owner: true, privateStatus: true, mediaConfigured: true,
    fallbackYoutube: true }, ids, token);
  assert.match(card, /Venom Media API · local yt-dlp fallback ready/);
  assert.match(card, /Configured · playback and lyrics/);
});
