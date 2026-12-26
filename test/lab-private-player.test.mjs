import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PrivateSources } from '../dist/modules/lab/private-sources.js';
import { LabJobs,runTool } from '../dist/modules/lab/jobs.js';
import { makeRoomServer,ListeningRooms } from '../dist/modules/lab/listening-room.js';

const token='1:synthetic-private-fixture';
function sign(user){
 const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:user,first_name:'Fixture'})});
 const data=[...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
 p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(data).digest('hex'));return p.toString();
}
test('private video opt-in is per signed active session; uploaded video is siloed, seekable, revocable and never in normal search',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-private-video-'));
 const jobs=new LabJobs(join(dir,'work'),1,8,0);
 const normal=new PlayerApi(new PlayerLibrary(join(dir,'pub'),join(dir,'pub.sqlite')),join(dir,'uploads'),jobs,'/usr/bin/ffmpeg');
 const privatePlayer=new PlayerApi(new PlayerLibrary(join(dir,'private'),join(dir,'private.sqlite')),join(dir,'private-uploads'),jobs,'/usr/bin/ffmpeg',Date.now,'restricted-video');
 const rooms=new ListeningRooms(join(dir,'rooms'));
 const privateSources=new PrivateSources({VM_LISTEN_PRIVATE_ENABLED:'1'});
 const server=makeRoomServer({rooms,player:normal,privatePlayer,privateSources,botToken:token,origin:'https://fixture.example.com',member:async()=>false});
 try{
  await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
  const p='/api/private-player',n='/api/player';
  const headers=(user,main,sid)=>({authorization:'TMA '+sign(user),...(main?{'x-vynox-session':main}:{}),...(sid?{'x-vynox-private-session':sid}:{})});
  const get=(path,user,main,sid)=>fetch(base+path,{headers:headers(user,main,sid)});
  const post=(path,user,main,sid,data)=>fetch(base+path,{method:'POST',headers:{...headers(user,main,sid),'content-type':'application/json'},body:JSON.stringify(data)});
  const boot=async(user,main)=>{const r=await get(n+'/bootstrap',user,main);assert.equal(r.status,200);return {session:(await r.json()).session,cookie:r.headers.get('set-cookie').split(';')[0]}};
  const unauthed=await fetch(base+p+'/access');assert.equal(unauthed.status,401);
  assert.equal((await get(p+'/access',10)).status,409);
  const a=await boot(10),b=await boot(11);
  assert.deepEqual(await(await get(p+'/access',10,a.session)).json(),{enabled:false});
  assert.deepEqual(await(await get(p+'/access',11,b.session)).json(),{enabled:false});
  assert.equal((await get(p+'/bootstrap',10,a.session)).status,403);
  assert.equal((await post(p+'/access',10,a.session,null,{enabled:true})).status,400);
  assert.equal((await post(p+'/access',10,a.session,null,{enabled:true,confirmed:true})).status,200);
  assert.equal((await get(p+'/bootstrap',11,b.session)).status,403);
  const privateBoot=await get(p+'/bootstrap',10,a.session),sid=(await privateBoot.json()).session,cookie=privateBoot.headers.get('set-cookie').split(';')[0];
  assert.match(privateBoot.headers.get('set-cookie'),/^vynox_private_music=.*Path=\/api\/private-player\/media; Max-Age=3600; Secure; HttpOnly; SameSite=Strict$/);
  assert.notEqual(sid,a.session);
  assert.equal((await get(p+'/library',10,a.session,a.session)).status,409);
  const path=join(dir,'fixture.mp4');
  await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=10:d=2','-an','-c:v','libx264','-pix_fmt','yuv420p','-threads','2','-y',path],AbortSignal.timeout(20000));
  const video=await readFile(path);
  let r=await fetch(base+p+'/upload',{method:'POST',headers:{...headers(10,a.session,sid),'content-type':'video/mp4'},body:video});assert.equal(r.status,400);
  r=await fetch(base+p+'/upload',{method:'POST',headers:{...headers(10,a.session,sid),'content-type':'video/mp4','x-vynox-rights':'own','x-vynox-title':'Neutral%20fixture'},body:video});
  assert.equal(r.status,202);let job=await r.json();for(let i=0;i<100&&!['ready','failed'].includes(job.status);i++){await new Promise(r=>setTimeout(r,100));job=await(await get(p+'/job?id='+job.id,10,a.session,sid)).json()}
  assert.equal(job.status,'ready',job.message);const id=job.track.id;assert.equal(job.track.kind,'video');assert.equal(job.track.art,false);
  const media=p+'/media?id='+id+'&kind=video';
  assert.equal((await fetch(base+media)).status,401);
  assert.equal((await fetch(base+media,{headers:{cookie:a.cookie}})).status,401);
  assert.equal((await fetch(base+media+'&download=1')).status,401);
  assert.equal((await fetch(base+media+'&download=1',{headers:{cookie:a.cookie}})).status,401);
  const dl=await fetch(base+media+'&download=1',{headers:{cookie}});
  assert.equal(dl.status,200);assert.equal(dl.headers.get('content-disposition'),"attachment; filename=\"Neutral fixture.mp4\"; filename*=UTF-8''Neutral%20fixture.mp4");
  assert.deepEqual(Buffer.from(await dl.arrayBuffer()),await readFile(join(dir,'private',id+'.mp4')));
  const dlRange=await fetch(base+media+'&download=1',{headers:{cookie,range:'bytes=0-99'}});
  assert.equal(dlRange.status,206);assert.match(dlRange.headers.get('content-disposition'),/^attachment;/);assert.equal((await dlRange.arrayBuffer()).byteLength,100);
  const range=await fetch(base+media,{headers:{cookie,range:'bytes=0-99'}});assert.equal(range.status,206);assert.equal(range.headers.get('content-type'),'video/mp4');assert.equal((await range.arrayBuffer()).byteLength,100);
  assert.equal((await fetch(base+p+'/media?id='+id,{headers:{cookie}})).status,404);
  assert.deepEqual((await(await get(n+'/library',10,a.session)).json()).tracks,[]);
  assert.equal((await fetch(base+n+'/media?id='+id+'&kind=video',{headers:{cookie:a.cookie}})).status,404);
  assert.equal((await post('/api/room/create',10,a.session,null,{id,rights:true})).status,400);
  assert.equal((await get(p+'/library',10,a.session,sid)).status,200);
  assert.equal((await post(p+'/access',11,b.session,null,{enabled:true,confirmed:true})).status,200);
  const privateB=await get(p+'/bootstrap',11,b.session),bSid=(await privateB.json()).session,bCookie=privateB.headers.get('set-cookie').split(';')[0];
  assert.deepEqual((await(await get(p+'/library',11,b.session,bSid)).json()).tracks,[]);
  assert.equal((await fetch(base+media,{headers:{cookie:bCookie}})).status,404);
  assert.equal((await fetch(base+media+'&download=1',{headers:{cookie:bCookie}})).status,404);
  assert.equal((await post(p+'/delete',11,b.session,bSid,{id})).status,400);
  assert.equal((await post(p+'/access',10,a.session,sid,{enabled:false})).status,200);
  assert.equal((await fetch(base+media,{headers:{cookie}})).status,401);
  assert.equal((await fetch(base+media+'&download=1',{headers:{cookie}})).status,401);
  assert.equal((await get(p+'/library',10,a.session,sid)).status,403);
  assert.deepEqual((await(await get(p+'/access',11,b.session,bSid)).json()),{enabled:true});
  assert.equal((await post(p+'/access',10,a.session,null,{enabled:true,confirmed:true})).status,200);
  const newBoot=await get(p+'/bootstrap',10,a.session),newCookie=newBoot.headers.get('set-cookie').split(';')[0];
  assert.equal((await newBoot.json()).tracks[0].id,id);
  const replacement=await boot(10);assert.notEqual(replacement.session,a.session);
  assert.equal((await fetch(base+media,{headers:{cookie:newCookie}})).status,401);
  assert.equal((await fetch(base+media+'&download=1',{headers:{cookie:newCookie}})).status,401);
  assert.deepEqual(await(await get(p+'/access',10,replacement.session)).json(),{enabled:false});
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));rooms.close();await jobs.close();normal.close();privatePlayer.close();await rm(dir,{recursive:true,force:true});}
});
test('private section can be globally disabled',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-private-off-')),jobs=new LabJobs(join(dir,'work'),1,8,0);
 const normal=new PlayerApi(new PlayerLibrary(join(dir,'pub'),join(dir,'pub.sqlite')),join(dir,'uploads'),jobs,'/usr/bin/ffmpeg');
 const rooms=new ListeningRooms(join(dir,'rooms')),server=makeRoomServer({rooms,player:normal,privateSources:new PrivateSources({VM_LISTEN_PRIVATE_ENABLED:'0'}),botToken:token,origin:'https://fixture.example.com',member:async()=>false});
 try{await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;const auth={authorization:'TMA '+sign(10)};
  const boot=await fetch(base+'/api/player/bootstrap',{headers:auth}),main=(await boot.json()).session;
  assert.equal((await fetch(base+'/api/private-player/access',{headers:{...auth,'x-vynox-session':main}})).status,404);
  assert.equal((await fetch(base+'/api/private-player/media?id='+'a'.repeat(24))).status,404);
 }finally{server.closeAllConnections();if(server.listening)await new Promise(r=>server.close(r));rooms.close();await jobs.close();normal.close();await rm(dir,{recursive:true,force:true});}
});
