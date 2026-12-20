import test from 'node:test';
import assert from 'node:assert/strict';
import { temporaryPlayReply } from '../dist/bot/play-reply-anchor.js';

function setup(changes = {}) {
  const history = [];
  const calls = {
    command: 10,
    cleanCommand: true,
    create: async () => { history.push('emoji'); return { id: 11 }; },
    send: async id => { history.push(['reply', id]); return { id: 12, replyTo: id }; },
    confirmed: (card, id) => card.replyTo === id,
    remove: async id => { history.push(['remove', id]); },
    ...changes,
  };
  return { calls, history };
}

test('temporary /play reply confirms the existing card before removing the command and bot emoji', async () => {
  const { calls, history } = setup();
  const result = await temporaryPlayReply(calls);
  await result.cleanup;
  assert.deepEqual(history, ['emoji', ['reply', 11], ['remove', 10], ['remove', 11]]);
  assert.equal(result.sent.id, 12);
  assert.equal(result.temporary, true);
});

test('a definitively rejected quote removes only the emoji before permitting normal reply recovery', async () => {
  const { calls, history } = setup({ send: async () => { throw { text: 'QUOTE_TEXT_INVALID' }; } });
  assert.equal(await temporaryPlayReply(calls), undefined);
  assert.deepEqual(history, ['emoji', ['remove', 11]]);
});

test('unconfirmed sends do not retry or remove either reply target', async () => {
  const { calls, history } = setup({ send: async () => { throw new Error('timeout'); } });
  await assert.rejects(temporaryPlayReply(calls), /timeout/);
  assert.deepEqual(history, ['emoji']);
  const ambiguousAnchor = setup({ create: async () => { throw new Error('timeout'); } });
  await assert.rejects(temporaryPlayReply(ambiguousAnchor.calls), /timeout/);
  assert.deepEqual(ambiguousAnchor.history, []);
});

test('a delivered card without Telegram reply confirmation is not duplicated or cleaned up', async () => {
  const { calls, history } = setup({ confirmed: () => false });
  assert.equal((await temporaryPlayReply(calls)).temporary, false);
  assert.deepEqual(history, ['emoji', ['reply', 11]]);
});

test('missing premium capability falls back without creating a normal emoji', async () => {
  const { calls, history } = setup({ create: async () => { throw { text: 'PREMIUM_ACCOUNT_REQUIRED' }; } });
  assert.equal(await temporaryPlayReply(calls), undefined);
  assert.deepEqual(history, []);
});

test('a failed command deletion does not remove the card or prevent bot emoji cleanup', async () => {
  const { calls, history } = setup();
  calls.remove = async id => {
    history.push(['remove', id]);
    if (id === 10) throw new Error('CHAT_ADMIN_REQUIRED');
  };
  const result = await temporaryPlayReply(calls);
  await result.cleanup;
  assert.deepEqual(history, ['emoji', ['reply', 11], ['remove', 10], ['remove', 11]]);
});
