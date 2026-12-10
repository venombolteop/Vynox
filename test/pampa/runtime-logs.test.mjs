// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeLogs, reportPlaybackFailure, setRuntimeLogSink, diagnosticEntries, diagnosticRequest, diagnosticsView, diagnosticsFile } from '../../dist/modules/pampa/diagnostics/runtime-logs.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';

test('diagnostic command requests the full file by default and supports a bounded summary', () => {
  assert.equal(diagnosticRequest(''), 'file');
  assert.equal(diagnosticRequest(' File '), 'file');
  assert.equal(diagnosticRequest('10'), 10);
  for (const input of ['0', '16', 'file ../journal', '/etc/passwd', '10 | echo x']) {
    assert.equal(diagnosticRequest(input), undefined);
  }
});

test('single UTF-8 report includes safe runtime, pack and updater details in order', () => {
  const now = Date.UTC(2026, 11, 8, 15, 0, 0);
  const store = new RuntimeLogs(':memory:');
  try {
    store.write('dispatcher', now - 3000);
    store.write('dispatcher', now - 2000);
    store.write('moderation', now - 1000);
    store.write('TOKEN_VALUE_SHOULD_NOT_APPEAR', now - 999);
    store.write('ready', now - 8 * 86_400_000);
    const entries = diagnosticEntries(store.retained(now), [
      { stage: 'upload', time: now - 100, item: 59, total: 120, format: 'webm', code: 'FLOOD_WAIT_65' },
    ]);
    assert.equal(entries.length, 3);
    assert.match(entries[0].text, /item 59\/120/);
    assert.match(entries[1].text, /Moderation action/);
    const file = diagnosticsFile(entries, 'Last update: the new build reached Telegram readiness.', now);
    assert.ok(Buffer.isBuffer(file));
    const text = file.toString('utf8');
    assert.match(text, /LATEST UPDATER STATUS\nLast update/);
    assert.match(text, /Emoji pack: Upload failed · item 59\/120/);
    assert.match(text, /Telegram update handler failed/);
    assert.doesNotMatch(text, /TOKEN_VALUE|Bot ready over MTProto/);
    assert.match(renderView(diagnosticsView(entries.slice(0, 1))).content, /\/logs file/);
  } finally { store.close(); }
});

test('owner export retains typed playback failures without relying on Telegram logger delivery', async t => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = await mkdtemp(join(tmpdir(), 'next-play-diag-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = join(dir, 'diag.sqlite');
  const old = new RuntimeLogs(db);
  const now = Date.now();
  const failure = {
    cause: 'source-failed', reference: 'VM-ABCDEF1234',
    media: { stage: 'search', api: { stage: 'search', reason: 'timeout' }, local: 'timeout', elapsedMs: 18_010,
      secrets: 'TOKEN AND PATH' },
    chatId: -1009876543210, query: 'PRIVATE INPUT',
  };
  try {
    setRuntimeLogSink(old);
    old.writePlaybackFailure({ ...failure, reference: 'VM-0000000000' }, now - 8 * 86_400_000);
    reportPlaybackFailure(failure);
    old.write('ready', now);
  } finally { setRuntimeLogSink(); old.close(); }

  const reopened = new RuntimeLogs(db);
  try {
    const rows = reopened.retainedPlayback();
    assert.equal(rows.length, 1);
    const entries = diagnosticEntries(reopened.retained(), [], rows);
    const report = diagnosticsFile(entries, 'Ready').toString();
    assert.match(report, /PLAYBACK FAILURES[\s\S]*Media step: Search · Media API: Request timed out · Local yt-dlp: Downloader timed out · Media attempts: 18\.01 s · Ref: VM-ABCDEF1234[\s\S]*OTHER EVENTS[\s\S]*Bot ready over MTProto/);
    assert.doesNotMatch(report, /PRIVATE INPUT|TOKEN AND PATH|1009876543210|VM-0000000000/);
    assert.match(renderView(diagnosticsView(entries)).content, /VM-ABCDEF1234/);
    for (let i = 0; i < 55; i++) reopened.writePlaybackFailure(failure, now + i);
    assert.equal(reopened.retainedPlayback(now + 60).length, 50);
  } finally { reopened.close(); }
});
