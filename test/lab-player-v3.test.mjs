import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { LabJobs } from '../dist/modules/lab/jobs.js';
import { makeRoomServer,ListeningRooms } from '../dist/modules/lab/listening-room.js';

test('V3 discovery and arcade routes require signed active session, enforce privacy and score through the real HTTP entrypoint',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-v3-http-'));
 const token='42:fixture-not-public',lib=new PlayerLibrary(join(dir,'media'),join(dir,'db')),jobs=new LabJobs(join(dir,'work'),1,8,0);
 let now=Date.now(),calls=0;
 const player=new PlayerApi(lib,join(dir,'uploads'),jobs,'/usr/bin/ffmpeg',()=>now);
 const rooms=new ListeningRooms(join(dir,'rooms'),()=>now);
 const server=makeRoomServer({rooms,player,botToken:token,origin:'https://music.example.com',member:async()=>false,now:()=>now,
  discovery:{framePolicy(){return "https://www.youtube-nocookie.com/embed/MockVideo01"},async status(){return {media:{configured:true,readiness:'ready',capabilities:['youtube-metadata-search']}}},async search(user,q,tracks){calls++;assert.equal(user,10);assert.deepEqual(tracks,[]);return {query:q,local:[],youtube:{status:'disabled',results:[]}}}}});
 function signed(user){
  const p=new URLSearchParams({auth_date:String(Math.floor(now/1000)),user:JSON.stringify({id:user,first_name:'PRIVATE NAME'})});
  const d=[...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
  p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(d).digest('hex'));return p.toString();
 }
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  const req=(path,user,sid,data)=>fetch(base+path,{method:data===undefined?'GET':'POST',headers:{...(user?{authorization:'TMA '+signed(user)}:{}),...(sid?{'x-vynox-session':sid}:{}),...(data===undefined?{}:{'content-type':'application/json'})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  assert.equal((await req('/api/player/search?q=test')).status,401);
  const shell=await req('/');
  const csp=shell.headers.get('content-security-policy');assert.match(csp,/frame-src https:\/\/www\.youtube-nocookie\.com\/embed\/MockVideo01;/);
  const html=await shell.text();assert.match(html,/id="app"[^>]*hidden/);assert.doesNotMatch(html,/<iframe/i);
  const js=await(await req('/app.js')).text();assert.match(js,/r\.embedAllowed!==true/);assert.match(js,/frame\.referrerPolicy='origin'/);
assert.equal((await req('/api/player/providers')).status,401);
  assert.equal((await req('/api/player/search?q=test',10)).status,409);
  assert.equal((await req('/api/player/games',10)).status,409);
  assert.equal(calls,0);
  const sid=(await(await req('/api/player/bootstrap',10)).json()).session,other=(await(await req('/api/player/bootstrap',11)).json()).session;
  assert.equal((await req('/api/player/search?q=test',10,sid)).status,200);assert.equal(calls,1);
  assert.equal((await req('/api/player/providers',10)).status,409);assert.equal((await(await req('/api/player/providers',10,sid)).json()).media.readiness,'ready');
  const board=await(await req('/api/player/games',10,sid)).json();assert.equal(board.enabled,false);
  const profile=await req('/api/player/games/profile',10,sid,{enabled:true,alias:'BlueWave'});assert.equal(profile.status,200);
  const round=await(await req('/api/player/games/start',10,sid,{game:'pattern'})).json();
  assert.equal(round.sequence.length,5);assert.equal((await req('/api/player/games/finish',11,other,{id:round.id,answer:round.sequence})).status,400);
  assert.equal((await req('/api/player/games/finish',10,sid,{id:round.id,answer:round.sequence})).status,400);
  now+=4500;const scored=await(await req('/api/player/games/finish',10,sid,{id:round.id,answer:round.sequence})).json();assert.equal(scored.correct,true);assert.ok(scored.score>=100);
  assert.equal((await req('/api/player/games/finish',10,sid,{id:round.id,answer:round.sequence})).status,400);
  const raw=await(await req('/api/player/games',11,other)).text();assert.match(raw,/BlueWave/);assert.doesNotMatch(raw,/PRIVATE NAME|"user":/);
  assert.equal((await req('/api/player/games/profile',10,sid,{enabled:false})).status,200);
  assert.doesNotMatch(await(await req('/api/player/games',11,other)).text(),/BlueWave/);
  const newSid=(await(await req('/api/player/bootstrap',10)).json()).session;assert.notEqual(newSid,sid);
  assert.equal((await req('/api/player/games',10,sid)).status,409);
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));rooms.close();await jobs.close();player.close();await rm(dir,{recursive:true,force:true})}
});
