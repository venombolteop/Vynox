import test from 'node:test';
import assert from 'node:assert/strict';
import { chatLifecycleLogger, PresenceDedupe, presenceCard, presenceFromMember, presenceFromMessage } from '../dist/bot/chat-lifecycle.js';
import { commandContext } from '../dist/config/scope.js';
import { ownerScope } from '../dist/modules/update/controller.js';
import { browseCard } from '../dist/ui/cards.js';

const now = Date.now();
const chat = {type:'chat', id:-123, title:'<Private group>', chatType:'supergroup'};
const channel = {type:'chat', id:-456, title:'Support', username:'SupportGroup', chatType:'channel'};
const added = {kind:'added',chat,at:now};
const bot = 77;

test('bot-only joins and departures use exact IDs in both MTProto event formats', () => {
  const member = (type, id = bot) => ({ type, chat, date: new Date(now), raw: { userId:id } });
  assert.deepEqual(presenceFromMember(member('added'), bot), added);
  assert.equal(presenceFromMember(member('promoted'), bot), undefined);
  assert.equal(presenceFromMember(member('joined', 76), bot), undefined);
  assert.equal(presenceFromMember(member('demoted_kicked'), bot).kind, 'removed');
  const msg = (action, userId) => ({raw:{ _:'messageService',action,fromId:{_:'peerUser',userId} }, chat,date: new Date(now)});
  assert.deepEqual(presenceFromMessage(msg({_:'messageActionChatAddUser',users:[76,bot]}, 10),bot), added);
  assert.equal(presenceFromMessage(msg({_:'messageActionChatDeleteUser',userId:bot}, bot),bot).kind,'left');
  assert.equal(presenceFromMessage(msg({_:'messageActionChatDeleteUser',userId:bot}, 10),bot).kind,'removed');
  assert.equal(presenceFromMessage(msg({_:'messageActionChatAddUser',users:[76]}, 10),bot),undefined);
  assert.equal(presenceFromMessage(msg({_:'messageActionChatJoinedByRequest'}, bot),bot).kind,'added');
});

test('overlapping service/member updates are deduplicated and genuine transitions are kept', () => {
  const dedupe = new PresenceDedupe(()=>now);
  assert.equal(dedupe.accepts({...added,at:now-130_000}),false);
  assert.equal(dedupe.accepts(added),true);
  assert.equal(dedupe.accepts({...added,at:now+400}),false);
  assert.equal(dedupe.accepts({...added,kind:'left',at:now+1000}),true);
  assert.equal(dedupe.accepts({...added,at:now+500}),false);
  assert.equal(dedupe.accepts({...added,kind:'removed',at:now+1500}),false);
  assert.equal(dedupe.accepts({...added,at:now+2000}),true);
});

test('logger serializes notices, does not leak private details or retry ambiguous sends', async () => {
  const calls=[];
  const id=-999;
  const peer={_:'inputPeerChat',chatId:999};
  const tg={
    getChat:async dest=>{assert.equal(dest,id);return {id,chatType:'group',inputPeer:peer};},
    sendRichMessage:async(target,params)=>{
      assert.equal(target,peer); calls.push(params.content.content);
      if(calls.length===1)throw new Error('possibly sent');
    },
    sendText:()=>assert.fail('do not retry ambiguous Telegram sends'),
  };
  const sig = new AbortController();
  const log=chatLifecycleLogger(tg,id,'TestBot',{},sig.signal,()=>{});
  await Promise.all([log(added),log({...added,kind:'removed',chat:channel}),log({...added,chat:{...chat,id}})]);
  assert.equal(calls.length,2);
  assert.match(calls[0],/Bot added to a chat/);
  assert.match(calls[0],/Private chat/);
  assert.doesNotMatch(calls[0],/Private group|-123/);
  assert.match(calls[1],/Bot removed from a chat/);
  assert.match(calls[1],/https:\/\/t.me\/SupportGroup/);
  assert.match(presenceCard({...added,kind:'left'},'TestBot',{}),/Bot left/);
  const bad=chatLifecycleLogger({...tg,getChat:async()=>({id:123,chatType:'group'})},id,'TestBot',{},sig.signal);
  await bad(added);
  sig.abort();
  await log(added);
  assert.equal(calls.length,2);
});

test('all group variants, DM previews and read-only channel posts keep permissions separated', () => {
  const permission = () => true;
  const human = {type:'user',id:88};
  assert.equal(commandContext(human,human,permission),'dm');
  assert.equal(commandContext(human,{...human,id:99},permission),undefined);
  for (const chatType of ['group','supergroup','gigagroup','community']) {
    const group = {...chat,chatType};
    assert.equal(commandContext(group,human,permission),'group');
    assert.equal(commandContext(group,human,()=>false),undefined);
    assert.equal(commandContext(group,{type:'chat',id:group.id},permission),undefined);
  }
  assert.equal(commandContext(channel,undefined,permission),'channel');
  assert.equal(ownerScope({chat:channel,sender:human},permission),undefined);
  const preview = browseCard([{source:'api',id:'7lCDEYXw3mM',title:'<song>'}],{});
  assert.match(preview,/https:\/\/www.youtube.com\/watch\?v=7lCDEYXw3mM/);
  assert.match(preview,/&lt;song&gt;/);
  assert.doesNotMatch(preview,/callback_data/);
});
