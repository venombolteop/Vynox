// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { canReadPackLogs, PackLogs, packLogsLimit, packLogsView, packRpcCode } from '../../dist/modules/pampa/stickers/pack-logs.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

test('pack logs authorize only the actual owner in their own DM and bound the history request', () => {
  const own = id => id === 41;
  const sender = { type: 'user', id: 41 };
  assert.equal(canReadPackLogs('dm', 41, sender, own), true);
  assert.equal(canReadPackLogs('group', 41, sender, own), false);
  assert.equal(canReadPackLogs('dm', 42, sender, own), false);
  assert.equal(canReadPackLogs('dm', 42, { ...sender, id: 42 }, own), false);
  for (const spoof of [{ ...sender, type: 'chat' }, { ...sender, isBot: true }, { ...sender, isDeleted: true }]) {
    assert.equal(canReadPackLogs('dm', 41, spoof, own), false);
  }
  assert.equal(packLogsLimit(''), 6);
  assert.equal(packLogsLimit('15'), 15);
  for (const text of ['0', '16', '10.0', '1; echo nope', '-1']) assert.equal(packLogsLimit(text), undefined);
});

test('pack diagnostics persist only bounded sanitized entries and preserve item/stage in the card', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pampa-logs-'));
  const file = join(dir, 'diagnostics.sqlite');
  let db = new DatabaseSync(file);
  try {
    const now = Date.UTC(2026, 11, 8, 14, 0, 0);
    const logs = new PackLogs(db);
    const code = packRpcCode(new Error('FLOOD_WAIT_65 data must stay out'));
    assert.equal(code, 'FLOOD_WAIT_65');
    logs.write({ stage: 'complete', total: 1 }, now - 8 * 86_400_000);
    for (let i = 0; i < 52; i++) logs.write({ stage: 'complete', total: 34 }, now - 52 + i);
    logs.write({ stage: 'upload', total: 120, item: 59, format: 'webm', code }, now);
    logs.write({ stage: 'verify', total: 120, code: 'TOKEN_SECRET', format: 'PRIVATE_PATH' }, now + 1);
    db.close(); db = new DatabaseSync(file);
    const reopened = new PackLogs(db);
    const recent = reopened.recent(2, now + 100);
    assert.equal(db.prepare('SELECT COUNT(*) AS count FROM sticker_pack_diagnostics').get().count, 50);
    assert.equal(reopened.recent(15, now + 8 * 86_400_000).length, 0);
    assert.equal(reopened.recent(999, now).length, 0);
    const card = renderView(packLogsView(recent)).content;
    assert.match(card, /Upload failed · item 59\/120 · webm · FLOOD_WAIT_65/);
    assert.match(card, /New pack not verified/);
    assert.doesNotMatch(card, /TOKEN_SECRET|PRIVATE_PATH|data must stay out/);
  } finally { db.close(); await rm(dir, { recursive: true, force: true }); }
});

test('typed Telegram rejections retain numeric codes and indexed file references, not raw errors', async () => {
  const { tl } = await import('@mtcute/core');
  const { diagnosticError } = await import('../../dist/modules/pampa/stickers/pack-logs.js');
  const expired = tl.RpcError.fromTl({ errorCode: 400, errorMessage: 'FILE_REFERENCE_47_EXPIRED' });
  assert.equal(diagnosticError(expired), 'RPC_400/FILE_REFERENCE_47_EXPIRED');
  assert.equal(diagnosticError(new tl.RpcError(400, 'STICKERS_TOO_MUCH')), 'RPC_400/STICKERS_TOO_MUCH');
  assert.equal(diagnosticError(new tl.RpcError(500, 'unexpected /private/path')), 'RPC_500');
  assert.equal(diagnosticError(new Error('untrusted user text')), 'LOCAL_ERROR');
  assert.equal(diagnosticError(new Error('wrapped', { cause: new tl.RpcError(-503, 'Timeout') })), 'RPC_N503');
  assert.equal(diagnosticError(new TypeError('secret data')), 'CLIENT_EXCEPTION');
  const db = new DatabaseSync(':memory:');
  try {
    const store = new PackLogs(db);
    store.write({ stage: 'started', total: 120 });
    store.write({ stage: 'progress', item: 90, total: 120 });
    store.write({ stage: 'publishing', total: 120 });
    store.write({ stage: 'publish', total: 120, code: diagnosticError(expired) });
    const card = renderView(packLogsView(store.retained())).content;
    assert.match(card, /RPC_400\/FILE_REFERENCE_47_EXPIRED/);
    assert.match(card, /Publishing \(stickers.createStickerSet\)/);
    assert.match(card, /item 90\/120/);
  } finally { db.close(); }
});
