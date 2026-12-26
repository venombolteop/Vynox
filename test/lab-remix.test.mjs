import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, stat, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LabJobs, RemixCache, runTool } from '../dist/modules/lab/jobs.js';
import { renderRemix, effects } from '../dist/modules/lab/remix.js';
import { inspectUpload } from '../dist/modules/lab/source.js';
import { installLab } from '../dist/modules/lab/install.js';

const temp = async fn => {
  const dir = await mkdtemp(join(tmpdir(), 'vynox-lab-'));
  try { await fn(dir); } finally { await rm(dir, { recursive: true, force: true }); }
};
test('lab queue limits concurrency, rejects per-user duplicates, and removes temporary files', async () => temp(async dir => {
  const queue = new LabJobs(dir, 1, 1, 0);
  let release;
  const gate = new Promise(resolve => release = resolve);
  const a = queue.submit(1, 2000, async () => {}, async () => { await gate; return 'a'; });
  const b = queue.submit(2, 2000, async () => {}, async () => 'b');
  await assert.rejects(queue.submit(1, 1000, async () => {}, async () => {}), /One task/);
  await assert.rejects(queue.submit(3, 1000, async () => {}, async () => {}), /queue is full/);
  release(); assert.equal(await a, 'a'); assert.equal(await b, 'b');
  await queue.close(); assert.deepEqual(await readdir(dir), []);
}));
test('process timeout terminates worker', async () => {
  await assert.rejects(runTool(process.execPath, ['-e', 'setInterval(()=>{},1000)'], AbortSignal.timeout(50)), /timed out/);
});
test('all four effects render on real FFmpeg; cache roundtrip stays scoped', async () => temp(async dir => {
  const signal = AbortSignal.timeout(30_000);
  const input = join(dir, 'fixture.wav');
  await runTool('/usr/bin/ffmpeg', ['-hide_banner','-loglevel','error','-f','lavfi','-i','anoisesrc=d=1:a=0.1','-y',input], signal);
  const cache = new RemixCache(join(dir,'cache'));
  for (const effect of Object.keys(effects)) {
    const file = join(dir,effect+'.mp3');
    await renderRemix('/usr/bin/ffmpeg', input, file, effect, signal);
    assert.ok((await stat(file)).size > 1000);
    const key = cache.key([1,2,'doc',effect]);
    await cache.store(key,file);
    assert.equal(await cache.recall(key, join(dir, effect+'-cached.mp3')),true);
    assert.notEqual(key, cache.key([9,2,'doc',effect]));
  }
}));
test('only own accessible unforwarded audio is accepted', () => {
  const source = { id: 11, chat:{id: -42,type:'chat'}, sender:{id: 9,type:'user'}, canBeForwarded:true,
    media:{type:'audio',fileSize:1000,duration:5,raw:{id:123n},title:'test'} };
  assert.equal(inspectUpload(source,-42,9).document,'123');
  assert.throws(()=>inspectUpload(source,-42,10), /your own/);
  assert.throws(()=>inspectUpload({...source,forward:{}},-42,9), /your own/);
  assert.throws(()=>inspectUpload({...source,canBeForwarded:false},-42,9), /your own/);
});
test('registered remix command generates scoped inline menu, rejects foreign callback', async () => temp(async dir => {
  let receive, filter, callback, menu, denied;
  const chat = {id: -42,type:'chat',chatType:'supergroup',inputPeer:-42};
  const user = {id: 9,type:'user'};
  const original = { id:11,chat,sender:user,canBeForwarded:true,media:{type:'audio',fileSize:1000,duration:5,raw:{id:123n},title:'Test'} };
  const tg = { getMessages: async()=>[original], sendText:async (_,text,opts)=>{menu={text,opts};return {id:99}} };
  const dispatcher = { onNewMessage(fn,group){if(group===1)receive=fn},onCallbackQuery(f,fn){filter=f;callback=fn} };
  const lab = installLab({tg,dispatcher,stateDir:dir,ffmpeg:'/usr/bin/ffmpeg',botHandles:['bot'],shutdown:new AbortController(),updating:async()=>false});
  receive({id:12,chat,sender:user,text:'/remix@bot own',replyToMessage:{origin:'same_chat',id:11,raw:{}}});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(menu.text,/Remix Lab/);
  const dataStr = new TextDecoder().decode(menu.opts.replyMarkup.buttons[0][0].data);
  assert.ok(filter({dataStr}));
  callback({chat,user:{...user,id:10},messageId:99,dataStr,answer:async ({text})=>{denied=text}});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(denied,/another user/);
  await lab.close();
}));

test('command ingress per-user limits are bounded and reset',async()=>temp(async dir=>{
 let now=0;const jobs=new LabJobs(dir,1,1,0,()=>now);
 for(let i=0;i<6;i++)assert.equal(jobs.permitCommand(1),true);
 assert.equal(jobs.permitCommand(1),false);assert.equal(jobs.permitCommand(2),true);
 now+=10001;assert.equal(jobs.permitCommand(1),true);
 await jobs.close();
}));
