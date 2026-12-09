// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import assert from 'node:assert/strict';
import test from 'node:test';
import { deliverFilterMedia } from '../../dist/modules/pampa/community/filter-delivery.js';
import { setSmartEmojiEntries } from '../../dist/modules/pampa/ui/emoji-db.js';

const media = { input: { _: 'inputMediaPhoto' }, caption: '<caption>', buttons: [[{ label: 'Open', url: 'https://example.com/' }]] };

test('native filter media preserves thread, button, and sanitized caption', async () => {
  setSmartEmojiEntries({ '📎': { ids: ['4312345678901234567'] } });
  try {
    const sent = [];
    await deliverFilterMedia(media, { replyTo: 81, threadId: 7 },
      async options => sent.push(options), async () => assert.fail('unexpected fallback'));
    assert.equal(sent[0].replyTo, 81);
    assert.equal(sent[0].threadId, 7);
    assert.equal(sent[0].replyMarkup.buttons[0][0].url, 'https://example.com/');
    assert.equal(String(sent[0].replyMarkup.buttons[0][0].style.icon), '4312345678901234567');
    assert.equal(sent[0].caption.text, '📎 <caption>');
    assert.equal(sent[0].caption.entities[0]._, 'messageEntityCustomEmoji');
  } finally {
    setSmartEmojiEntries({});
  }
});

test('native media falls back only after definite rejection and never retries a timeout', async () => {
  let fallback = 0;
  await deliverFilterMedia(media, {}, async () => { throw new Error('FILE_REFERENCE_EXPIRED'); }, async () => { fallback++; });
  assert.equal(fallback, 1);
  await assert.rejects(deliverFilterMedia(media, {}, async () => { throw new Error('connection lost'); }, async () => { fallback++; }), /connection lost/);
  assert.equal(fallback, 1);
});
