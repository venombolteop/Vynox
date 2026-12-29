import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { PlayerLibrary, validTrackId } from './player-library.js';
import { LabError } from './jobs.js';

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
const publicError=(e:unknown)=>e instanceof LabError?e.message:'Unable to complete that operation.';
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
export class PlayerApi{
 private sessions=new Map<number,Session>();
 private tokens=new Map<string,Session>();
 private mediaRate=new Map<number,{since:number;count:number}>();
 private stopped=false;
 constructor(readonly library:PlayerLibrary,private now=Date.now,private scope:'normal'|'restricted-video'='normal'){}
 get prefix(){return this.scope==='restricted-video'?'/api/private-player':'/api/player';}
 private get sessionHeader(){return this.scope==='restricted-video'?'x-vynox-private-session':'x-vynox-session';}
 private get cookieName(){return this.scope==='restricted-video'?'vynox_private_music':'vynox_music';}
 revoke(user:number){const s=this.sessions.get(user);if(s){this.sessions.delete(user);this.tokens.delete(s.id);}this.mediaRate.delete(user);}
 private prune(){
  const now=this.now();
  for(const [uid,s] of this.sessions)if(s.expires<=now){this.sessions.delete(uid);this.tokens.delete(s.id);this.mediaRate.delete(uid);}
 }
 bootstrap(user:number,previous:unknown){
  this.prune();
  const current=this.sessions.get(user);
  if(current&&current.id===previous&&current.expires>this.now()){current.expires=this.now()+ttl;return current;}
  if(!current&&this.sessions.size>=4096)throw new LabError('Too many active sessions.');
  if(current)this.tokens.delete(current.id);
  const session={id:randomBytes(24).toString('hex'),user,expires:this.now()+ttl};
  this.sessions.set(user,session);this.tokens.set(session.id,session);return session;
 }
  active(user:number,value:unknown){const s=this.sessions.get(user);return !!s&&s.id===value&&s.expires>this.now();}
  sessionFromToken(value:unknown){
   const s=typeof value==='string'&&sessionPattern.test(value)?this.tokens.get(value):undefined;
   if(!s||s.expires<=this.now()||this.sessions.get(s.user)!==s)return;
   return s;
  }
  cookieSession(req:IncomingMessage){
   const value=String(req.headers.cookie??'').split(';').map(p=>p.trim()).filter(p=>p.startsWith(this.cookieName+'='));
   if(value.length!==1)return;
   return this.sessionFromToken(value[0]!.slice(this.cookieName.length+1));
  }
  async media(req:IncomingMessage,res:ServerResponse,url:URL,allow?:(user:number)=>boolean){
   const session=this.cookieSession(req);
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
  async handle(req:IncomingMessage,res:ServerResponse,url:URL,user:number,secure=true){
  try{
   const route=url.pathname.slice(this.prefix.length);
   if(route==='/upload'||route.startsWith('/job')){playerJson(res,404,{error:'Not found.'});return;}
   if(url.pathname===this.prefix+'/bootstrap'&&req.method==='GET'){
    const session=this.bootstrap(user,req.headers[this.sessionHeader]);
     res.setHeader('Set-Cookie',this.cookieName+'='+session.id+'; Path='+this.prefix+'/media; Max-Age=3600'+(secure?'; Secure':'')+'; HttpOnly; SameSite=Strict');
    playerJson(res,200,{session:session.id,...this.library.dashboard(user)});return;
   }
   if(!this.active(user,req.headers[this.sessionHeader])){playerJson(res,409,{error:'This player session is no longer active. Reopen in Telegram.'});return;}
   if(url.pathname===this.prefix+'/library'&&req.method==='GET'){playerJson(res,200,this.library.dashboard(user));return;}
   if(req.method!=='POST'){playerJson(res,405,{error:'Method not allowed.'});return;}
   const data=await readPlayerBody(req).catch(()=>{throw new LabError('Invalid request.');});
   switch(url.pathname.slice(this.prefix.length)){
    case '/state':playerJson(res,200,{player:this.library.save(user,data)});return;
    case '/favorite':if(!this.library.favorite(user,data.id,data.on))throw new LabError('Track not found.');break;
    case '/delete':if(!this.library.delete(user,data.id))throw new LabError('Track not found.');break;
    case '/playlist':this.library.playlist(user,data);break;
    case '/heard':if(!this.library.remember(user,data.track??data.id))throw new LabError('Track not found.');break;
    case '/history':this.library.clearRecent(user,data.id);break;
    default:playerJson(res,404,{error:'Not found.'});return;
   }
   playerJson(res,200,this.library.dashboard(user));
  }catch(error){if(!res.headersSent)playerJson(res,error instanceof LabError?400:500,{error:publicError(error)});}
 }
 close(){this.stopped=true;this.sessions.clear();this.tokens.clear();this.library.close();}
}
