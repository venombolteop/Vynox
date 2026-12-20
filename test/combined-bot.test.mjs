import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Dispatcher } from '@mtcute/dispatcher';
import { PeersIndex } from '@mtcute/core';
import { installPampa, pampaCommands } from '../dist/modules/pampa/install.js';
import { GroupState } from '../dist/modules/pampa/community/group-state.js';
import { RuntimeLogs, beginCommandTrace, rememberPlaybackDetail } from '../dist/modules/pampa/diagnostics/runtime-logs.js';
import { botCommandHandles, readBotCommand } from '../dist/bot/command-input.js';
import { commandNames, musicAliases, parseCommand } from '../dist/modules/music/access.js';

test('Pampa and music command sets do not compete for the same update or start routes', () => {
  assert.equal(new Set(pampaCommands).size, pampaCommands.length);
  assert.deepEqual(pampaCommands.filter(cmd => [...commandNames, 'update','updatestatus'].includes(cmd)), []);
  for (const cmd of ['grouphelp','groupsettings','ban','setlog','filter','stop','stopfilter','karma','afk','moment','packkang','emojipackkang','logs'])
    assert.ok(pampaCommands.includes(cmd), cmd);
});

test('music aliases use existing handlers, while /stop stays reserved for group filters', () => {
  assert.equal(new Set(commandNames).size, commandNames.length);
  assert.deepEqual(parseCommand('/END@TestBot','testbot'), {name:'end',args:''});
  assert.equal(parseCommand('/end@DifferentBot','testbot'), null);
  assert.equal(parseCommand('/stop name','testbot'), null);
  assert.equal(parseCommand('/stopfilter name','testbot'), null);
  assert.equal(parseCommand('/cend','testbot'), null);
  assert.equal(parseCommand('/playforce x','testbot'), null);
  for (const [alias, name] of Object.entries(musicAliases)) {
    assert.deepEqual(parseCommand('/' + alias + '  sample track', 'testbot'), {name,args:'sample track'});
  }
});

test('one mtcute dispatcher routes music, Pampa commands, and callbacks across distinct groups with isolated storage', async (t) => {
  const stateDir = await mkdtemp(join(tmpdir(), 'venom-combined-'));
  t.after(() => rm(stateDir, { recursive: true, force: true }));
  const user = { _: 'user', id: 72, firstName: 'Test Member', accessHash: 123n };
  const group = { _: 'chat', id: 123, title: 'Test Group' };
  const peers = PeersIndex.from({ users: [user], chats: [group, { ...group, id: 456 }] });
  const events = [];
  let queued = false;
  const answers = [];
  let standaloneMessages = 0;
  let deletedMessages = 0;
  const eventBus = { add() {}, remove() {} };
  const tg = { onUpdate: eventBus, onRawUpdate: eventBus, storage: { self: {getCached: () => ({ isBot:true, usernames:['TestBot'] })} },
    async sendText() { standaloneMessages++; return { id: 89 }; },
    async getChatMember() { return { status: 'member' }; },
    async getReplyTo() { return { id: 230, chat: { id: -123 }, isService: false,
      sender: { type: 'user', id: 88, displayName: 'Other Member' } }; },
    async deleteMessagesById() { deletedMessages++; },
    async sendRichMessage(_peer, options) { events.push(options); return { id: 90 }; },
    async editMessage(options) { events.push(options); return { id: 90 }; },
    async answerCallbackQuery(options) { answers.push(options); } };
  const dispatcher = Dispatcher.for(tg);
  const art = { _: 'inputPhoto', id: 200n, accessHash: 0n, fileReference: new Uint8Array() };
  const pampa = await installPampa({ tg, dispatcher, stateDir, self: { id: 999, username: 'TestBot', raw: { usernames: [{ username: 'SecondBotHandle', active: true }, { username: 'OldBotHandle', active: false }] } },
    updating: async () => queued,
    commandArt: { take() { return art; } },
    emojiCatalog: {'📚': {ids:['6321228382583397177']}}, updateStatus: async () => 'Not configured.' });
  t.after(() => pampa.stop());
  dispatcher.onNewMessage(message => {
    const cmd = readBotCommand(message.text, ['TestBot', 'SecondBotHandle']);
    if (cmd?.word === 'grouphelp' && message.chat.type === 'chat') beginCommandTrace(message.raw, cmd.word, cmd.addressed, !!cmd.args);
  }, -4);
  dispatcher.onNewMessage(message => {
    const parsed = parseCommand(message.text, ['TestBot', 'SecondBotHandle']);
    if (parsed) events.push(parsed.name);
  });
  dispatcher.onCallbackQuery(query => query.dataStr.startsWith('vmnav:'), () => { events.push('music button'); });
  const message = (text, peerId, replyTo) => dispatcher.dispatchUpdateNow({name:'new_message', data:{_peers:peers, raw:{
    _:'message', id:231, date:Math.floor(Date.now()/1000), message:text, fromId: {_: 'peerUser',userId:72}, peerId, replyTo,
  }}});
  await message('/play sample', {_: 'peerChat',chatId:123});
  assert.deepEqual(events.splice(0), ['play']);
  await message('  /PLAY@SecondBotHandle sample', {_: 'peerChat',chatId:456});
  await message('/play@OtherMusicBot sample', {_: 'peerChat',chatId:456});
  assert.deepEqual(events.splice(0), ['play']);
  await message('/end@TestBot', {_: 'peerChat',chatId:123});
  await message('/np', {_: 'peerChat',chatId:123});
  assert.deepEqual(events.splice(0), ['end','now']);
  await message('/stop', {_: 'peerChat',chatId:123});
  assert.equal(events.length,1);
  assert.match(events[0].content.content, /\/stop &lt;keyword&gt;.*\/end/);
  assert.equal(events[0].replyTo, 231);
  events.length = 0;
  await message('/stop example', {_: 'peerChat',chatId:123});
  assert.equal(events.length,1);
  assert.match(events[0].content.content, /ᴀᴅᴍɪɴ ɴᴇᴇᴅᴇᴅ/);
  events.length = 0;
  await message('/grouphelp ban', {_: 'peerUser',userId:72});
  assert.equal(events.length, 1);
  assert.equal(events[0].replyTo, 231);
  assert.equal(events[0].mustReply, true);
  assert.match(events[0].content.content, /tg-emoji[^>]+6321228382583397177/);
  assert.match(events[0].content.content, /\/ban/);
  assert.match(events[0].content.content, /tg-spoiler/);
  assert.equal(events[0].content.attachments.profile, art);
  events.length = 0;
  await message('/grouphelp ban', {_: 'peerChat',chatId:123});
  assert.equal(events.length, 1);
  assert.equal(events[0].replyTo, 231);
  assert.equal(events[0].mustReply, true);
  events.length = 0;
  await message('/grouphelp', {_: 'peerChat',chatId:456});
  assert.equal(events.length, 1);
  assert.equal(events[0].replyTo, 231);
  assert.equal(events[0].mustReply, true);
  events.length = 0;
  await message('  /GROUPHELP@SecondBotHandle ban', {_: 'peerChat',chatId:123});
  assert.equal(events.length, 1, 'an active alternate handle works even if the dispatcher self-cache is behind');
  assert.match(events[0].content.content, /\/ban/);
  events.length = 0;
  await message('  /grouphelp ban', {_: 'peerChat',chatId:123});
  assert.equal(events.length, 1, 'plain commands with arguments use the same syntax');
  events.length = 0;
  await message('/grouphelp@OldBotHandle ban', {_: 'peerChat',chatId:123});
  await message('/grouphelp@otherbot', {_: 'peerChat',chatId:123});
  assert.equal(events.length, 0);
  const tap = (data, peer = { _: 'peerUser', userId: 72 }) => dispatcher.dispatchUpdateNow({ name: 'callback_query', data: { _peers: peers, raw: {
    _: 'updateBotCallbackQuery', queryId: 1n, userId: 72, peer,
    msgId: 90, chatInstance: 1n, data: Buffer.from(data),
  } } });
  await tap('vmnav:synthetic');
  assert.deepEqual(events.splice(0), ['music button']);
  await tap('pampa:help:module:mute');
  assert.equal(events.length, 1);
  assert.equal(events[0].message, 90);
  events.length = 0;
  await pampa.editHelp({chat:{inputPeer:{_: 'inputPeerUser',userId:72}},messageId:90});
  assert.equal(events.length,1);
  assert.match(events[0].richMessage.content, /pampa:help:module:/);
  assert.match(events[0].richMessage.content, /tg-spoiler/);
  assert.equal(events[0].richMessage.attachments.profile, art);
  assert.equal(events[0].message, 90);
  events.length = 0;
  queued = true;
  await message('/stats', {_: 'peerUser',userId:72});
  assert.equal(events.length, 1);
  assert.match(events[0].content.content, /ᴜᴘᴅᴀᴛᴇ ᴘᴇɴᴅɪɴɢ/);
  assert.equal(pampa.occupied(), false);
  assert.equal(standaloneMessages, 0);
  assert.equal(deletedMessages, 0);
  const store = new RuntimeLogs(join(stateDir, 'bot-999-community', 'bot-diagnostics.sqlite'));
  try {
    const traces = store.retainedCommands();
    assert.ok(traces.some(({text}) => /grouphelp \(addressed, with arguments\)/.test(text) &&
      text.includes('Group Tools handler') && text.includes('Telegram confirmed a reply')));
    assert.ok(traces.some(({text}) => /grouphelp \(plain, no arguments\)/.test(text)));
    assert.ok(traces.every(({text}) => !text.includes('SecondBotHandle') && !text.includes(' ban')));
  } finally { store.close(); }
  queued = false;
  const settings = new GroupState(join(stateDir, 'bot-999-community', 'group-state.sqlite'));
  try {
    settings.setKarmaOn(-123, true);
    await message('  /karma +1', { _: 'peerChat', chatId: 123 }, { _: 'messageReplyHeader', replyToMsgId: 230 });
    assert.equal(settings.karma(-123, 88), 1, 'a parsed command must not run passive karma processing too');
    settings.setSetting(-123, 'log.channel.verified', '-100999888777');
    events.length = 0;
    await message('/groupsettings', { _: 'peerChat', chatId: 123 });
    assert.doesNotMatch(events[0].content.content, /100999888777/);
  } finally { settings.close(); }
  answers.length = 0;
  await tap('pampa:help:stats', { _: 'peerChat', chatId: 456 });
  assert.equal(answers.length, 1, 'each stats tap is acknowledged exactly once');
  assert.ok((await readdir(join(stateDir,'bot-999-community'))).includes('group-state.sqlite'));
});

test('command reader preserves typed arguments and ignores invalid or other-bot commands', () => {
  const handles = botCommandHandles({ username: 'TESTBOT', raw: { usernames: [
    { username: 'AlternativeBot', active: true }, { username: 'RetiredBot', active: false },
  ] } });
  assert.deepEqual(readBotCommand(' /play  Écoute moi ', handles), { word: 'play', args: 'Écoute moi', addressed: false });
  assert.deepEqual(readBotCommand('/UPDATE@AlternativeBot', handles), { word: 'update', args: '', addressed: true });
  for (const text of ['/play@RetiredBot query', '/play@OtherBot query', '/play@', '/play? x', 'x /play song'])
    assert.equal(readBotCommand(text, handles), null);
});

test('every registered command spelling works plain and addressed with arguments untouched', () => {
  for (const command of [...commandNames, ...pampaCommands, 'logger', 'test', 'update', 'updatestatus']) {
    const args = 'note <Original Case>';
    const sample = [`/${command} ${args}`, `  /${command.toUpperCase()}@ActiveBot\n${args}`];
    for (const [i, text] of sample.entries()) assert.deepEqual(readBotCommand(text, ['ActiveBot']), {
      word: command, args, addressed: i === 1,
    }, command);
    assert.equal(readBotCommand(`/${command}@OtherBot ${args}`, ['ActiveBot']), null);
  }
});

test('detailed playback export sends a protected document only to the configured owner DM', async t => {
  const stateDir = await mkdtemp(join(tmpdir(), 'venom-private-log-'));
  const owner = { _: 'user', id: 72, firstName: 'Owner', accessHash: 123n };
  const other = { ...owner, id: 73, firstName: 'Other' };
  const group = { _: 'chat', id: 123, title: 'Test Group' };
  const peers = PeersIndex.from({ users: [owner, other], chats: [group] });
  const sent = [];
  const event = { add() {}, remove() {} };
  const tg = { onUpdate: event, onRawUpdate: event,
    storage: { self: { getCached: () => ({ isBot: true, usernames: ['TestBot'] }) } },
    async sendMedia(peer, doc, options) { sent.push({ peer, doc, options }); return { id: 91 }; },
  };
  const dispatcher = Dispatcher.for(tg);
  const pampa = await installPampa({ tg, dispatcher, stateDir, owner: owner.id,
    self: { id: 999, username: 'TestBot' }, updating: async () => false,
    commandArt: { take() {} }, emojiCatalog: {}, updateStatus: async () => 'Ready.' });
  t.after(async () => { await pampa.stop(); await rm(stateDir, { recursive: true, force: true }); });
  const original = {};
  beginCommandTrace(original, 'play', false, true);
  rememberPlaybackDetail(original, { chatId: -123, userId: 73, songQuery: 'private song fixture' });
  const invoke = (message, from, peerId) => dispatcher.dispatchUpdateNow({name:'new_message', data:{_peers:peers, raw:{
    _:'message', id:241, date:Math.floor(Date.now()/1000), message, fromId:{_:'peerUser',userId:from}, peerId,
  }}});
  await invoke('/logs', 72, { _: 'peerChat', chatId: 123 });
  await invoke('/logs', 73, { _: 'peerUser', userId: 73 });
  assert.equal(sent.length, 0);
  await invoke('/logs', 72, { _: 'peerUser', userId: 72 });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].doc.fileName, 'private-bot-diagnostics.txt');
  assert.match(sent[0].doc.file.toString(), /private song fixture/);
  assert.match(sent[0].doc.file.toString(), /LATEST UPDATER STATUS/);
  assert.equal(sent[0].options.forbidForwards, true);
  await invoke('/logs file', 72, { _: 'peerUser', userId: 72 });
  assert.equal(sent.length, 2);
  assert.doesNotMatch(sent[1].doc.file.toString(), /private song fixture|Requester ID|Chat ID:/);
});
