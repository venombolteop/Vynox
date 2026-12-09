import test from 'node:test';
import assert from 'node:assert/strict';
import { chatConfig } from '../dist/config/scope.js';
import { canCleanCommand, cleanHandledCommand } from '../dist/bot/command-cleanup.js';

const incoming = { id: 13, chat: { type: 'chat', id: -10013, chatType: 'supergroup' }, isOutgoing: false,
  raw: { _: 'message', message: '/play@ExampleBot Song', replyTo: { replyToMsgId: 10 } } };

test('cleanup accepts only the original incoming group text command, including a reply to a track', () => {
  assert.equal(canCleanCommand(incoming, chatConfig({}).cleanCommands), true);
  assert.equal(canCleanCommand(incoming, chatConfig({ VM_CLEAN_COMMANDS: '0' }).cleanCommands), false);
  assert.equal(canCleanCommand({ ...incoming, isOutgoing: true }, true), false);
  assert.equal(canCleanCommand({ ...incoming, chat: { type: 'user', id: 101 } }, true), false);
  assert.equal(canCleanCommand({ ...incoming, chat: { ...incoming.chat, chatType: 'channel' } }, true), false);
  for (const attrs of [{ _: 'messageService' }, { fwdFrom: {} }, { pinned: true }, { viaBotId: 99 },
    { message: 'Not a command' }, { media: { _: 'messageMediaDocument' } }])
    assert.equal(canCleanCommand({ ...incoming, raw: { ...incoming.raw, ...attrs } }, true), false);
  assert.equal(canCleanCommand({ ...incoming, raw: { ...incoming.raw, media: { _: 'messageMediaWebPage' } } }, true), true);
});

test('a confirmed result removes exactly the command ID, never the track or result; rejection is not retried', async () => {
  const removed = [];
  const remove = async id => { removed.push(id); throw new Error('CHAT_ADMIN_REQUIRED'); };
  await cleanHandledCommand(incoming.id, undefined, remove);
  await cleanHandledCommand(incoming.id, incoming.id, remove);
  assert.deepEqual(removed, []);
  await cleanHandledCommand(incoming.id, 15, remove);
  assert.deepEqual(removed, [incoming.id]);
});
