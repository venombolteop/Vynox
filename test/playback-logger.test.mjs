import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlaybackLogger, playbackLogCard } from '../dist/modules/logger/playback.js';

const loggerId = -1001234567890;
const owner = { chatId: 42, actorId: 42 };
const valid = {
  id: loggerId, chatType: 'supergroup', isMember: true, isMin: false, username: null, usernames: null,
  raw: { _: 'channel', hasLink: false }, full: { _: 'channelFull' },
  inputPeer: { _: 'inputPeerChannel', channelId: 1234567890, accessHash: 123n },
};
const track = { source: 'api', id: '7lCDEYXw3mM', title: 'Song & Name', artist: 'Artist Name', seconds: 243 };
const sourceId = -1002200220022;
const event = { chatId: sourceId, phase: 'started', track, queue: 2, elapsed: 11, startedMs: 2452, at: 1768000020000 };
const tokenOf = markup => markup.match(/data="vmlog:([a-f0-9]{16}):on"/)?.[1];

async function fixture(t) {
  const stateDir = await mkdtemp(join(tmpdir(), 'venom-playback-logger-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const messages = [];
  const source = { id: sourceId, chatType: 'supergroup', inputPeer: 'source-peer', title: 'Private <Music>', isMin: false, isMember: true };
  const state = { info: valid, source, clock: 1768000020000, reads: 0, plain: 0, warnings: 0 };
  const options = {
    tg: {
      async getFullChat(id) { assert.equal(id, loggerId); state.reads++; return state.info; },
      async getChat() { return state.source; },
      async sendRichMessage(peer, options) {
        assert.deepEqual(peer, valid.inputPeer);
        assert.equal(options.silent, true);
        messages.push(options.content.content);
      },
      async sendText() { state.plain++; },
    },
    stateDir, ownerId: 42, destination: loggerId, emoji: {},
    signal: new AbortController().signal, clock: () => state.clock, warn: () => { state.warnings++; },
  };
  return { stateDir, messages, state, options, logger: new PlaybackLogger(options) };
}

test('playback logs are opt-in, persisted, exact-target, and disabled independently', async t => {
  const f = await fixture(t);
  await f.logger.log(event);
  assert.equal(f.state.reads, 0);
  await f.logger.command(owner, 'enable', async markup => {
    assert.ok(tokenOf(markup)); return 321;
  });
  await f.logger.log(event);
  assert.match(f.messages[0], /https:\/\/www\.youtube\.com\/watch\?v=7lCDEYXw3mM/);
  assert.equal((await stat(join(f.stateDir, 'playback-logger.state'))).mode & 0o777, 0o600);
  const reopened = new PlaybackLogger(f.options);
  await reopened.log(event);
  assert.equal(f.messages.length, 2);
  await reopened.command(owner, 'disable', async () => 322);
  await new PlaybackLogger(f.options).log(event);
  await new PlaybackLogger({ ...f.options, destination: -1005555555555 }).log(event);
  assert.equal(f.messages.length, 2);
});

test('queue batches show a valid added count and never overclaim a malformed count', () => {
  assert.match(playbackLogCard({ ...event, phase: 'queued', added: 3 }, {}), /Added tracks[^]*>3<\/td>/);
  assert.doesNotMatch(playbackLogCard({ ...event, phase: 'queued', added: 3.1 }, {}), /Added tracks/);
  assert.doesNotMatch(playbackLogCard({ ...event, phase: 'started', added: 3 }, {}), /Added tracks/);
});

test('group owner buttons bind actor, chat, original message, and expiry', async t => {
  const f = await fixture(t);
  const group = { chatId: -1005555555555, actorId: owner.actorId };
  let token;
  const command = async markup => { token = tokenOf(markup); return 345; };
  await f.logger.command({ ...group, actorId: 43 }, 'enable', command);
  assert.equal(token, undefined);
  await f.logger.command(group, '', command);
  const exact = { ...group, messageId: 345 };
  const button = 'vmlog:' + token + ':on';
  let edits = 0;
  const edit = async () => { edits++; };
  assert.equal(await f.logger.callback({ ...exact, actorId: 43 }, button, edit), undefined);
  await f.logger.callback({ ...exact, chatId: -1005555555556 }, button, edit);
  await f.logger.callback({ ...exact, messageId: 346 }, button, edit);
  assert.equal(edits, 0);
  assert.match(await f.logger.callback(exact, button, edit), /enabled/i);
  assert.match(await f.logger.callback(exact, button, edit), /already on/i);
  assert.equal(edits, 2);
  f.state.clock += 600_001;
  await f.logger.callback(exact, button, edit);
  assert.equal(edits, 2);
});

test('public, linked, mismatched or unwritable destinations never receive playback', async t => {
  const f = await fixture(t);
  await f.logger.command(owner, 'enable', async () => 501);
  for (const variant of [
    { ...valid, username: 'public_example' },
    { ...valid, usernames: [{ username: 'alias', active: true }] },
    { ...valid, full: { ...valid.full, linkedChatId: 123 } },
    { ...valid, raw: { ...valid.raw, hasLink: true } },
    { ...valid, id: loggerId - 1 },
    { ...valid, isMember: false },
    { ...valid, chatType: 'channel', isCreator: false, adminRights: null },
  ]) {
    f.state.info = variant;
    await f.logger.log(event);
  }
  assert.deepEqual(f.messages, []);
  f.state.info = { ...valid, chatType: 'channel', isCreator: false, adminRights: { postMessages: true } };
  await f.logger.log(event);
  assert.equal(f.messages.length, 1);
});

test('private tracks, malformed video IDs, and requester or chat data are not disclosed', () => {
  const fixture = { phase: 'started', start: '@SecretUser', requestedBy: 821236147, group: 'SecretGroup' };
  for (const source of ['telegram', 'sample', 'api']) {
    const card = playbackLogCard({ ...fixture, track: {
      source, seconds: 45, id: 'private/123', title: 'PrivateTitle', artist: 'SecretArtist',
      telegram: { chat: -1001222333444, message: 81293023 },
    } }, {});
    assert.match(card, /0:45/);
    assert.doesNotMatch(card, /Secret|PrivateTitle|821236147|1001222333444|81293023|private\/123|youtube\.com/);
  }
});

test('playback logs include the verified source group name and ID without per-group settings', async t => {
  const f = await fixture(t);
  await f.logger.command(owner, 'enable', async () => 501);
  const report = { ...event, track: { ...track, requestedBy: 42, label: 'Secret Requester' } };
  f.state.source = { ...f.state.source, title: 'Private <Music> https://t.me/+SecretInvite', inviteLink: 'https://t.me/+OtherSecret' };
  await f.logger.log(report);
  assert.match(f.messages[0], new RegExp(f.logger.reference(sourceId)));
  assert.match(f.messages[0], /Private &lt;Music&gt; \[link hidden\]/);
  assert.match(f.messages[0], /-1002200220022/);
  assert.doesNotMatch(f.messages[0], /Secret Requester|tg:\/\/user|SecretInvite|OtherSecret/);

  f.state.source = { ...f.state.source, title: 'Public & Music', username: 'MusicGroup' };
  await f.logger.log(report);
  assert.match(f.messages[1], /Public &amp; Music.*href="https:\/\/t.me\/MusicGroup"/);
  assert.match(f.messages[1], /-1002200220022/);

  for (const variant of [{ id: -88 }, { isMember: false }, { isMin: true }, { chatType: 'channel' }]) {
    f.state.source = { id: sourceId, isMember: true, isMin: false, chatType: 'supergroup',
      title: 'Public & Music', username: 'MusicGroup', ...variant };
    await f.logger.log(report);
    assert.match(f.messages.at(-1), new RegExp(f.logger.reference(sourceId)));
    assert.doesNotMatch(f.messages.at(-1), /MusicGroup|-1002200220022/);
  }
});

test('same-chat playback keeps clickable requester and Telegram title, but no message ID', () => {
  const exact = { ...event, chatId: loggerId, phase: 'seeked', previousPosition: 3,
    track: { source: 'telegram', id: 'file', title: 'My <track>', seconds: 30, label: 'A & B',
      requestedBy: 42, telegram: { chat: loggerId, message: 999123 } } };
  const visible = playbackLogCard(exact, {}, event.at, loggerId);
  assert.match(visible, /My &lt;track&gt;/);
  assert.match(visible, /tg:\/\/user\?id=42">A &amp; B/);
  assert.match(visible, /Previous position[^]*0:03/);
  assert.match(visible, /New position[^]*0:11/);
  assert.match(visible, /Remaining[^]*0:19/);
  assert.doesNotMatch(visible, /999123/);
  assert.doesNotMatch(playbackLogCard(exact, {}, event.at, -888), /My &lt;track&gt;|A &amp; B|tg:\/\/user/);
  assert.match(playbackLogCard({ ...event, phase: 'failed', cause: 'source-failed' }, {}), /Media lookup or source validation failed/);
});

test('turning off playback logger drops queued sends; ambiguous sends are not retried', async t => {
  const f = await fixture(t);
  let unblock;
  let entered;
  const registered = new Promise(resolve => { entered = resolve; });
  let attempts = 0;
  f.options.tg.sendRichMessage = async () => {
    attempts++;
    entered();
    await new Promise(resolve => { unblock = resolve; });
    throw new Error('Ambiguous transport failure');
  };
  const logger = new PlaybackLogger(f.options);
  await logger.command(owner, 'enable', async () => 501);
  const pending = [logger.log(event), logger.log(event)];
  await registered;
  await logger.command(owner, 'disable', async () => 502);
  unblock();
  await Promise.all(pending);
  assert.equal(attempts, 1);
  assert.equal(f.state.plain, 0);
  assert.equal(f.state.warnings, 1);
});

test('playback logger uploads spoiler art only to the verified destination and preserves the text-only fallback', async t => {
  const f = await fixture(t);
  const cards = [];
  const photo = { _: 'inputPhoto', id: 19n, accessHash: 20n, fileReference: Buffer.from([1]) };
  let calls = 0;
  f.options.covers = { async get(chat, peer, selected) {
    calls++;
    assert.equal(chat, loggerId);
    assert.deepEqual(peer, valid.inputPeer);
    assert.deepEqual(selected, { source: 'api', id: track.id });
    return photo;
  } };
  f.options.tg.sendRichMessage = async (_peer, request) => {
    cards.push(request.content);
    if (cards.length === 1) throw Object.assign(new Error(), { text: 'FILE_REFERENCE_EXPIRED' });
  };
  const logger = new PlaybackLogger(f.options);
  await logger.command(owner, 'enable', async () => 501);
  await logger.log(event);
  assert.equal(calls, 1);
  assert.equal(cards.length, 2);
  assert.match(cards[0].content, /tg:\/\/photo\?id=track-cover" tg-spoiler/);
  assert.equal(cards[0].attachments['track-cover'], photo);
  assert.equal(cards[1].attachments, undefined);
  assert.match(cards[1].content, /<a href="https:\/\/www.youtube.com/);
  assert.match(cards[1].content, /IST/);
  assert.doesNotMatch(cards[1].content, /<tg-button/);
  await logger.log({ ...event, track: { ...track, source: 'telegram' } });
  f.state.info = { ...valid, username: 'PublicLogger' };
  await logger.log(event);
  assert.equal(calls, 1, 'no thumbnail fetch for a private attachment or unverified destination');
  assert.equal(cards.length, 3);
});

test('logger delivery ignores all playback controls and background lifecycle events', async t => {
  const f = await fixture(t);
  await f.logger.command(owner, 'enable', async () => 501);
  for (const phase of ['paused', 'resumed', 'skipped', 'ended', 'finished', 'interrupted', 'seeked', 'reconnected']) {
    await f.logger.log({ ...event, phase });
  }
  assert.equal(f.messages.length, 0);
  await f.logger.log(event);
  assert.equal(f.messages.length, 1);
});

test('private play failure logs render stage, HTTP status, safe local reason and elapsed time', async t => {
  const f = await fixture(t);
  await f.logger.command(owner, 'enable', async () => 501);
  await f.logger.log({ ...event, phase: 'failed', cause: 'source-failed', media: {
    stage: 'search', api: { stage: 'search', reason: 'http', status: 503, backoff: true },
    local: 'rate', elapsedMs: 1340, raw: 'SECRET_RAW_STDERR', query: 'SECRET_QUERY',
  } });
  assert.equal(f.messages.length, 1);
  assert.match(f.messages[0], /ᴍᴇᴅɪᴀ ꜱᴛᴇᴘ.*Search/);
  assert.match(f.messages[0], /HTTP rejection 503 · using recent failure/);
  assert.match(f.messages[0], /YouTube rate limited the request/);
  assert.match(f.messages[0], /1\.34 s/);
  assert.match(f.messages[0], new RegExp(f.logger.reference(sourceId)));
  assert.doesNotMatch(f.messages[0], /SECRET/);
});
