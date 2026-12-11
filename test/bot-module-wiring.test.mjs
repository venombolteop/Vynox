import assert from 'node:assert/strict';
import test from 'node:test';
import { registerMusicCommands } from '../dist/bot/commands.js';
import { createBrowseHandler } from '../dist/bot/handlers/browse.js';
import { group, human } from '../dist/bot/clients.js';

test('extracted command dispatcher keeps group addressing, reply and cleanup semantics', async () => {
  const calls = [];
  const actor = { id: 41, type: 'user' };
  const chat = { id: -100, type: 'chat', chatType: 'supergroup' };
  const message = text => ({ text, chat, sender: actor, date: new Date(), raw: {} });
  const reply = async () => {};
  let handler;
  registerMusicCommands({
    dispatcher: { onNewMessage: callback => { handler = callback; } },
    group, human, botHandles: ['own_bot'], cfg: { ownerId: 41 }, absent: new Map(),
    know: value => { assert.equal(value, chat); },
    commandReply: m => ({ reply, finish: () => { calls.push(['finish', m.text]); } }),
    async handle(m, groupChat, user, name, args, respond) {
      assert.equal(groupChat, chat);
      assert.equal(user, actor);
      assert.equal(respond, reply);
      calls.push([name, args]);
    },
    send: async () => { assert.fail('standalone send'); },
  });
  for (const text of ['/play song', '/play@own_bot other', '/play@another_bot ignore']) handler(message(text));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [
    ['play', 'song'], ['play', 'other'], ['finish', '/play song'], ['finish', '/play@own_bot other'],
  ]);
});

test('extracted previews read the current media provider after a managed refresh', async () => {
  const queries = [];
  const replies = [];
  const provider = name => ({ async candidates(query, owner) {
    queries.push([name, query, owner]);
    return { tracks: [] };
  } });
  const mediaState = { current: provider('before') };
  const browse = createBrowseHandler({
    cfg: { ownerId: 41 }, emoji: {}, mediaState, send: async (_message, card) => { replies.push(card); },
  });
  const dm = { id: 41, type: 'user' };
  const message = { chat: dm, sender: dm };
  await browse(message, 'search', 'one');
  mediaState.current = provider('after');
  await browse(message, 'search', 'two');
  assert.deepEqual(queries, [['before', 'one', true], ['after', 'two', true]]);
  assert.equal(replies.length, 2);
});
