import test from 'node:test';
import assert from 'node:assert/strict';
import { actionReceipt, botHealth, loopStatus, requestMode, voteReceipt } from '../dist/ui/replies.js';
import { info, lyricsCard, playerCard } from '../dist/ui/cards.js';
import { themedGroupReply } from '../dist/modules/pampa/ui/replies.js';
import { renderView } from '../dist/modules/pampa/ui/cards.js';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

const track = { source: 'api', id: '7lCDEYXw3mM', title:'Song <tag>', artist:'Band', seconds:200, requestedBy:42, label:'Name' };
const view = {current:track, paused:true, pending:[track], elapsed:45, loop:'track', run:'0123456789abcdef', votes:0};
const blank = {paused:false,pending:[],elapsed:0,loop:'off',votes:0};
const peer = { _: 'inputPeerChat', chatId: 9 };
const parse = content => _normalizeInputRichMessage({}, peer, {type:'html',content}, {});

test('music command responses show command-specific live data instead of generic success text', async () => {
  const paused = actionReceipt({},'pause',view);
  assert.match(paused,/Playback paused/);
  assert.match(paused,/Song &lt;tag&gt;/);
  assert.match(paused,/0:45/);
  assert.match(paused,/Upcoming[\s\S]*?>1<\/td>/);
  const ended = actionReceipt({},'end',blank);
  assert.match(ended,/Music ended/);
  assert.match(ended,/Voice Chat stays open/);
  assert.match(ended,/Idle|Upcoming/);
  assert.match(actionReceipt({},'loop',view),/Current track/);
  assert.match(loopStatus({},view),/Current loop mode[\s\S]*Current track/);
  assert.match(actionReceipt({},'remove',view,'2'),/Removed position[\s\S]*?>2<\/td>/);
  assert.match(requestMode({},'admins',true),/Play mode updated[\s\S]*Admins only[\s\S]*Persists/);
  assert.match(botHealth({},false,125),/Assistant[\s\S]*Offline[\s\S]*2:05/);
  assert.match(voteReceipt({},track.title,2,false),/2 \/ 3/);
  assert.match(await parse(paused).then(t=>t._), /inputRichMessage/);
});

test('queue and lyrics present meaningful sections without changing playback controls or lyric text', async () => {
  const queue = playerCard(view,{},true);
  assert.match(queue,/Play queue[\s\S]*Paused[\s\S]*Upcoming tracks[\s\S]*Band · 3:20/);
  assert.match(queue,/vm:0123456789abcdef:now/);
  assert.match(playerCard(blank,{},true),/Play queue[\s\S]*Empty/);
  assert.match(lyricsCard(track.title,'<first>\nsecond\n\nthird',{}),/Song &lt;tag&gt;[\s\S]*&lt;first&gt;<br\/>second<\/p><p>third/);
  assert.match(info('Playback unavailable','Try again',{}),/DETAIL[\s\S]*RESULT[\s\S]*Try again/);
  assert.match(await parse(queue).then(t=>t._), /inputRichMessage/);
});

test('group themes adapt short outcomes but preserve interactive cards, attachments and long notes', async () => {
  const incoming = {title:'Filter saved',featured:'#test saved',lines:['Try /filters to see it.'],buttons:[[{label:'Keep',callback:'pampa:example:keep'}]]};
  const styled = themedGroupReply(incoming);
  assert.deepEqual(styled.rows,[['Result','#test saved'],['Next step','Try /filters to see it.']]);
  assert.equal(styled.buttons,incoming.buttons);
  const html = renderView(styled).content;
  assert.match(html,/Group Tools · Command result[\s\S]*DETAIL[\s\S]*RESULT[\s\S]*Try \/filters/);
  assert.match(html,/data="pampa:example:keep"/);
  assert.equal((await parse(html))._, 'inputRichMessageHTML');
  const art = {...incoming,img:'https://example.com/test.jpg'};
  const old = {...incoming,rows:[['Status','Pending']]};
  const note = {title:'Note',lines:['a'.repeat(500)]};
  assert.equal(themedGroupReply(art),art);
  assert.equal(themedGroupReply(old),old);
  assert.equal(themedGroupReply(note),note);
});
