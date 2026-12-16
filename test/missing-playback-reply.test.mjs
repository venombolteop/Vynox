import test from 'node:test';
import assert from 'node:assert/strict';
import { createBotReplies, CommandDeliveryError } from '../dist/bot/replies.js';
import { createMusicHandler } from '../dist/bot/handlers/music.js';
import { PlaybackAdmissions } from '../dist/playback/admission.js';
import { isMusicGroup } from '../dist/config/scope.js';

class MtMessageNotFoundError extends Error {}
const peer = { _: 'inputPeerChannel', channelId: 52, accessHash: 1n };
const group = { id: -10005, type: 'chat', chatType: 'supergroup', inputPeer: peer };
const actor = { type: 'user', id: 17 };
function fixture({ topic, breakAt, clean = false } = {}) {
  const events = [];
  const chat = { ...group, ...(topic !== undefined ? { isForum: true } : {}) };
  const reply = id => ({ origin: 'same_chat', id, ...(topic ? { threadId: topic } : {}) });
  const tg = {
    getMessages: async (_peer, ids) => { events.push(['lookup', ids]); return []; },
    sendText: async (p, _text, options) => {
      assert.equal(p, peer);
      events.push(['icon', options.threadId, options.replyTo]);
      return { chat, id: 901, isOutgoing: true, isTopicMessage: !!topic, replyToMessage: topic ? reply(topic) : undefined };
    },
    sendRichMessage: async (p, options) => {
      assert.equal(p, peer);
      events.push(['rich', options.replyTo, options.threadId]);
      if (breakAt === options.replyTo) throw new Error('transport timed out');
      if (options.replyTo !== 901) throw new MtMessageNotFoundError();
      return { chat, id: 902, isOutgoing: true, isTopicMessage: !!topic, replyToMessage: reply(901), richMessage: {} };
    },
    deleteMessagesById: async (p, ids) => { assert.equal(p, peer); events.push(['deleted', ...ids]); },
  };
  const shutdown = new AbortController();
  const { commandReply } = createBotReplies({
    cfg: { scope: { cleanCommands: clean } }, commandArt: { take() {} }, emoji: {},
    emojiCount: 0, emojiFor: () => undefined, group: isMusicGroup, me: {id: 3}, shutdown, tg,
  });
  const msg = text => ({ id: 455, chat, text, raw: { _: 'message', message: text }, isOutgoing: false, isService: false,
    isTopicMessage: topic !== undefined, ...(topic ? { replyToMessage: { threadId: topic } } : {}) });
  return { events, commandReply, chat, msg, tg, shutdown };
}
const meaningful = events => events.filter(e => e[0]!=='lookup');

test('plain /vplay queues once after a confirmed rich card using an independent topic anchor', async () => {
  const {events,commandReply,chat,msg,shutdown,tg} = fixture({topic:90});
  const track = {source:'api',id:'abcdefghijk',title:'Ishqa Ve fixture',seconds:240};
  const m=msg('/vplay Ishqa Ve');
  const response=commandReply(m,true);
  const handle=createMusicHandler({
    add: async (_chat,_actor,tracks,log) => {
      assert.equal(log, true, 'plain /vplay enables the same private lifecycle logger as /play');
      assert.deepEqual(tracks,[{...track,video:true}]); events.push(['queue']); return {};
    },
    admissions:new PlaybackAdmissions(),assistant:{online:true},blocked:()=>false,busy:new Set(),emoji:{},
    mediaState:{current:{videoCandidates:async () => ({tracks:[track]})}},settings:{mode:()=> 'open'},
    updater:{waiting:async()=>false},updates:{requesting:false},rooms:{view:()=>({})},
    updatePanel(){},editPanel:async()=>({}),playerCard:()=> 'queued',shutdown,tg,
  });
  await handle(m,chat,actor,'vplay','Ishqa Ve',response.reply);
  await response.finish();
  assert.deepEqual(meaningful(events),[['rich',455,90],['icon',90,undefined],['rich',901,90],['deleted',901],['queue']]);
});

test('plain /end performs stop once, then recovers the result without deleting the user command', async () => {
  const {events,commandReply,chat,msg,tg,shutdown} = fixture({clean:true});
  const m=msg('/end');
  const response=commandReply(m,true);
  let live={current:{requestedBy:actor.id},pending:[],run:'playing'};
  const handle=createMusicHandler({
    admissions:new PlaybackAdmissions(),emoji:{},tg,shutdown,
    rooms:{preparing(){},view:()=>live,async control(id,op,run) {
      assert.equal(id,chat.id);assert.equal(op,'stop');assert.equal(run,'playing');
      events.push(['stop']);live={pending:[]};return true;
    }},
  });
  await handle(m,chat,actor,'end','',response.reply);
  await response.finish();
  assert.deepEqual(meaningful(events),[['stop'],['rich',455,undefined],['icon',undefined,undefined],['rich',901,undefined],['deleted',901]]);
});

test('ambiguous original or recovered delivery is not retried; unknown topic cannot recover', async () => {
  for (const [options,attempts] of [[{breakAt:455},1],[{breakAt:901},3],[{topic:0},1]]) {
    const {events,commandReply,msg} = fixture(options);
    await assert.rejects(commandReply(msg('/vplay sample'),true).reply('<h4>Checking</h4>'),CommandDeliveryError);
    assert.equal(meaningful(events).length,attempts);
    assert.ok(!events.some(e=>e[0]==='deleted'));
  }
});
