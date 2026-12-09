import test from 'node:test';
import assert from 'node:assert/strict';
import { timeQuote } from '../dist/ui/layout.js';
import { renderUi, plainCard } from '../dist/ui/telegram-rich.js';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

const timestamp = 1796799379000;
const peer = { _: 'inputPeerChat', chatId: 9 };
const quote = timeQuote(timestamp, { CLOCK: '42' });

test('native wDT timestamp is inside the centered italic quote with an unchanged IST fallback', async () => {
  const expected = '<tg-time unix="1796799379" format="wDT">2026-12-09 12:26:19 IST</tg-time>';
  assert.equal(quote, '<aside><i><tg-emoji emoji-id="42">⏳</tg-emoji> ' + expected + '</i></aside>');
  await renderUi(quote, async card => {
    const normalized = await _normalizeInputRichMessage({}, peer, card, {});
    assert.match(normalized.html, /<tg-time unix="1796799379" format="wDT">[^<]+ IST<\/tg-time>/);
  });
  assert.match(plainCard(quote), /2026-12-09 .* IST/);
  assert.doesNotMatch(timeQuote(-1, {}), /tg-time/);
});

test('explicit native time rejection keeps the same quote in fixed IST; an ambiguous send is never retried', async () => {
  const calls = [];
  await renderUi(quote, async card => {
    calls.push(card.content);
    if (calls.length === 1) throw Object.assign(new Error(), { text: 'RICH_MESSAGE_INVALID' });
  }, async () => assert.fail('rich fallback should work'));
  assert.match(calls[0], /<tg-time/);
  assert.match(calls[1], /^<aside><i>[\s\S]* IST<\/i><\/aside>$/);
  assert.doesNotMatch(calls[1], /tg-time/);
  let count = 0;
  await assert.rejects(renderUi(quote, async () => { count++; throw new Error('timeout'); }));
  assert.equal(count, 1);
});
