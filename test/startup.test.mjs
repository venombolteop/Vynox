import test from 'node:test';
import assert from 'node:assert/strict';
import { chatConfig, isMusicGroup } from '../dist/config/scope.js';
import { config } from '../dist/config/env.js';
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

test('config accepts only a safe numeric owner ID', () => {
  const base = { VM_API_ID: '12345', VM_API_HASH: 'a'.repeat(32) };
  assert.equal(config({ ...base, VM_OWNER_ID: ' 42 ' }).ownerId, 42);
  assert.equal(config({ ...base, VM_OWNER_ID: '9999999999999999' }).ownerId, undefined);
  assert.equal(config({ ...base, VM_OWNER_ID: 'not-a-number' }).ownerId, undefined);
  assert.throws(() => config({ ...base, VM_OWNER_ID: '9999999999999999', VM_ENABLE_UPDATES: '1' }), /VM_OWNER_ID/);
});

test('exact legacy logger receives one card with the bot and assistant statuses', async () => {
  const sent = [];
  const say = startupAnnouncer({
    getChat: async id => ({ id, chatType: 'supergroup', inputPeer: 'verified-logger' }),
    sendRichMessage: async (peer, request) => { sent.push([peer, request.content.content]); },
  }, -1001234567890, { username: 'NextBot', isBot: true }, { username: 'VoiceAssistant', isBot: false }, {});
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
  }, -100222, { username: 'NextBot', isBot: true }, null, {}, message => logs.push(message));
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
