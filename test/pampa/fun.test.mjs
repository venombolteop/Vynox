// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { funCommand } from '../../dist/modules/pampa/media/fun.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

const seq = (...values) => {
  let index = 0;
  return () => values[index++ % values.length] ?? 0;
};

test('dice, coin and decisions honour injected randomness', () => {
  assert.match(funCommand('roll', '20', seq(0.999)).lines[0], /20$/);
  assert.match(funCommand('roll', '', seq(0)).lines[0], /1$/);
  assert.match(funCommand('toss', '', seq(0.1)).lines[0], /Heads/);
  assert.match(funCommand('toss', '', seq(0.9)).lines[0], /Tails/);
  assert.ok(funCommand('decide', '', seq(0)).lines[0].length > 0);
});

test('static fun commands return non-empty cards', () => {
  for (const cmd of ['shrug', 'bluetext', 'rlg', 'truth', 'dare', 'joke', 'flirt']) {
    const view = funCommand(cmd, '');
    assert.ok(view.title.length > 0, cmd);
    assert.ok(view.lines?.every(line => line.trim().length > 0), cmd);
  }
  assert.match(funCommand('shrug', '').lines.join(''), /ツ/);
});

test('weebify boldens text and needs input', () => {
  assert.equal(funCommand('weebify', 'abc').lines[0], '𝗮𝗯𝗰');
  assert.equal(funCommand('weebify', 'XYZ 123').lines[0], '𝗫𝗬𝗭 𝟭𝟮𝟯');
  assert.match(funCommand('weebify', '').lines[0], /Send \/weebify/);
});

test('pickwinner picks only from the provided options', () => {
  const view = funCommand('pickwinner', 'ann, bob, cider', seq(0, 0.5, 0.99));
  assert.ok(['ann', 'bob', 'cider'].includes(view.lines[0].replace('🏆 ', '')));
  assert.match(funCommand('pickwinner', 'only-one').lines[0], /at least two/);
  const phrases = funCommand('pickwinner', 'eat pizza, sleep in, write code', seq(0.5));
  assert.equal(phrases.lines[0], '🏆 sleep in');
  assert.ok(phrases.lines.includes('· eat pizza'));
  assert.ok(phrases.lines.includes('· write code'));
});

test('hyperlink validates urls and renders real url buttons', () => {
  const good = funCommand('hyperlink', 'My site https://example.com/x?a=1&b=2');
  assert.deepEqual(good.buttons, [[{ label: '🔗 My site', labelIsData: true, url: 'https://example.com/x?a=1&b=2' }]]);
  assert.match(renderView(good).content, /<tg-button type="url" style="primary" url="https:\/\/example\.com\/x\?a=1&amp;b=2">🔗 My site<\/tg-button>/);
  assert.match(funCommand('hyperlink', 'no link here').lines[0], /\/hyperlink text/);
  assert.match(funCommand('hyperlink', 'text javascript:alert(1)').lines[0], /\/hyperlink text/);
});

test('recovery audit: pickwinner picks only from the provided options', () => {
  const view = funCommand('pickwinner', 'ann, bob, cider', seq(0, 0.5, 0.99));
  assert.ok(['ann', 'bob', 'cider'].includes(view.lines[0].replace('🏆 ', '')));
  assert.match(funCommand('pickwinner', 'only-one').lines[0], /at least two/);
  const phrases = funCommand('pickwinner', 'eat pizza, sleep in, write code', seq(0.5));
  assert.equal(phrases.lines[0], '🏆 sleep in');
  assert.ok(phrases.lines.includes('· eat pizza'));
  assert.ok(phrases.lines.includes('· write code'));
});
