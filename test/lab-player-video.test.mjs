import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { LabJobs,runTool } from '../dist/modules/lab/jobs.js';
import { makeRoomServer,ListeningRooms } from '../dist/modules/lab/listening-room.js';
const token='42:video-synthetic-fixture';
function signed(user){
 const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:user,first_name:'Fixture'})});
 p.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update([...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n')).digest('hex'));
 return p.toString();
}
test('upgrades old library rows in place, preserving audio data and preferences',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-video-migration-'));
 try{
  const file=join(dir,'library.db'),id='1'.repeat(24),db=new DatabaseSync(file);
  db.exec(`CREATE TABLE tracks(id TEXT PRIMARY KEY,user INTEGER NOT NULL,title TEXT NOT NULL,artist TEXT NOT NULL,
    seconds REAL NOT NULL,bytes INTEGER NOT NULL,art INTEGER NOT NULL,added INTEGER NOT NULL,sha TEXT NOT NULL, UNIQUE(user,sha)) STRICT;`);
  db.prepare('INSERT INTO tracks VALUES(?,?,?,?,?,?,?,?,?)').run(id,10,'Existing media','',2,42,0,Date.now(),'1'.repeat(64));db.close();
  const library=new PlayerLibrary(join(dir,'media'),file);
  assert.equal(library.get(10,id).kind,'audio');assert.equal(library.get(10,id).audio,true);
  assert.equal(library.media(10,id,'mp4'),undefined);assert.ok(library.media(10,id,'mp3'));
  library.close();
  const reopened=new PlayerLibrary(join(dir,'media'),file);
  assert.equal(reopened.get(10,id).title,'Existing media');reopened.close();
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('read-only local video, silent video, authenticated range streams, audio fallback and storage cleanup',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'vynox-player-video-'));
 const jobs=new LabJobs(join(dir,'work'),1,8,0),db=join(dir,'library.db'),media=join(dir,'media');
 const library=new PlayerLibrary(media,db);
 const player=new PlayerApi(library);
 const rooms=new ListeningRooms(join(dir,'rooms'));
 const server=makeRoomServer({rooms,player,botToken:token,origin:'https://music.example.com',member:async()=>false});
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port;
  const auth=(u,s)=>({authorization:'TMA '+signed(u),...(s?{'x-vynox-session':s}:{})});
  async function boot(u){const res=await fetch(base+'/api/player/bootstrap',{headers:auth(u)});assert.equal(res.status,200);return {session:(await res.json()).session,cookie:res.headers.get('set-cookie').split(';')[0]};}
  const own=await boot(10),other=await boot(11);
   async function post(path,data){return fetch(base+path,{method:'POST',headers:{...auth(10,own.session),'content-type':'application/json'},body:JSON.stringify(data)});}
   async function seed(source,title){
    const work=join(dir,'seed-'+createHash('sha256').update(title).digest('hex').slice(0,8));
    const audio=join(work,'audio.mp3'),video=join(work,'video.mp4'),cover=join(work,'cover.jpg');
    const {mkdir}=await import('node:fs/promises');await mkdir(work,{recursive:true});
    const probe=JSON.parse(await runTool('/usr/bin/ffprobe',['-v','error','-show_entries','stream=codec_type,index','-of','json',source],AbortSignal.timeout(10000)));
    const hasAudio=probe.streams.some(s=>s.codec_type==='audio');
    if(hasAudio)await runTool('/usr/bin/ffmpeg',['-v','error','-i',source,'-vn','-sn','-dn','-t','300','-map_metadata','-1','-map_chapters','-1','-c:a','libmp3lame','-b:a','128k','-y',audio],AbortSignal.timeout(20000));
    await runTool('/usr/bin/ffmpeg',['-v','error','-filter_threads','2','-i',source,'-map','0:v:0',...(hasAudio?['-map','0:a:0']:['-an']),'-sn','-dn','-t','300','-map_metadata','-1','-map_chapters','-1','-vf','scale=w=min(1280\\,iw):h=min(720\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30','-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p','-b:v','650k','-maxrate','850k','-bufsize','1700k',...(hasAudio?['-c:a','aac','-b:a','96k','-ac','2']:[]),'-movflags','+faststart','-y',video],AbortSignal.timeout(20000));
    await runTool('/usr/bin/ffmpeg',['-v','error','-i',video,'-frames:v','1','-vf','scale=320:320:force_original_aspect_ratio=decrease','-q:v','5','-y',cover],AbortSignal.timeout(10000));
    return library.add(10,{title,artist:'',seconds:2,sha:createHash('sha256').update(await readFile(source)).digest('hex')},hasAudio?audio:undefined,cover,video);
   }
   const av=join(dir,'av.mp4'),silent=join(dir,'silent.mp4');
   await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=160x90:r=15:d=2','-f','lavfi','-i','anoisesrc=d=2:a=.01','-t','2','-c:v','libx264','-pix_fmt','yuv420p','-threads','2','-c:a','aac','-y',av],AbortSignal.timeout(20000));
   await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=160x90:r=10:d=2','-c:v','libx264','-pix_fmt','yuv420p','-threads','2','-an','-y',silent],AbortSignal.timeout(20000));
   assert.equal((await fetch(base+'/api/player/upload',{method:'POST',headers:{...auth(10,own.session),'content-type':'video/mp4','x-vynox-rights':'own'},body:await readFile(av)})).status,404);
   const first=await seed(av,'../Clip देव "\r\nX-Evil: yes 🎬'),second=await seed(silent,'Silent clip');
  assert.equal(first.kind,'video');assert.equal(first.audio,true);assert.equal(first.art,true);
  assert.equal(second.kind,'video');assert.equal(second.audio,false);assert.equal(second.art,true);
  // Persist chosen mode but reject impossible modes and cross-user IDs.
  let mode=await(await post('/api/player/state',{queue:[first.id,second.id],current:first.id,position:1,mode:'audio'})).json();
  assert.equal(mode.player.mode,'audio');assert.equal(mode.player.position,1);
  mode=await(await post('/api/player/state',{queue:[first.id,second.id],current:first.id,position:1,mode:'video'})).json();
  assert.equal(mode.player.mode,'video');
  mode=await(await post('/api/player/state',{queue:[second.id],current:second.id,mode:'audio'})).json();
  assert.equal(mode.player.mode,'video');
  assert.equal(library.state(10).mode,'video');assert.equal(library.state(11).mode,'audio');
  assert.equal(library.save(11,{queue:[first.id],current:first.id,mode:'video'}).current,null);

  const url=id=>base+'/api/player/media?id='+id;
  assert.equal((await fetch(url(first.id)+'&kind=video')).status,401);
  assert.equal((await fetch(url(first.id)+'&kind=video',{headers:{cookie:other.cookie}})).status,404);
  const r=await fetch(url(first.id)+'&kind=video',{headers:{cookie:own.cookie,range:'bytes=0-99'}});
  assert.equal(r.status,206);assert.equal(r.headers.get('content-type'),'video/mp4');assert.equal((await r.arrayBuffer()).byteLength,100);
  assert.match(r.headers.get('content-range'),/^bytes 0-99\//);
  assert.equal((await fetch(url(first.id)+'&kind=video',{headers:{cookie:own.cookie,range:'bytes=999999999-'}})).status,416);
  const h=await fetch(url(first.id)+'&kind=video',{method:'HEAD',headers:{cookie:own.cookie}});
  assert.equal(h.status,200);assert.equal(h.headers.get('accept-ranges'),'bytes');
  assert.equal((await fetch(url(first.id),{headers:{cookie:own.cookie}})).headers.get('content-type'),'audio/mpeg');
  assert.equal((await fetch(url(second.id),{headers:{cookie:own.cookie}})).status,404);
  const video=join(media,first.id+'.mp4'),audio=join(media,first.id+'.mp3'),art=join(media,first.id+'.jpg');
  assert.equal(r.headers.get('content-disposition'),null);assert.equal(h.headers.get('content-disposition'),null);
  assert.equal((await fetch(url(first.id)+'&kind=video&download=1')).status,401);
  assert.equal((await fetch(url(first.id)+'&kind=video&download=1',{headers:{cookie:other.cookie}})).status,404);
  for(const [kind,ext,file] of [['&kind=video','mp4',video],['','mp3',audio]]){
    const dl=await fetch(url(first.id)+kind+'&download=1',{headers:{cookie:own.cookie}});
    assert.equal(dl.status,200);assert.match(dl.headers.get('cache-control'),/private.*no-store/);
    const disposition=dl.headers.get('content-disposition');
    assert.match(disposition,/^attachment; filename="[a-zA-Z0-9 ._-]+\.(mp3|mp4)"; filename\*=UTF-8''/);
    const filename=decodeURIComponent(disposition.split("filename*=UTF-8''")[1]);
    assert.ok(filename.endsWith('.'+ext));assert.match(filename,/देव/);
    assert.doesNotMatch(filename,/[\u0000-\u001f\u007f<>:"/\\|?*]/);
    assert.equal(dl.headers.get('x-evil'),null);
    assert.deepEqual(Buffer.from(await dl.arrayBuffer()),await readFile(file));
    const resumed=await fetch(url(first.id)+kind+'&download=1',{headers:{cookie:own.cookie,range:'bytes=0-99'}});
    assert.equal(resumed.status,206);assert.equal(resumed.headers.get('content-disposition'),disposition);assert.equal((await resumed.arrayBuffer()).byteLength,100);
    const head=await fetch(url(first.id)+kind+'&download=1',{method:'HEAD',headers:{cookie:own.cookie}});
    assert.equal(head.status,200);assert.equal(head.headers.get('content-disposition'),disposition);assert.equal((await head.arrayBuffer()).byteLength,0);
  }
  assert.equal((await fetch(url(first.id)+'&kind=art&download=1',{headers:{cookie:own.cookie}})).headers.get('content-disposition'),null);

  assert.equal(first.bytes,(await stat(video)).size+(await stat(audio)).size+(await stat(art)).size);
  const probe=JSON.parse(await runTool('/usr/bin/ffprobe',['-v','error','-show_entries','stream=codec_name,codec_type,width,height,pix_fmt','-of','json',video],AbortSignal.timeout(10000)));
  assert.ok(probe.streams.some(s=>s.codec_name==='h264'&&s.pix_fmt==='yuv420p'&&s.width<=1280&&s.height<=720));
  assert.ok(probe.streams.some(s=>s.codec_name==='aac'));
  assert.equal((await post('/api/player/delete',{id:first.id})).status,200);
  for(const f of [video,audio,art])await assert.rejects(stat(f),{code:'ENOENT'});
  assert.equal((await fetch(url(first.id)+'&kind=video',{headers:{cookie:own.cookie}})).status,404);
  assert.equal((await fetch(url(second.id)+'&kind=video',{headers:{cookie:own.cookie}})).status,200);
 }finally{
  server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));
  rooms.close();await jobs.close();player.close();await rm(dir,{recursive:true,force:true});
 }
});
