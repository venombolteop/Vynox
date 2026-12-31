import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { LabJobs,runTool } from '../dist/modules/lab/jobs.js';
import { makeRoomServer,ListeningRooms,validateInitData } from '../dist/modules/lab/listening-room.js';
const token='42:synthetic-fixture-not-a-real-bot';
function signed(user,room,when=Date.now()){
 const p=new URLSearchParams({auth_date:String(Math.floor(when/1000)),user:JSON.stringify({id:user,first_name:'Fixture '+user}),...(room?{start_param:room}:{})});
 const data=[...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
 p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(data).digest('hex'));
 return p.toString();
}
test('valid direct Telegram launch requires no room token; unsigned, expired and tampered claims fail',()=>{
 const raw=signed(10);assert.deepEqual(validateInitData(raw,token),{user:10,name:'Fixture 10'});
 assert.equal(validateInitData(raw+'x',token),undefined);
 assert.equal(validateInitData(signed(10,null,Date.now()-3601000),token),undefined);
 const p=new URLSearchParams(raw);p.set('user','{"id":11}');assert.equal(validateInitData(p.toString(),token),undefined);
});
test('read-only library media range, queue, playlist/favorite/history ownership, private room approvals and restart persistence',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-player-test-'));
 const path=join(dir,'noise.wav');
 const jobs=new LabJobs(join(dir,'work'),1,8,0);
 const db=join(dir,'library.db'),media=join(dir,'media'),library=new PlayerLibrary(media,db);
 const player=new PlayerApi(library);
 const rooms=new ListeningRooms(join(dir,'rooms'));
 const server=makeRoomServer({rooms,player,botToken:token,origin:'https://music.example.com',member:async()=>false,shareBase:'https://t.me/fixture'});
 let base;
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base='http://127.0.0.1:'+server.address().port;
  const headers=(user,session,room)=>({authorization:'TMA '+signed(user,room),...(session?{'x-vynox-session':session}:{})});
  const get=(path,user,session,room)=>fetch(base+path,{headers:headers(user,session,room)});
  const post=(path,user,session,data,room)=>fetch(base+path,{method:'POST',headers:{...headers(user,session,room),'content-type':'application/json'},body:JSON.stringify(data)});
  assert.equal((await fetch(base+'/api/player/bootstrap')).status,401);
  const publicHtml=await(await fetch(base+'/')).text();assert.match(publicHtml,/id="app" class="app" hidden/);
  assert.equal((await fetch(base+'/api/player/bootstrap',{headers:{authorization:'TMA forged'}})).status,401);
  const boot=await get('/api/player/bootstrap',10),cookie=boot.headers.get('set-cookie').split(';')[0];
  assert.match(boot.headers.get('set-cookie'),/Secure; HttpOnly; SameSite=Strict/);
  let u=await boot.json(),sid=u.session;assert.deepEqual(u.tracks,[]);
  let guest=await(await get('/api/player/bootstrap',11)).json(),gsid=guest.session;
   await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','anoisesrc=d=2:a=.03','-y',path],AbortSignal.timeout(20000));
   const wav=await readFile(path);
   assert.equal((await fetch(base+'/api/player/upload',{method:'POST',headers:{...headers(10,sid),'content-type':'audio/wav'},body:wav})).status,404);
   assert.equal((await get('/api/player/job?id=deadbeef',10,sid)).status,404);
   const track=library.add(10,{title:'Noise fixture',artist:'Fixture',seconds:2,sha:createHash('sha256').update(wav).digest('hex')},path);
   const id=track.id;assert.equal(track.title,'Noise fixture');
  assert.equal((await fetch(base+'/api/player/media?id='+id)).status,401);
  const ranged=await fetch(base+'/api/player/media?id='+id,{headers:{cookie,range:'bytes=0-99'}});
  assert.equal(ranged.status,206);assert.equal((await ranged.arrayBuffer()).byteLength,100);assert.match(ranged.headers.get('content-range'),/^bytes 0-99\//);
  assert.equal((await post('/api/player/favorite',11,gsid,{id,on:true})).status,400);
  assert.equal((await post('/api/player/favorite',10,sid,{id,on:true})).status,200);
  u=await(await post('/api/player/playlist',10,sid,{action:'create',name:'My set'})).json();const list=u.playlists[0].id;
  assert.equal((await post('/api/player/playlist',11,gsid,{action:'rename',id:list,name:'Stolen'})).status,400);
  u=await(await post('/api/player/playlist',10,sid,{action:'add',id:list,track:id})).json();assert.deepEqual(u.playlists[0].tracks,[id]);
  u=await(await post('/api/player/playlist',10,sid,{action:'rename',id:list,name:'Renamed'})).json();assert.equal(u.playlists[0].name,'Renamed');
  assert.equal((await post('/api/player/heard',10,sid,{id})).status,200);
  const remote={id:'ext:'+'a'.repeat(24),title:'API song',artist:'API artist',kind:'audio',audio:true,
   thumb:'/api/stream/thumb/'+'a'.repeat(24),seconds:42,section:'youtube',resultId:'a'.repeat(24),url:'https://example.invalid/watch',modes:['audio']};
  assert.equal((await post('/api/player/heard',10,sid,{track:remote})).status,200);
  assert.equal((await(await get('/api/player/library',10,sid)).json()).history.some(t=>t.id===remote.id),true);
  assert.equal((await post('/api/player/history',10,sid,{id:remote.id})).status,200);
  assert.equal((await(await get('/api/player/library',10,sid)).json()).history.some(t=>t.id===remote.id),false);
  let state=await(await post('/api/player/state',10,sid,{queue:[id,'foreign'],current:id,position:999,volume:.4,repeat:'all',shuffle:true,theme:'light'})).json();
   assert.deepEqual(state.player.queue,[id]);assert.equal(state.player.position,track.seconds);assert.equal(state.player.theme,'light');
  const r=await(await post('/api/room/create',10,sid,{id,rights:true})).json();assert.ok(r.token);
  assert.equal((await get('/api/state?room='+r.token,11,gsid)).status,403);
  assert.equal((await get('/api/media?room='+r.token,11,gsid)).status,403);
  assert.equal((await post('/api/room/request?room='+r.token,11,gsid,{})).status,202);
  let rs=await(await get('/api/state?room='+r.token,10,sid)).json();assert.equal(rs.requests[0].id,11);
  assert.equal((await post('/api/room/approve?room='+r.token,11,gsid,{user:11,allow:true})).status,403);
  assert.equal((await post('/api/room/approve?room='+r.token,10,sid,{user:11,allow:true})).status,200);
  assert.equal((await get('/api/state?room='+r.token,11,gsid)).status,200);
  assert.equal((await post('/api/room/chat?room='+r.token,11,gsid,{text:'Hello room'})).status,200);
  assert.equal((await post('/api/room/chat?room='+r.token,11,gsid,{text:'spam'})).status,403);
  rs=await(await post('/api/room/queue?room='+r.token,10,sid,{ids:[id],rights:true})).json();assert.equal(rs.queue.length,1);
  assert.equal((await post('/api/room/approve?room='+r.token,10,sid,{user:11,allow:false})).status,200);
  assert.equal((await get('/api/media?room='+r.token,11,gsid)).status,403);
   assert.equal((await post('/api/room/close?room='+r.token,10,sid,{})).status,200);
   const open=await(await post('/api/room/create',10,sid,{id,rights:true,open:true})).json();
   const listed=await(await get('/api/room/list',11,gsid)).json();assert.equal(listed.public.some(x=>x.token===open.token),true);
   assert.equal((await get('/api/state?room='+open.token,11,gsid)).status,200);
   assert.equal((await post('/api/control?room='+open.token,10,sid,{action:'open',position:false})).status,200);
   const gsid2=(await(await get('/api/player/bootstrap',12)).json()).session;
   assert.equal((await get('/api/state?room='+open.token,12,gsid2)).status,403);
   assert.equal((await post('/api/room/close?room='+open.token,10,sid,{})).status,200);
   // New app session invalidates prior headers and prior media cookie.
  const oldSid=sid;const fresh=await get('/api/player/bootstrap',10);sid=(await fresh.json()).session;
  assert.equal((await fetch(base+'/api/player/media?id='+id,{headers:{cookie}})).status,401);
  assert.equal((await get('/api/player/library',10,oldSid)).status,409);
  assert.equal((await(await get('/api/player/library',10,sid)).json()).tracks[0].favorite,true);
  server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rooms.close();await jobs.close();player.close();
  const reopened=new PlayerLibrary(media,db);assert.equal(reopened.list(10)[0].title,'Noise fixture');assert.equal(reopened.playlists(10)[0].name,'Renamed');
  assert.deepEqual(reopened.recent(10),[id]);assert.equal(reopened.state(10).repeat,'all');assert.equal(reopened.list(11).length,0);
  assert.equal(reopened.delete(11,id),false);assert.equal(reopened.delete(10,id),true);assert.deepEqual(reopened.playlists(10)[0].tracks,[]);assert.equal(reopened.list(10).length,0);reopened.close();
 }finally{
   server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));await jobs.close().catch(()=>{});await rm(dir,{recursive:true,force:true});
  }
 });

test('external API playback history persists per user with sanitized metadata and independent clearance',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-history-test-')),db=join(dir,'library.db'),media=join(dir,'media');
 const id='ext:'+'b'.repeat(24),resultId='b'.repeat(24);
 try{
  const library=new PlayerLibrary(media,db);
  assert.equal(library.remember(10,{id,title:'Remote song',artist:'Artist',kind:'video',thumb:'javascript:alert(1)',
   seconds:999999,section:'adult',resultId,url:'http://evil.invalid',modes:['audio','video','owner']}),true);
  assert.equal(library.remember(11,{id:'not-remote',title:'Rejected'}),false);
  const history=library.history(10);
  assert.equal(history.length,1);assert.equal(history[0].id,id);assert.equal(history[0].title,'Remote song');
  assert.equal(history[0].thumb,'');assert.equal(history[0].seconds,86400);assert.equal(history[0].section,'adult');
  assert.equal(history[0].url,'');assert.deepEqual(history[0].modes,['audio','video']);
  assert.equal(library.dashboard(10).history.length,1);
  assert.deepEqual(library.history(11),[]);
  library.close();
  const reopened=new PlayerLibrary(media,db);
  assert.equal(reopened.history(10)[0].id,id);
  reopened.clearRecent(10,id);assert.deepEqual(reopened.history(10),[]);
  assert.equal(reopened.history(11).length,0);
  reopened.close();
 }finally{await rm(dir,{recursive:true,force:true})}
});
