// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { RuntimeLogs, playbackTrace, reportPlaybackFailure, setRuntimeLogSink, diagnosticEntries, diagnosticRequest, diagnosticsView, diagnosticsFile } from '../../dist/modules/pampa/diagnostics/runtime-logs.js';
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
    assert.match(report, /PLAYBACK FAILURES[\s\S]*Media step: Search\n   Media API: Request timed out\n   Local yt-dlp: Downloader timed out\n   Media attempts: 18\.01 s\n   Ref: VM-ABCDEF1234[\s\S]*OTHER EVENTS[\s\S]*Bot ready over MTProto/);
    assert.doesNotMatch(report, /PRIVATE INPUT|TOKEN AND PATH|1009876543210|VM-0000000000/);
    assert.match(renderView(diagnosticsView(entries)).content, /VM-ABCDEF1234/);
    for (let i = 0; i < 55; i++) reopened.writePlaybackFailure(failure, now + i);
    assert.equal(reopened.retainedPlayback(now + 60).length, 50);
  } finally { reopened.close(); }
});

test('owner report shows numbered, separately referenced failures with the platform and exact stage', () => {
  const logs = new RuntimeLogs(':memory:');
  try {
    const apple = playbackTrace('/play', 'Apple Music');
    const resso = playbackTrace('/play', 'Resso');
    assert.notEqual(apple.reference, resso.reference);
    logs.writePlaybackFailure({ trace: apple, cause: 'media-prepare-failed', startedMs: 510,
      media: { stage: 'download', fallback: 'rejection', api: { stage: 'download', reason: 'http', status: 400 } } });
    logs.writePlaybackFailure({ trace: resso, cause: 'source-failed',
      media: { stage: 'metadata', reason: 'http', status: 502, secret: 'PRIVATE RESPONSE' } });
    const report = diagnosticsFile(logs.retainedPlayback(), 'Ready').toString();
    assert.match(report, /1\. .*Playback failed:[^\n]+\n   Command: \/play\n   Input platform: Resso\n   Media step: Platform metadata\n   Step outcome: Platform returned an HTTP error 502/);
    assert.ok(report.includes(resso.reference + '\n\n2.'));
    assert.match(report, /Input platform: Apple Music\n   Media step: Download\n   Media API: HTTP rejection 400\n   Fallback: Not attempted: HTTP response is not eligible for fallback\n   Startup elapsed: 0\.51 s/);
    assert.ok(report.includes(apple.reference));
    assert.doesNotMatch(report, /PRIVATE RESPONSE/);
  } finally { logs.close(); }
});
