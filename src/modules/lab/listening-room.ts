import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, mkdirSync, copyFileSync, readdirSync, rmSync, statSync, readFileSync, constants } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join, resolve } from 'node:path';
import { BotKeyboard, type Message } from '@mtcute/node';
import { readBotCommand } from '../../bot/command-input.js';
import { commandContext } from '../../config/scope.js';
import { bounded } from '../../bot/time.js';
import { isVerifiedGroupMember } from '../music/access.js';
import { logFailure } from '../../log.js';
import { LabError, ffmpegBase, localMediaInput, runTool, type LabJobs } from './jobs.js';
import { materialize, ownUpload } from './source.js';
import type { LabDeps } from './install.js';

const tokenPattern = /^[a-f0-9]{32}$/;
const emojiSet = new Set(['🔥','❤️','👏','🎶','😍','⚡']);
const lifetime = 60 * 60_000;
export type InitUser = { user: number; room: string };
export function validateInitData(raw: string, token: string, now = Date.now()): InitUser | undefined {
  if (!raw || raw.length > 8192 || !token) return;
  const params = new URLSearchParams(raw);
  if ([...params].some(([key]) => params.getAll(key).length !== 1)) return;
  const hash = params.get('hash') ?? '';
  if (!/^[a-f0-9]{64}$/.test(hash)) return;
  const parts = [...params].filter(([key]) => key !== 'hash').sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0);
  const data = parts.map(([key,value]) => key + '=' + value).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = createHmac('sha256', key).update(data).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash,'hex'))) return;
  const authDate = params.get('auth_date') ?? '';
  if (!/^\d{1,13}$/.test(authDate)) return;
  const age = now - Number(authDate)*1000;
  if (age < -30_000 || age > lifetime) return;
  const room = params.get('start_param') ?? '';
  if (!tokenPattern.test(room)) return;
  try {
    const user = JSON.parse(params.get('user') ?? '{}') as {id?: unknown; is_bot?: boolean};
    if (!Number.isSafeInteger(user.id) || Number(user.id) <= 0 || user.is_bot) return;
    return { user: Number(user.id), room };
  }catch{return;}
}

type Reaction = { id: number; emoji: string; at: number };
type Room = { token: string; chat: number; host: number; title: string; seconds: number; file: string; expires: number;
  playing: boolean; position: number; changed: number; reactions: Reaction[]; serial: number;
  fires: Map<number,Set<number>>; guests: Map<number,number>; reactionAt: Map<number,number>; controlAt: number };
export class ListeningRooms {
  private rooms = new Map<string,Room>();
  private timer: NodeJS.Timeout;
  constructor(private directory: string, private now = Date.now) {
    mkdirSync(directory, {recursive:true,mode:0o700});
    for(const name of readdirSync(directory)) if(/^room-[a-f0-9]{32}\.mp3$/.test(name))rmSync(join(directory,name),{force:true});
    this.timer=setInterval(()=>this.expire(),30_000);this.timer.unref();
  }
  private expire() { for(const r of this.rooms.values())if(r.expires<=this.now())this.remove(r); }
  private remove(r:Room) { this.rooms.delete(r.token);rmSync(r.file,{force:true}); }
  open(chat:number,host:number,title:string,seconds:number,source:string) {
    this.expire();
    if(!Number.isSafeInteger(chat)||chat>=0||!Number.isSafeInteger(host)||host<=0||!Number.isFinite(seconds)||seconds<1||seconds>300)
      throw new LabError('Invalid room audio.');
    if(this.rooms.size>=8||[...this.rooms.values()].some(r=>r.chat===chat))throw new LabError('This group already has a room, or all eight room slots are full.');
    const token=randomBytes(16).toString('hex'), file=join(this.directory,'room-'+token+'.mp3');
    if(statSync(source).size>8*1024*1024)throw new LabError('Room audio is too large.');
    copyFileSync(source,file,constants.COPYFILE_EXCL);
    const r:Room={token,chat,host,title:title.slice(0,120),seconds,file,expires:this.now()+lifetime,
      playing:false,position:0,changed:this.now(),reactions:[],serial:0,fires:new Map(),guests:new Map(),reactionAt:new Map(),controlAt:-Infinity};
    this.rooms.set(token,r);return r;
  }
  get(token:string) { this.expire();return this.rooms.get(token); }
  find(chat:number) { this.expire();return [...this.rooms.values()].find(r=>r.chat===chat); }
  occupied(){this.expire();return !!this.rooms.size;}
  closeRoom(chat:number,actor:number) {const r=this.find(chat);if(!r||r.host!==actor)return false;this.remove(r);return true;}
  position(r:Room) {return Math.min(r.seconds,Math.max(0,r.position+(r.playing?(this.now()-r.changed)/1000:0)));}
  join(r:Room,user:number) {
    for(const [id,time] of r.guests)if(this.now()-time>120_000)r.guests.delete(id);
    if(!r.guests.has(user)&&r.guests.size>=64)return false;
    r.guests.set(user,this.now());return true;
  }
  control(r:Room,user:number,action:unknown,pos:unknown) {
    if(r.host!==user)return false;
    const now=this.now();
    if(now-r.controlAt<500)return false;
    const position=this.position(r);
    if(action==='play') {r.position=position>=r.seconds?0:position;r.playing=true;}
    else if(action==='pause'){r.position=position;r.playing=false;}
    else if(action==='seek'&&typeof pos==='number'&&Number.isFinite(pos)&&pos>=0&&pos<=r.seconds){r.position=pos;}
    else return false;
    r.changed=now;r.controlAt=now;return true;
  }
  react(r:Room,user:number,emoji:unknown) {
    if(typeof emoji!=='string'||!emojiSet.has(emoji)||!r.guests.has(user))return false;
    const now=this.now(),prior=r.reactionAt.get(user)??-Infinity;
    if(now-prior<2000||!r.playing||this.position(r)>=r.seconds)return false;
    if(!r.reactionAt.has(user)&&r.reactionAt.size>=256)return false;
    r.reactionAt.set(user,now);
    const position=this.position(r);
    r.reactions.push({id:++r.serial,emoji,at:now});
    if(r.reactions.length>100)r.reactions.shift();
    if(emoji==='🔥'){
      const bucket=Math.floor(position/5)*5;
      const users=r.fires.get(bucket)??new Set<number>();
      users.add(user);r.fires.set(bucket,users);
    }
    return true;
  }
  snapshot(r:Room,user:number) {
    const position=this.position(r);
    let most:{at:number;count:number}|null=null;
    for(const [at,users] of r.fires)if(!most||users.size>most.count||users.size===most.count&&at<most.at)most={at,count:users.size};
    return {title:r.title,duration:r.seconds,position,playing:r.playing&&position<r.seconds,host:r.host===user,
      guests:r.guests.size,serverTime:this.now(),reactions:r.reactions.filter(x=>this.now()-x.at<10_000),most};
  }
  close(){clearInterval(this.timer);for(const r of this.rooms.values())this.remove(r);}
}
type ServerOptions = { rooms: ListeningRooms; botToken:string; origin:string; member:(chat:number,user:number)=>Promise<boolean>;
  now?:()=>number; assets?:string };
const json = (res:ServerResponse,code:number,data:unknown) => {
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));
};
async function body(req:IncomingMessage) {
  if(!String(req.headers['content-type']??'').startsWith('application/json'))throw new Error('JSON required');
  let bytes=0;const parts:Buffer[]=[];
  for await(const part of req){const buffer=Buffer.from(part);bytes+=buffer.length;if(bytes>2048)throw new Error('Payload too large');parts.push(buffer);}
  const data=JSON.parse(Buffer.concat(parts).toString());
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Invalid body');
  return data as Record<string,unknown>;
}
export function makeRoomServer(options:ServerOptions) {
  const {rooms,botToken,origin,member}=options,now=options.now??Date.now;
  const assets=options.assets??resolve(import.meta.dirname,'../../../web/listening-room');
  const files=new Map([
    ['/',{type:'text/html; charset=utf-8',data:readFileSync(join(assets,'index.html'))}],
    ['/app.js',{type:'text/javascript; charset=utf-8',data:readFileSync(join(assets,'app.js'))}],
    ['/style.css',{type:'text/css; charset=utf-8',data:readFileSync(join(assets,'style.css'))}],
  ]);
  const rate=new Map<number,{start:number;count:number}>();
  const memberships=new Map<string,{expires:number;check:Promise<boolean>}>();
  let concurrent=0;
  const request=async(req:IncomingMessage,res:ServerResponse)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; media-src blob:; img-src 'self' data:; base-uri 'none'; form-action 'none'");
    const path=new URL(req.url??'/',origin).pathname, staticFile=files.get(path);
    if(req.method==='GET'&&staticFile){res.writeHead(200,{'Content-Type':staticFile.type});res.end(staticFile.data);return;}
    if(!['/api/state','/api/media','/api/control','/api/react'].includes(path)){json(res,404,{error:'Not found'});return;}
    if(req.headers.origin&&req.headers.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
    const raw=req.headers.authorization;
    const auth=typeof raw==='string'&&raw.startsWith('TMA ')?validateInitData(raw.slice(4),botToken,now()):undefined;
    if(!auth){json(res,401,{error:'Open this room through Telegram.'});return;}
    const time=now();
    if(rate.size>=4096&&!rate.has(auth.user)){for(const [id,item] of rate)if(time-item.start>=60_000)rate.delete(id);}
    let bucket=rate.get(auth.user);
    if(!bucket&&rate.size>=4096){json(res,429,{error:'Too many clients'});return;}
    if(!bucket||time-bucket.start>=60_000){bucket={start:time,count:0};rate.set(auth.user,bucket);}
    if(++bucket.count>180){json(res,429,{error:'Slow down'});return;}
    const room=rooms.get(auth.room);
    if(!room){json(res,404,{error:'Room expired or closed'});return;}
    const memberKey=room.token+':'+auth.user;
    let membership=memberships.get(memberKey);
    if(!membership||membership.expires<=time){
      for(const [id,item] of memberships)if(item.expires<=time)memberships.delete(id);
      if(memberships.size>=1024){json(res,429,{error:'Too many members'});return;}
      membership={expires:time+15_000,check:bounded(Promise.resolve().then(()=>member(room.chat,auth.user)),5000).catch(()=>false)};
      memberships.set(memberKey,membership);
    }
    if(!await membership.check||rooms.get(auth.room)!==room){json(res,403,{error:'Verified group membership is required.'});return;}
    if(!rooms.join(room,auth.user)){json(res,429,{error:'Room is full'});return;}
    if(req.method==='GET'&&path==='/api/state'){json(res,200,rooms.snapshot(room,auth.user));return;}
    if(req.method==='GET'&&path==='/api/media'){
      res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':statSync(room.file).size});
      await pipeline(createReadStream(room.file),res).catch(()=>{});return;
    }
    if(req.method==='POST'&&(path==='/api/control'||path==='/api/react')){
      const data=await body(req).catch(()=>undefined);
      if(!data){json(res,400,{error:'Invalid JSON'});return;}
      if(rooms.get(auth.room)!==room){json(res,404,{error:'Room closed'});return;}
      const accepted=path==='/api/control'?rooms.control(room,auth.user,data.action,data.position):rooms.react(room,auth.user,data.emoji);
      if(!accepted){json(res,403,{error:'Action not allowed or rate limited.'});return;}
      json(res,200,rooms.snapshot(room,auth.user));return;
    }
    json(res,405,{error:'Method not allowed'});
  };
  const server=createServer((req,res)=>{
    if(concurrent>=48){json(res,503,{error:'Busy'});return;}
    concurrent++;
    void request(req,res).catch(()=>{if(!res.headersSent)json(res,500,{error:'Room unavailable'});else res.destroy();}).finally(()=>concurrent--);
  });
  server.headersTimeout=10000;server.requestTimeout=15000;server.keepAliveTimeout=5000;
  server.maxHeadersCount=32;server.setTimeout(20000,socket=>socket.destroy());
  return server;
}

export function listeningConfig(env=process.env) {
  if(!env.VM_LISTEN_URL?.trim())return;
  try{
    const url=new URL(env.VM_LISTEN_URL.trim());
    if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)return;
    const port=Number(env.VM_LISTEN_PORT||8787),app=env.VM_LISTEN_APP_NAME?.trim();
    if(!Number.isInteger(port)||port<1024||port>65535||app&&!/^[a-zA-Z0-9_]{3,32}$/.test(app))return;
    return {origin:url.origin,port,app};
  }catch{return;}
}
export function installListeningRoom(deps:LabDeps,jobs:LabJobs){
  const{tg,dispatcher,stateDir,ffmpeg,botHandles,shutdown,updating}=deps;
  const cfg=listeningConfig(),botToken=deps.botToken;
  if(!cfg||!botToken||!botHandles[0]){
    dispatcher.onNewMessage(m=>{
      if(m.isOutgoing||m.isService||readBotCommand(m.text,botHandles)?.word!=='room'||commandContext(m.chat,m.sender)!=='group'||!jobs.permitCommand(m.sender.id))return;
      void tg.sendText(m.chat.inputPeer,'Listening Room is disabled. Configure its HTTPS Mini App URL on the host.',{replyTo:m.id,abortSignal:AbortSignal.timeout(8000)}).catch(()=>{});
    },5);
    return {occupied:()=>false,close:async()=>{}};
  }
  const rooms=new ListeningRooms(join(stateDir,'listening-room'));
  const server=makeRoomServer({rooms,botToken,origin:cfg.origin,member:async(chat,user)=>{
    const m=await tg.getChatMember({chatId:chat,userId:user}).catch(()=>null);return isVerifiedGroupMember(m);
  }});
  let available=false;
  server.on('error',error=>{available=false;logFailure('lab','Listening Room loopback server unavailable',error);});
  server.listen(cfg.port,'127.0.0.1',()=>{available=true;});
  const say=(m:Message,text:string)=>tg.sendText(m.chat.inputPeer,text,{replyTo:m.id,abortSignal:AbortSignal.timeout(8000)});
  const handle=async(m:Message)=>{
    if(m.isOutgoing||m.isService||shutdown.signal.aborted)return;
    const input=readBotCommand(m.text,botHandles),actor=m.sender;
    if(input?.word!=='room'||commandContext(m.chat,actor)!=='group'||!jobs.permitCommand(actor.id))return;
    if(input.args==='close'){await say(m,rooms.closeRoom(m.chat.id,actor.id)?'Listening Room closed.':'Only the room host can close it.');return;}
    if(input.args!=='own')throw new LabError('Reply to your authorized audio with /room own to start a shared Mini App room.');
    if(!available||await updating())throw new LabError('Listening Room is offline or updating.');
    const source=await ownUpload(tg,m,actor.id);
    const receipt=await say(m,'🎧 Listening Room queued…');
    const progress=async(text:string)=>{await bounded(tg.editMessage({chatId:m.chat.inputPeer,message:receipt.id,text:'🎧 '+text}),8000).catch(()=>{});};
    await jobs.submit(actor.id,180_000,progress,async task=>{
      const input=join(task.directory,'input.audio'),output=join(task.directory,'room.mp3');
      await task.progress('Preparing uploaded audio…');await materialize(tg,source,input,task.signal);
      await runTool(ffmpeg,[...ffmpegBase,...localMediaInput,input,'-map','0:a:0','-t','300','-map_metadata','-1','-c:a','libmp3lame','-b:a','128k',output],task.signal);
      const probe=JSON.parse(await runTool(join(resolve(ffmpeg,'..'),'ffprobe'),
        ['-v','error','-show_entries','format=duration','-of','json',output],task.signal)) as {format:{duration:string}};
      const seconds=Math.min(300,Number(probe.format.duration));
      const room=rooms.open(m.chat.id,actor.id,source.title,seconds,output);
      try{
        const link='https://t.me/'+botHandles[0]+(cfg.app?'/'+cfg.app:'')+'?startapp='+room.token;
        await tg.sendText(m.chat.inputPeer,'🎧 Listening Room · '+source.title+'\nOpen and tap Enable audio. Host controls synchronized playback. Rooms expire in one hour.',
          {replyTo:receipt.id,replyMarkup:BotKeyboard.inline([[BotKeyboard.url('Open Listening Room',link)]]),abortSignal:task.signal});
      }catch(error){rooms.closeRoom(m.chat.id,actor.id);throw error;}
      await task.progress('Room ready ✓');
    });
  };
  dispatcher.onNewMessage(m=>{void handle(m).catch(async error=>{
    if(!(error instanceof LabError))logFailure('lab','Listening Room request failed',error,m.chat.id);
    await say(m,error instanceof LabError?error.message:'Listening Room creation failed.').catch(()=>{});
  });},5);
  return {occupied:()=>rooms.occupied(),close:async()=>{available=false;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));rooms.close();}};
}
