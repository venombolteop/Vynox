import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Settings } from '../dist/modules/settings/store.js';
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
  const settings = new Settings(join(stateDir, 'settings.sqlite'));
  t.after(() => settings.close());
  const source = { id: sourceId, chatType: 'supergroup', inputPeer: 'source-peer', title: 'Private <Music>', isMin: false };
  const state = { info: valid, source, creator: true, member: true, clock: 1768000020000, reads: 0, plain: 0, warnings: 0 };
  const options = {
    tg: {
      async getFullChat(id) { assert.equal(id, loggerId); state.reads++; return state.info; },
      async getChat() { return state.source; },
      async getChatMember({ chatId }) {
        return { user: { id: 42 }, status: chatId === source.inputPeer ?
          (state.creator ? 'creator' : 'admin') : (state.member ? 'member' : 'left') };
      },
      async sendRichMessage(peer, options) {
        assert.deepEqual(peer, valid.inputPeer);
        assert.equal(options.silent, true);
        messages.push(options.content.content);
      },
      async sendText() { state.plain++; },
    },
    stateDir, sharing: settings, ownerId: 42, destination: loggerId, emoji: {},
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

test('playback source link and numeric group ID are exposed only for the exact public source', async t => {
  const f = await fixture(t);
  await f.logger.command(owner, 'enable', async () => 501);
  await f.logger.log(event);
  assert.match(f.messages[0], new RegExp(f.logger.reference(sourceId)));
  assert.doesNotMatch(f.messages[0], /Private &lt;Music&gt;|-1002200220022/);
  f.state.source = { ...f.state.source, title: 'Public & Music', username: 'MusicGroup' };
  await f.logger.log(event);
  assert.match(f.messages[1], /Public &amp; Music.*href="https:\/\/t.me\/MusicGroup"/);
  assert.match(f.messages[1], /-1002200220022/);
  f.state.source = { ...f.state.source, id: -88 };
  await f.logger.log(event);
  assert.doesNotMatch(f.messages[2], /MusicGroup|-1002200220022/);
});

test('private name and ID opt-in is exact-target, creator-only, revocable, and never includes a cross-chat requester', async t => {
  const f = await fixture(t);
  const actor = { id: 42, inputPeer: 'owner-peer' };
  await f.logger.command(owner, 'enable', async () => 501);
  f.state.creator = false;
  assert.match(await f.logger.shareGroup(f.state.source, actor, 'on'), /verified owner/);
  f.state.creator = true;
  f.state.member = false;
  assert.match(await f.logger.shareGroup(f.state.source, actor, 'on'), /must also be a member/);
  f.state.member = true;
  assert.match(await f.logger.shareGroup(f.state.source, actor, 'on'), /sharing is on/);
  const fresh = new PlaybackLogger(f.options);
  const report = { ...event, track: { ...track, requestedBy: 42, label: 'Secret Requester' } };
  await fresh.log(report);
  assert.match(f.messages[0], /Private &lt;Music&gt;/);
  assert.match(f.messages[0], /-1002200220022/);
  assert.doesNotMatch(f.messages[0], /Secret Requester|tg:\/\/user/);
  f.state.member = false;
  await fresh.log(report);
  assert.doesNotMatch(f.messages[1], /Private &lt;Music&gt;|-1002200220022/);
  f.state.member = true;
  await f.logger.shareGroup(f.state.source, actor, 'off');
  await fresh.log(report);
  assert.doesNotMatch(f.messages[2], /Private &lt;Music&gt;|-1002200220022/);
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
