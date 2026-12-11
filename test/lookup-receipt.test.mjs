import test from 'node:test';
import assert from 'node:assert/strict';
import { lookupWithReceipt } from '../dist/bot/lookup-receipt.js';

test('read-only source lookup overlaps a delayed reply but no caller can use it before the receipt', async () => {
  const reply = Promise.withResolvers();
  const lookup = Promise.withResolvers();
  const ran = Promise.withResolvers();
  let callerResumed = false;
  const flow = lookupWithReceipt(() => { ran.resolve(); return lookup.promise; }, () => reply.promise)
    .then(value => { callerResumed = true; return value; });
  await ran.promise;
  lookup.resolve('track');
  await Promise.resolve();
  assert.equal(callerResumed, false);
  reply.resolve('sent');
  const { receipt, result } = await flow;
  assert.equal(receipt, 'sent');
  assert.deepEqual(await result, { ok: true, value: 'track' });
});

test('a failed reply never returns a track and a late lookup rejection is safely handled', async () => {
  const lookup = Promise.withResolvers();
  await assert.rejects(lookupWithReceipt(() => lookup.promise, async () => { throw new Error('receipt rejected'); }), /receipt rejected/);
  lookup.reject(new Error('later provider failure'));
  await new Promise(resolve => setImmediate(resolve));
});
