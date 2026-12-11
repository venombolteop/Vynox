import test from 'node:test';
import assert from 'node:assert/strict';
import { Dispatcher, PropagationAction } from '@mtcute/dispatcher';
import { PeersIndex } from '@mtcute/core';
import { readBotCommand } from '../dist/bot/command-input.js';
import { bindOwnerCommand } from '../dist/bot/owner-command-routing.js';
import { ownerScope } from '../dist/modules/update/controller.js';
import { testReportRequest } from '../dist/modules/update/test-report.js';

const handles = ['TestBot', 'AnotherHandle'];
const event = { add() {}, remove() {} };
const makeDispatcher = () => Dispatcher.for({ onUpdate: event, onRawUpdate: event });
const peers = PeersIndex.from({ users: [72, 73].map(id => ({ _: 'user', id, firstName: 'Test User' })) });
const message = (d, text, userId = 72) => d.dispatchUpdateNow({ name: 'new_message', data: { _peers: peers, raw: {
  _: 'message', id: 5, date: 1796978945, message: text, fromId: { _: 'peerUser', userId }, peerId: { _: 'peerUser', userId },
} } });

test('reproduces the silent update commands on the old same-group unfiltered dispatcher setup', async () => {
  const d = makeDispatcher(), seen = [];
  d.onNewMessage(m => { if (readBotCommand(m.text, handles)?.word === 'logger') seen.push('logger'); }, -2);
  d.onNewMessage(m => { if (readBotCommand(m.text, handles)?.word === 'updatestatus') seen.push('status'); }, -2);
  d.onNewMessage(m => { if (readBotCommand(m.text, handles)?.word === 'ping') seen.push('ping'); });
  await message(d, '/updatestatus');
  await message(d, '/ping');
  assert.deepEqual(seen, ['ping']);
});
test('real dispatcher routes each owner command once, preserves owner checks, and leaves unrelated commands alone', async () => {
  const d = makeDispatcher(), seen = [];
  const owner = m => ownerScope(m)?.userId === 72;
  bindOwnerCommand(d, handles, ['logger'], (m, input) => {
    if (owner(m)) { seen.push(input.word); return PropagationAction.Stop; }
  });
  bindOwnerCommand(d, handles, ['update', 'updatestatus'], (m, input) => {
    if (owner(m)) { seen.push(input.word); return PropagationAction.Stop; }
  });
  bindOwnerCommand(d, handles, ['test'], m => {
    if (testReportRequest(m, 72, handles)) { seen.push('test'); return PropagationAction.Stop; }
  });
  d.onNewMessage(m => {
    const word = readBotCommand(m.text, handles)?.word;
    if (word === 'ping' || word === 'status') seen.push(word);
  });
  for (const text of ['/update', '/updatestatus@AnotherHandle', '/test file', '/logger', '/ping', '/status',
    '/updatestatus@WrongBot', '/test wrong']) await message(d, text);
  await message(d, '/update', 73);
  await message(d, '/test file', 73);
  assert.deepEqual(seen, ['update', 'updatestatus', 'test', 'logger', 'ping', 'status']);
});
