import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BaseTelegramClient, MemoryStorage, TelegramClient } from '@mtcute/node';
import { observePlaybackIngress, tracePlaybackIngress } from '../dist/bot/command-ingress.js';
import { beginCommandTrace, diagnosticRequest, diagnosticsFile, markCommandTrace, rememberPlaybackDetail, RuntimeLogs, setRuntimeLogSink } from '../dist/modules/pampa/diagnostics/runtime-logs.js';

const rawMessage = (message, extras = {}) => ({ _: 'message', id: 4400101,
  peerId: { _: 'peerChat', chatId: 4400102 }, fromId: { _: 'peerUser', userId: 4400103 }, message, ...extras });
const info = (raw, type = 'updateNewMessage', chats = new Map()) => ({
  update: { _: type, message: raw }, peers: { chats },
});
const logsFor = t => {
  const logs = new RuntimeLogs(':memory:');
  setRuntimeLogSink(logs);
  t.after(() => { setRuntimeLogSink(); logs.close(); });
  return logs;
};

test('raw and parsed stages share one trace in either listener order, without text or IDs', t => {
  const logs = logsFor(t);
  for (const rawFirst of [true, false]) {
    const raw = rawMessage('/play@sensitive_bot secret song phrase');
    const seen = () => tracePlaybackIngress(info(raw), ['sensitive_bot']);
    const parsed = () => {
      beginCommandTrace(raw, 'play', true, true);
      markCommandTrace(raw, 'parser-accepted');
      markCommandTrace(raw, 'music');
    };
    if (rawFirst) { seen(); parsed(); } else { parsed(); seen(); }
  }
  const traces = logs.retainedCommands();
  assert.equal(traces.length, 2);
  for (const { text } of traces) {
    assert.match(text, /\/play \(addressed, with arguments\)/);
    assert.match(text, /Raw playback update observed/);
    assert.match(text, /Playback command parser accepted/);
    assert.match(text, /Music handler/);
    assert.doesNotMatch(text, /sensitive_bot|secret song phrase|440010[123]/);
  }
});

test('wrong target, malformed command, edits and scheduled messages have distinct safe labels', t => {
  const logs = logsFor(t);
  const handles = ['own_bot'];
  tracePlaybackIngress(info(rawMessage('/play@other_bot song')), handles);
  tracePlaybackIngress(info(rawMessage('/play@@private song')), handles);
  tracePlaybackIngress(info(rawMessage('/vplay song'), 'updateEditMessage'), handles);
  tracePlaybackIngress(info(rawMessage('/play song'), 'updateNewScheduledMessage'), handles);
  const list = logs.retainedCommands().map(x => x.text);
  assert.equal(list.length, 4);
  assert.match(list[0], /Scheduled update/);
  assert.match(list[1], /Edit update/);
  assert.match(list[2], /Playback-like text rejected/);
  assert.match(list[3], /Command addressed to a different bot/);
  assert.doesNotMatch(list.join('\n'), /@other_bot|@@private|\bsong\b/);
});

test('observer ignores DMs, broadcast posts, outgoing messages, and unrelated group text', t => {
  const logs = logsFor(t);
  tracePlaybackIngress(info(rawMessage('/play hi', { peerId: { _: 'peerUser', userId: 1 } })), []);
  tracePlaybackIngress(info(rawMessage('/play hi', { out: true })), []);
  tracePlaybackIngress(info(rawMessage('/play hi', { peerId: { _: 'peerChannel', channelId: 1 } }),
    'updateNewChannelMessage', new Map([[1, { _: 'channel', broadcast: true }]])), []);
  tracePlaybackIngress(info(rawMessage('/playlist nope')), []);
  tracePlaybackIngress(info(rawMessage('normal text')), []);
  assert.equal(logs.retainedCommands().length, 0);
});

test('installed mtcute emits the raw trace before its high-level parsed callback', async t => {
  const logs = logsFor(t);
  const base = new BaseTelegramClient({ apiId: 1, apiHash: '0'.repeat(32), storage: new MemoryStorage() });
  const stop = new AbortController();
  observePlaybackIngress(base, ['own_bot'], stop.signal);
  const client = new TelegramClient({ client: base });
  t.after(async () => { stop.abort(); await client.destroy(); });
  let parsed = false;
  client.onNewMessage.add(message => {
    assert.match(logs.retainedCommands()[0].text, /Raw playback update observed/);
    assert.equal(message.text, '/play fixture');
    markCommandTrace(message.raw, 'parser-accepted');
    parsed = true;
  });
  base.onRawUpdate.emit(info(rawMessage('/play fixture')));
  assert.equal(parsed, true);
  assert.equal(logs.retainedCommands().length, 1);
  assert.match(logs.retainedCommands()[0].text, /Playback command parser accepted/);
});

test('diagnostic listener cleans up at shutdown', t => {
  const logs = logsFor(t);
  const listeners = new Set();
  const client = { onRawUpdate: { add: f => listeners.add(f), remove: f => listeners.delete(f) } };
  const stop = new AbortController();
  observePlaybackIngress(client, [], stop.signal);
  for (const f of listeners) f(info(rawMessage('/play hello', { peerId: { _: 'peerChannel', channelId: 4400102 } }), 'updateNewChannelMessage'));
  assert.match(logs.retainedCommands()[0].text, /did not include channel metadata/);
  stop.abort();
  assert.equal(listeners.size, 0);
});

test('private export has a marked group ID, requester, sanitized song, and IST time; ordinary export has none', t => {
  const logs = logsFor(t);
  const raw = rawMessage('/play Example Title @someone');
  tracePlaybackIngress(info(raw), []);
  rememberPlaybackDetail(raw, { resolvedTitle: 'Official Music Video' });
  markCommandTrace(raw, 'audio-started');
  const now = Date.now();
  assert.equal(diagnosticRequest(' private '), 'private');
  const normal = diagnosticsFile([], 'ready', now, logs.retainedCommands(now)).toString();
  assert.doesNotMatch(normal, /440010[23]|Example Title|Official Music Video/);
  const details = diagnosticsFile([], 'ready', now, logs.retainedCommands(now), logs.retainedPrivatePlayback()).toString();
  assert.match(details, /Chat ID: -4400102/);
  assert.match(details, /Requester ID: 4400103/);
  assert.match(details, /Song query: Example Title \[mention\]/);
  assert.match(details, /Matched track: Official Music Video/);
  assert.match(details, /Voice transport ready/);
  assert.match(details, /IST/);
  assert.doesNotMatch(details, /@someone/);
  assert.equal(logs.retainedPrivatePlayback().length, 1);
});

test('private export omits URLs, credentials and commands addressed to another bot', t => {
  const logs = logsFor(t);
  const external = rawMessage('/play https://example.org/file?token=private');
  tracePlaybackIngress(info(external), []);
  rememberPlaybackDetail(external, { resolvedTitle: 'My Song authorization: abcdef' });
  tracePlaybackIngress(info(rawMessage('/play@someone_else Other Bot Song')), ['own_bot']);
  const details = diagnosticsFile([], 'ready', Date.now(), [], logs.retainedPrivatePlayback()).toString();
  assert.match(details, /Command addressed to a different bot/);
  assert.match(details, /Matched track: My Song authorization: \[redacted\]/);
  assert.doesNotMatch(details, /example\.org|token=private|abcdef|someone_else|Other Bot Song/);
});

test('detailed playback outlives the normal trace age in RAM and disappears on reopening', t => {
  const folder = mkdtempSync(join(tmpdir(), 'vm-ingress-restart-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'logs.sqlite');
  const now = Date.now();
  let logs = new RuntimeLogs(file);
  try {
    const old = 'GC-010101010101';
    logs.beginCommand(old, '/play (plain, with arguments)', now - 3 * 86_400_000);
    logs.rememberPlaybackDetail(old, { chatId: -123, userId: 73, songQuery: 'old private song' });
    logs.markCommand(old, 'reply-sent', 42);
    // A later insert purges the aged SQLite trace, not the in-memory report.
    logs.beginCommand('GC-010101010102', '/play (plain, with arguments)', now);
    assert.doesNotMatch(logs.retainedCommands(now).map(x => x.text).join(), /010101010101/);
    assert.match(logs.retainedPrivatePlayback().at(-1).text, /old private song[\s\S]*42 ms/);
  } finally { logs.close(); }
  logs = new RuntimeLogs(file);
  try {
    assert.deepEqual(logs.retainedPrivatePlayback(), []);
    assert.equal(logs.retainedCommands(now).length, 1);
  } finally { logs.close(); }
});
