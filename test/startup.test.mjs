import test from 'node:test';
import assert from 'node:assert/strict';
import { chatConfig, isMusicGroup } from '../dist/config/scope.js';
import { startupAnnouncer } from '../dist/bot/startup.js';
import { render, plainCard } from '../dist/ui/telegram-rich.js';

test('groups are open by default and old test hints do not silently block other groups', () => {
  const s = chatConfig({ VM_TEST_CHATS: '-1001112223334', LOGGER_ID: '-1001234567890' });
  assert.equal(s.loggerId, -1001234567890);
  assert.equal(s.warmChats.has(-1001112223334), true);
  assert.equal(isMusicGroup({ type: 'chat', chatType: 'supergroup', id: -1009990001112 }, s.allows), true);
  assert.equal(isMusicGroup({ type: 'chat', chatType: 'channel', id: -1009990001112 }, s.allows), false);
  const restricted = chatConfig({ VM_ALLOWED_CHAT_IDS: '-1001112223334', LOGGER_ID: '-1001234567890', VM_LOGGER_CHAT_ID: '-100555' });
  assert.equal(restricted.allows(-1009990001112), false);
  assert.equal(restricted.loggerId, -100555);
  assert.equal(chatConfig({ LOGGER_ID: '-100555', VM_LOGGER_CHAT_ID: 'bad' }).loggerId, undefined);
});

test('exact legacy logger receives one card with the bot and assistant statuses', async () => {
  const sent = [];
  const say = startupAnnouncer({
    getChat: async id => ({ id, chatType: 'supergroup', inputPeer: 'verified-logger' }),
    sendRichMessage: async (peer, request) => { sent.push([peer, request.content.content]); },
  }, -1001234567890, { username: 'NextBot', isBot: true }, { username: 'VoiceAssistant', isBot: false }, false, {});
  await say({ id: -100, peer: 'wrong' });
  await Promise.all([say(), say(), say()]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'verified-logger');
  assert.match(sent[0][1], /@NextBot/);
  assert.match(sent[0][1], /@VoiceAssistant/);
  assert.doesNotMatch(sent[0][1], /token|session|password/i);
});

test('offline or unresolved logger does not block startup and an ambiguous send is never retried', async () => {
  const logs = [];
  let sent = 0;
  const say = startupAnnouncer({
    getChat: async () => { throw new Error('unresolved'); },
    sendRichMessage: async (_peer, request) => {
      sent++;
      assert.match(request.content.content, /Assistant.*Offline/);
      throw new Error('Transport timeout');
    },
  }, -100222, { username: 'NextBot', isBot: true }, null, false, {}, message => logs.push(message));
  await say();
  await say({ id: -100222, peer: 'right' });
  await say({ id: -100222, peer: 'right' });
  assert.equal(sent, 1);
  assert.equal(logs.length, 2);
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
