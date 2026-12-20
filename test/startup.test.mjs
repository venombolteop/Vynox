import { config as recoveryConfig } from '../dist/config/env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { chatConfig, isMusicGroup } from '../dist/config/scope.js';
import { makePalette } from '../dist/ui/emoji.js';
import { startupAnnouncer } from '../dist/bot/startup.js';
import { render, plainCard } from '../dist/ui/telegram-rich.js';

test('groups need no configuration, and the logger remains a separate exact destination', () => {
  const scope = chatConfig({ LOGGER_ID: '-1001234567890', VM_LOGGER_CHAT_ID: '-100555', VM_MAX_ACTIVE_GROUPS: '0' });
  assert.equal(scope.loggerId, -100555);
  assert.equal(scope.max, Infinity);
  for (const id of [-123, -999, -1009990001112]) {
    assert.equal(isMusicGroup({ type: 'chat', chatType: 'supergroup', id }), true);
    assert.equal(isMusicGroup({ type: 'chat', chatType: 'channel', id }), false);
  }
  assert.equal(chatConfig({ LOGGER_ID: '-100555', VM_LOGGER_CHAT_ID: 'bad' }).loggerId, undefined);
});

const destination = -1001234567890;
const bot = { id: 7000012345, username: 'NextBot', displayName: 'Music <&> ❤️', isBot: true };
const assistant = { id: 6000012345, username: 'VoiceAssistant', displayName: 'Voice User 🥵 🌵', isBot: false };
const details = { ownerId: 5000012345, emojiCount: 1248, startedAt: new Date('2026-12-09T08:05:00Z'), revision: 'a'.repeat(40),
  emojiFor: makePalette({ '❤': { ids: ['1234'] }, '🥵': { ids: ['5678'] } }).emojiFor };
const privateChat = { id: destination, chatType: 'supergroup', full: {}, raw: {}, inputPeer: 'verified-logger', isMember: true };

test('exact private logger receives the detailed banner-free boot report once', async () => {
  const sent = [];
  const say = startupAnnouncer({
    getFullChat: async id => { assert.equal(id, destination); return privateChat; },
    sendRichMessage: async (peer, request) => { sent.push([peer, request.content]); },
  }, destination, bot, assistant, { BOT: '1234' }, details);
  await say(-100);
  await Promise.all([say(), say(), say()]);
  assert.equal(sent.length, 1);
  const [peer, { content, attachments }] = sent[0];
  assert.equal(peer, 'verified-logger');
  assert.equal(attachments, undefined);
  assert.equal((content.match(/<table/g) ?? []).length, 3);
  assert.equal((content.match(/<aside><i>/g) ?? []).length, 5);
  assert.match(content, /<tg-emoji emoji-id="1234">/);
  assert.match(content, /href="https:\/\/t.me\/NextBot">@NextBot/);
  assert.match(content, /href="https:\/\/t.me\/VoiceAssistant">@VoiceAssistant/);
  assert.match(content, /href="tg:\/\/user\?id=7000012345">Music &lt;&amp;&gt; <tg-emoji emoji-id="1234">❤️<\/tg-emoji><\/a>/);
  assert.match(content, /href="tg:\/\/user\?id=6000012345">Voice User <tg-emoji emoji-id="5678">🥵<\/tg-emoji> 🌵<\/a>/);
  assert.match(content, /<td>7000012345<\/td>/);
  assert.match(content, /<td>6000012345<\/td>/);
  assert.match(content, /tg:\/\/user\?id=5000012345/);
  assert.match(content, /1,248/);
  assert.match(content, /ɪᴅʟᴇ ᴀᴛ ꜱᴛᴀʀᴛᴜᴘ/);
  assert.match(content, /Node.js v24/);
  assert.match(content, /mtcute \d+\.\d+\.\d+/);
  assert.match(content, /NTgCalls \d+\.\d+\.\d+/);
  assert.match(content, /<code>aaaaaaaa<\/code>/);
  assert.match(content, new RegExp('<aside><i>[^<]*<tg-time unix="' + Math.floor(details.startedAt.getTime() / 1000) +
    '" format="wDT">2026-12-09 13:35:00 IST</tg-time></i></aside>'));
  assert.doesNotMatch(content, /<img|<figure|<tg-button|token|password|VenomMusic Next/i);
});

test('unresolved logger retries verification on an exact hint, not an ambiguous send', async () => {
  const logs = [];
  let sends = 0, reads = 0;
  const say = startupAnnouncer({
    getFullChat: async () => { if (++reads === 1) throw new Error('unresolved'); return privateChat; },
    sendRichMessage: async (_peer, request) => {
      sends++;
      assert.match(request.content.content, /ᴍᴜꜱɪᴄ ᴜɴᴀᴠᴀɪʟᴀʙʟᴇ/);
      assert.match(request.content.content, /ᴏꜰꜰʟɪɴᴇ/);
      assert.doesNotMatch(request.content.content, /ɪᴅʟᴇ ᴀᴛ ꜱᴛᴀʀᴛᴜᴘ|ᴀᴜᴛʜᴏʀɪᴢᴇᴅ/);
      throw new Error('Transport timeout');
    },
  }, destination, bot, null, {}, details, message => logs.push(message));
  await say();
  await say(-100222);
  await say(destination);
  await say(destination);
  assert.equal(reads, 2);
  assert.equal(sends, 1);
  assert.equal(logs.length, 2);
});

test('public or linked logger reveals no accounts, IDs or host diagnostics', async () => {
  for (const attrs of [{ username: 'PublicLogs' }, { usernames: [{ active: true }] },
    { full: { linkedChatId: 98 } }, { raw: { hasLink: true } }, { full: undefined }]) {
    const sent = [];
    const say = startupAnnouncer({
      getFullChat: async () => ({ ...privateChat, ...attrs }),
      sendRichMessage: async (_, { content }) => { sent.push(content.content); },
    }, destination, bot, assistant, {}, details);
    await say(destination);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /ʙᴏᴛ ᴀɴᴅ ᴀꜱꜱɪꜱᴛᴀɴᴛ ᴀʀᴇ ᴏɴʟɪɴᴇ/);
    assert.doesNotMatch(sent[0], /<table|NextBot|Voice User|6000012345|Node.js/);
  }
  for (const attrs of [{ id: -999 }, { isMember: false }, { isMin: true }, { chatType: 'channel' }]) {
    let sends = 0;
    const say = startupAnnouncer({
      getFullChat: async () => ({ ...privateChat, ...attrs }),
      sendRichMessage: async () => { sends++; },
    }, destination, bot, assistant, {}, details, () => {});
    await say(destination);
    assert.equal(sends, 0);
  }
});

test('rich protocol fallback keeps a useful plain reply only on explicit rejection', async () => {
  const message = '<h4>Bot online</h4><aside><i>Voice status</i></aside><table><tr><td>Assistant</td><td>Online</td></tr></table>';
  assert.match(plainCard(message), /Assistant · Online/);
  let ordinary = 0;
  await render(message, async () => { throw Object.assign(new Error(), { text: 'RICH_MESSAGE_INVALID' }); }, async text => {
    ordinary++; assert.match(text, /Bot online/);
  });
  assert.equal(ordinary, 1);
  await assert.rejects(render(message, async () => { throw new Error('network timeout'); }, async () => { ordinary++; }));
  assert.equal(ordinary, 1);
});

test('recovery audit: config accepts only a safe numeric owner ID', () => {
  const base = { VM_API_ID: '12345', VM_API_HASH: 'a'.repeat(32) };
  assert.equal(recoveryConfig({ ...base, VM_OWNER_ID: ' 42 ' }).ownerId, 42);
  assert.equal(recoveryConfig({ ...base, VM_OWNER_ID: '9999999999999999' }).ownerId, undefined);
  assert.equal(recoveryConfig({ ...base, VM_OWNER_ID: 'not-a-number' }).ownerId, undefined);
  assert.throws(() => recoveryConfig({ ...base, VM_OWNER_ID: '9999999999999999', VM_ENABLE_UPDATES: '1' }), /VM_OWNER_ID/);
});
