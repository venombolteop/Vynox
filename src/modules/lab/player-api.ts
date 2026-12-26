import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, createWriteStream, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { MAX_UPLOAD, PlayerLibrary, validTrackId, type Track } from './player-library.js';
import { ffmpegBase, localMediaInput, LabError, runTool, type LabJobs } from './jobs.js';

const ttl=60*60_000,sessionPattern=/^[a-f0-9]{48}$/;
export const playerJson=(res:ServerResponse,status:number,data:unknown)=>{
 res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
 res.end(JSON.stringify(data));
};
export async function readPlayerBody(req:IncomingMessage,limit=16384){
 if(!String(req.headers['content-type']??'').startsWith('application/json'))throw new LabError('JSON required.');
 let n=0;const chunks:Buffer[]=[];
 for await(const value of req){const chunk=Buffer.from(value);n+=chunk.length;if(n>limit)throw new LabError('Request too large.');chunks.push(chunk);}
 const data=JSON.parse(Buffer.concat(chunks).toString());
 if(!data||typeof data!=='object'||Array.isArray(data))throw new LabError('Invalid request.');
 return data as Record<string,unknown>;
}
type Session={id:string;user:number;expires:number};
type UploadJob={id:string;user:number;status:'queued'|'processing'|'ready'|'failed';message:string;expires:number;track?:Track};
const publicError=(e:unknown)=>e instanceof LabError?e.message:'Unable to complete that operation.';
function readMeta(value:unknown,max:number){
 if(typeof value!=='string'||value.length>2000)return '';
 try{return decodeURIComponent(value).replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);}catch{return '';}
}
// Filename metadata is user-controlled. Strip path/device/control characters,
// keep the extension fixed by the stored encoding, and send an ASCII fallback
// plus the UTF-8 RFC 5987 filename for clients supporting non-Latin names.
function attachmentName(title:string,extension:'mp3'|'mp4'){
 const raw=title.toWellFormed().normalize('NFC')
  .replace(/[\p{Cc}\p{Cf}<>:"/\\|?*%]/gu,'_').replace(/\s+/gu,' ').trim()
  .replace(/^[. ]+|[. ]+$/g,'');
 const chars=Array.from(raw).slice(0,96);while(Buffer.byteLength(chars.join(''),'utf8')>180)chars.pop();
 let name=chars.join('').replace(/[. ]+$/g,'')||'Vynox media';
 const reserved=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
 if(reserved.test(name))name='Vynox '+name;
 let fallback=name.normalize('NFKD').replace(/[^a-zA-Z0-9 ._-]/g,'_').replace(/_+/g,'_')
  .replace(/^[. _-]+|[. _-]+$/g,'')||'Vynox media';
 if(reserved.test(fallback))fallback='Vynox '+fallback;
 const filename=name+'.'+extension;
 const encoded=encodeURIComponent(filename).replace(/[!'()*]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
 return 'attachment; filename="'+fallback+'.'+extension+'"; filename*=UTF-8\'\''+encoded;
}
type ProbeStream={index:number;codec_type?:string;width?:number;height?:number;disposition?:{attached_pic?:number}};
async function probe(ffmpeg:string,source:string,signal:AbortSignal){
 const raw=await runTool(join(dirname(ffmpeg),'ffprobe'),['-v','error',...localMediaInput,source,
  '-show_entries','format=duration:format_tags=title,artist:stream=index,codec_type,width,height:stream_disposition=attached_pic','-of','json'],signal,{maxOutput:32768});
 const p=JSON.parse(raw) as {format?:{duration?:string;tags?:Record<string,string>};streams?:ProbeStream[]};
 const seconds=Number(p.format?.duration),streams=(p.streams??[]).filter(s=>Number.isSafeInteger(s.index)&&s.index>=0);
 const audio=streams.find(s=>s.codec_type==='audio');
 const video=streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
 const cover=streams.find(s=>s.codec_type==='video'&&s.disposition?.attached_pic)??video;
 if((!audio&&!video)||!Number.isFinite(seconds)||seconds<1||seconds>300.3)
  throw new LabError('Use an audio or video file between one second and five minutes.');
 // Bound decoded frame size before sending untrusted input to the encoder.
 if(video&&(!Number.isSafeInteger(video.width)||!Number.isSafeInteger(video.height)||video.width!<2||video.height!<2||video.width!>4096||video.height!>4096))
  throw new LabError('Video dimensions must be between 2 and 4096 pixels.');
 return {seconds,tags:p.format?.tags??{},audio,video,cover};
}
export class PlayerApi{
 private sessions=new Map<number,Session>();
 private tokens=new Map<string,Session>();
 private uploads=new Map<string,UploadJob>();
 private receiving=new Set<number>();
 private mediaRate=new Map<number,{since:number;count:number}>();
 private stopped=false;
 constructor(readonly library:PlayerLibrary,private temp:string,private jobs:LabJobs,private ffmpeg:string,private now=Date.now,private scope:'normal'|'restricted-video'='normal'){
  mkdirSync(temp,{recursive:true,mode:0o700});
  for(const f of readdirSync(temp))if(/^upload-[a-zA-Z0-9]{6}$/.test(f))rmSync(join(temp,f),{recursive:true,force:true});
 }
 get prefix(){return this.scope==='restricted-video'?'/api/private-player':'/api/player';}
 private get sessionHeader(){return this.scope==='restricted-video'?'x-vynox-private-session':'x-vynox-session';}
 private get cookieName(){return this.scope==='restricted-video'?'vynox_private_music':'vynox_music';}
 revoke(user:number){const s=this.sessions.get(user);if(s){this.sessions.delete(user);this.tokens.delete(s.id);}this.mediaRate.delete(user);}
 private prune(){
  const now=this.now();
  for(const [uid,s] of this.sessions)if(s.expires<=now){this.sessions.delete(uid);this.tokens.delete(s.id);this.mediaRate.delete(uid);}
  for(const [id,j] of this.uploads)if(j.expires<=now&&['ready','failed'].includes(j.status))this.uploads.delete(id);
 }
 bootstrap(user:number,previous:unknown){
  this.prune();
  const current=this.sessions.get(user);
  if(current&&current.id===previous&&current.expires>this.now())return current;
  if(!current&&this.sessions.size>=4096)throw new LabError('Too many active sessions.');
  if(current)this.tokens.delete(current.id);
  const session={id:randomBytes(24).toString('hex'),user,expires:this.now()+ttl};
  this.sessions.set(user,session);this.tokens.set(session.id,session);return session;
 }
 active(user:number,value:unknown){const s=this.sessions.get(user);return !!s&&s.id===value&&s.expires>this.now();}
 private cookie(req:IncomingMessage){
  const value=String(req.headers.cookie??'').split(';').map(p=>p.trim()).filter(p=>p.startsWith(this.cookieName+'='));
  if(value.length!==1)return;
  const id=value[0]!.slice(this.cookieName.length+1),s=sessionPattern.test(id)?this.tokens.get(id):undefined;
  if(!s||s.expires<=this.now()||this.sessions.get(s.user)!==s)return;
  return s;
 }
 async media(req:IncomingMessage,res:ServerResponse,url:URL,allow?:(user:number)=>boolean){
  const session=this.cookie(req);
  if(!session||allow&&!allow(session.user)){playerJson(res,401,{error:'Open in Telegram.'});return;}
  const now=this.now();let usage=this.mediaRate.get(session.user);
  if(!usage||now-usage.since>=60_000){usage={since:now,count:0};this.mediaRate.set(session.user,usage);}
  if(++usage.count>180){playerJson(res,429,{error:'Slow down.'});return;}
  const id=url.searchParams.get('id'),requested=url.searchParams.get('kind'),kind=requested==='art'?'jpg':requested==='video'?'mp4':'mp3';
  if(this.scope==='restricted-video'&&kind!=='mp4'){playerJson(res,404,{error:'Media not found.'});return;}
  if(!validTrackId(id)){playerJson(res,404,{error:'Media not found.'});return;}
  const file=this.library.media(session.user,id,kind);
  if(!file){playerJson(res,404,{error:'Media not found.'});return;}
  let size:number;try{size=statSync(file).size;}catch{playerJson(res,404,{error:'Media not found.'});return;}
  const type=kind==='jpg'?'image/jpeg':kind==='mp4'?'video/mp4':'audio/mpeg';
  let start=0,end=size-1,partial=false;
  const header=req.headers.range;
  if(header&&kind!=='jpg'){
   const m=/^bytes=(\d*)-(\d*)$/.exec(header);
   if(!m||(!m[1]&&!m[2])){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
   if(!m[1])start=Math.max(0,size-Number(m[2]));
   else{start=Number(m[1]);if(m[2])end=Math.min(size-1,Number(m[2]));}
   if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=size){res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
   partial=true;
  }
  const download=url.searchParams.get('download')==='1'&&kind!=='jpg';
  const disposition=download?attachmentName(this.library.get(session.user,id)?.title??'Vynox media',kind):undefined;
  res.writeHead(partial?206:200,{'Content-Type':type,'Content-Length':end-start+1,'Accept-Ranges':'bytes',
   ...(disposition?{'Content-Disposition':disposition}:{}),
   'Cache-Control':'private, no-store',...(partial?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})});
  if(req.method==='HEAD'){res.end();return;}
  await pipeline(createReadStream(file,{start,end}),res).catch(()=>{});
 }
 private async upload(req:IncomingMessage,user:number){
  this.prune();
  if(this.stopped||req.headers['x-vynox-rights']!=='own')throw new LabError('Confirm your rights to process and store this media.');
  const mime=String(req.headers['content-type']??'').split(';')[0]!;
  if((this.scope==='restricted-video'||!mime.startsWith('audio/'))&&!mime.startsWith('video/')&&mime!=='application/octet-stream')throw new LabError('Choose an audio or video file.');
  const length=Number(req.headers['content-length']??0);
  if(!Number.isFinite(length)||length<0||length>MAX_UPLOAD)throw new LabError('Media exceeds 32 MiB.');
  if(this.receiving.has(user)||this.receiving.size>=3||[...this.uploads.values()].some(j=>j.user===user&&['queued','processing'].includes(j.status))||
    this.uploads.size>=128)throw new LabError('An upload is already in progress or the queue is full.');
  this.library.assertCapacity(user);this.receiving.add(user);
  let directory:string|undefined;
  try{
   directory=await mkdtemp(join(this.temp,'upload-'));
   const source=join(directory,'source.media'),hash=createHash('sha256');
   let bytes=0;
   const meter=new Transform({transform(chunk:Buffer,_enc,done){bytes+=chunk.length;if(bytes>MAX_UPLOAD){done(new LabError('Media exceeds 32 MiB.'));return;}
     hash.update(chunk);done(null,chunk);}});
   await pipeline(req,meter,createWriteStream(source,{flags:'wx',mode:0o600}),{signal:AbortSignal.timeout(120_000)});
   if(!bytes)throw new LabError('Empty media file.');
   const sha=hash.digest('hex'),id=randomBytes(12).toString('hex');
   const title=readMeta(req.headers['x-vynox-title'],120),artist=readMeta(req.headers['x-vynox-artist'],80);
   const prior=this.library.findSha(user,sha);
   if(prior){
    const result:UploadJob={id,user,status:'ready',message:'Already in your library.',track:prior,expires:this.now()+ttl};
    this.uploads.set(id,result);return result;
   }
   const job:UploadJob={id,user,status:'queued',message:'Waiting for CPU queue…',expires:this.now()+ttl};
   this.uploads.set(id,job);
   const ownedDir=directory;directory=undefined;
   const progress=async(message:string)=>{job.status='processing';job.message=message;};
   void this.jobs.submit(user,180_000,progress,async task=>{
    await task.progress('Checking media…');
    const meta=await probe(this.ffmpeg,source,task.signal);
    if(this.scope==='restricted-video'&&!meta.video)throw new LabError('Choose a video file.');
    let output:string|undefined,video:string|undefined,cover:string|undefined;
    if(meta.audio&&this.scope==='normal'){
      output=join(task.directory,'audio.mp3');
      await task.progress('Preparing private audio copy…');
      await runTool(this.ffmpeg,[...ffmpegBase,...localMediaInput,source,'-map','0:'+meta.audio.index,'-vn','-sn','-dn','-t','300',
        '-map_metadata','-1','-map_chapters','-1','-c:a','libmp3lame','-b:a','128k',output],task.signal);
    }
    if(meta.video){
      video=join(task.directory,'video.mp4');
      await task.progress('Preparing private video copy (up to 720p)…');
      await runTool(this.ffmpeg,[...ffmpegBase,'-filter_threads','2',...localMediaInput,source,
       '-map','0:'+meta.video.index,...(meta.audio?['-map','0:'+meta.audio.index]:['-an']),'-sn','-dn','-t','300',
       '-map_metadata','-1','-map_chapters','-1','-vf','scale=w=min(1280\\,iw):h=min(720\\,ih):force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,fps=30',
       '-c:v','libx264','-threads','2','-preset','veryfast','-pix_fmt','yuv420p','-b:v','650k','-maxrate','850k','-bufsize','1700k',
       ...(meta.audio?['-c:a','aac','-b:a','96k','-ac','2']:[]),'-movflags','+faststart',video],task.signal);
    }
    if(meta.cover&&this.scope==='normal'){
      const image=join(task.directory,'cover.jpg');
      try{await runTool(this.ffmpeg,[...ffmpegBase,...localMediaInput,video??source,
       '-map',video?'0:v:0':'0:'+meta.cover.index,'-frames:v','1',
       '-vf','scale=320:320:force_original_aspect_ratio=decrease','-q:v','5',image],task.signal);
       if(statSync(image).size<=256*1024)cover=image;
      }catch{/* Preview artwork is optional. */}
    }
    task.signal.throwIfAborted();
    return this.library.add(user,{sha,seconds:meta.seconds,title:title||meta.tags.title||(video?'Untitled video':'Untitled audio'),artist:artist||meta.tags.artist||''},output,cover,video);
   }).then(item=>{job.status='ready';job.message='Added to your library.';job.track=item;},
    error=>{job.status='failed';job.message=publicError(error);})
    .finally(()=>{job.expires=this.now()+ttl;void rm(ownedDir,{recursive:true,force:true}).catch(()=>{});});
   return job;
  }finally{this.receiving.delete(user);if(directory)await rm(directory,{recursive:true,force:true}).catch(()=>{});}
 }
 async handle(req:IncomingMessage,res:ServerResponse,url:URL,user:number){
  try{
   if(url.pathname===this.prefix+'/bootstrap'&&req.method==='GET'){
    const session=this.bootstrap(user,req.headers[this.sessionHeader]);
    res.setHeader('Set-Cookie',this.cookieName+'='+session.id+'; Path='+this.prefix+'/media; Max-Age=3600; Secure; HttpOnly; SameSite=Strict');
    playerJson(res,200,{session:session.id,...this.library.dashboard(user)});return;
   }
   if(!this.active(user,req.headers[this.sessionHeader])){playerJson(res,409,{error:'This player session is no longer active. Reopen in Telegram.'});return;}
   if(url.pathname===this.prefix+'/library'&&req.method==='GET'){playerJson(res,200,this.library.dashboard(user));return;}
   if(url.pathname===this.prefix+'/job'&&req.method==='GET'){
    const job=this.uploads.get(url.searchParams.get('id')??'');
    if(!job||job.user!==user){playerJson(res,404,{error:'Upload not found.'});return;}
    playerJson(res,200,{id:job.id,status:job.status,message:job.message,track:job.track});return;
   }
   if(req.method!=='POST'){playerJson(res,405,{error:'Method not allowed.'});return;}
   if(url.pathname===this.prefix+'/upload'){
    const job=await this.upload(req,user);playerJson(res,202,{id:job.id,status:job.status,message:job.message,track:job.track});return;
   }
   const data=await readPlayerBody(req).catch(()=>{throw new LabError('Invalid request.');});
   switch(url.pathname.slice(this.prefix.length)){
    case '/state':playerJson(res,200,{player:this.library.save(user,data)});return;
    case '/favorite':if(!this.library.favorite(user,data.id,data.on))throw new LabError('Track not found.');break;
    case '/delete':if(!this.library.delete(user,data.id))throw new LabError('Track not found.');break;
    case '/playlist':this.library.playlist(user,data);break;
    case '/heard':if(!this.library.heard(user,data.id))throw new LabError('Track not found.');break;
    case '/history':this.library.clearRecent(user,data.id);break;
    default:playerJson(res,404,{error:'Not found.'});return;
   }
   playerJson(res,200,this.library.dashboard(user));
  }catch(error){if(!res.headersSent)playerJson(res,error instanceof LabError?400:500,{error:publicError(error)});}
 }
 close(){this.stopped=true;this.sessions.clear();this.tokens.clear();this.library.close();}
}
