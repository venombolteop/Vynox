import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isIP } from 'node:net';
import { createReadStream, mkdirSync, chmodSync, lstatSync, copyFileSync, readdirSync, rmSync, statSync, readFileSync, writeFileSync, constants } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { join, resolve } from 'node:path';
import { BotKeyboard, type Message } from '@mtcute/node';
import { readBotCommand } from '../../bot/command-input.js';
import { commandContext } from '../../config/scope.js';
import { bounded } from '../../bot/time.js';
import { isVerifiedGroupMember } from '../music/access.js';
import { log, logFailure } from '../../log.js';
import { LabError, ffmpegBase, localMediaInput, runTool, type LabJobs } from './jobs.js';
import { materialize, ownUpload } from './source.js';
import type { LabDeps } from './install.js';
import { PlayerLibrary } from './player-library.js';
import { PlayerApi, playerJson } from './player-api.js';
import { PlayerDiscovery } from './player-discovery.js';
import { PlayerGames } from './player-games.js';
import { PrivateSources } from './private-sources.js';
import { ApiPlayer } from './api-player.js';
import { AiAssistant } from './ai-assistant.js';
import { MovieBox, MovieBoxError, MovieBoxVipRequired } from './moviebox.js';

const tokenPattern = /^[a-f0-9]{32}$/;
const emojiSet = new Set(['🔥','❤️','👏','🎶','😍','⚡']);
const lifetime = 60 * 60_000;
export type InitUser = { user: number; room?: string; name?: string };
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
  const launch = params.get('start_param') ?? '';
  const room = tokenPattern.test(launch) ? launch : undefined;
  try {
    const user = JSON.parse(params.get('user') ?? '{}') as {id?: unknown; is_bot?: boolean; first_name?: unknown};
    if (!Number.isSafeInteger(user.id) || Number(user.id) <= 0 || user.is_bot) return;
    const name=typeof user.first_name==='string'?user.first_name.replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,32):'';
    return { user: Number(user.id), ...(room?{room}:{}), ...(name?{name}:{} ) };
  }catch{return;}
}

type Reaction = { id:number; emoji:string; at:number };
type RoomMode = 'audio'|'video';
type RoomSection = 'local'|'youtube'|'adult'|'moviebox';
type MovieBoxMeta = {detailPath:string;subjectId:string;se:number;ep:number;streamToken:string;format:'MP4'|'DASH'};
type RoomTrack = {id:string;title:string;seconds:number;file?:string;bytes:number;empty?:boolean;url?:string;mode?:RoomMode;section?:RoomSection;thumbnail?:string;artist?:string;moviebox?:MovieBoxMeta};
type RoomInput = {title:string;seconds:number;source?:string;url?:string;mode?:RoomMode;section?:RoomSection;thumbnail?:string;artist?:string;moviebox?:MovieBoxMeta};
type ChatMessage = {id:number;name:string;host:boolean;text:string;at:number};
type Room = {token:string;kind:'group'|'private';chat:number;host:number;title:string;seconds:number;file:string|null;current:RoomTrack;
  queue:RoomTrack[];history:RoomTrack[];repeat:'off'|'one'|'all';expires:number;playing:boolean;position:number;changed:number;lastSeen:number;
  reactions:Reaction[];serial:number;fires:Map<number,Set<number>>;guests:Map<number,number>;names:Map<number,string>;
  reactionAt:Map<number,number>;controlAt:number;approved:Set<number>;requests:Map<number,string>;blocked:Set<number>;
  messages:ChatMessage[];chatSerial:number;chatEnabled:boolean;slow:number;messageAt:Map<number,number>;open:boolean};
export class ListeningRooms {
  private rooms = new Map<string,Room>();
  private timer:NodeJS.Timeout;
  constructor(private directory:string,private now=Date.now){
    mkdirSync(directory,{recursive:true,mode:0o700});
    for(const name of readdirSync(directory))if(/^room-[a-f0-9]{32}(?:-[a-f0-9]{16})?\.mp3$/.test(name))rmSync(join(directory,name),{force:true});
    this.timer=setInterval(()=>this.expire(),5000);this.timer.unref();
  }
  private expire(){for(const r of this.rooms.values()){
    if(r.expires<=this.now()){this.remove(r);continue;}
    for(const [id,last] of r.guests)if(this.now()-last>40_000){r.guests.delete(id);r.names.delete(id);}
    if(r.playing&&!r.guests.size&&this.now()-r.lastSeen>40_000){r.position=this.rawPosition(r);r.changed=this.now();r.playing=false;}
  }}
  private tracks(r:Room){return [r.current,...r.queue,...r.history];}
  private remove(r:Room){this.rooms.delete(r.token);for(const t of this.tracks(r))if(t.file)rmSync(t.file,{force:true});}
  private copy(token:string,title:string,seconds:number,source:string):RoomTrack{
    if(!Number.isFinite(seconds)||seconds<1||seconds>300.3)throw new LabError('Invalid room audio.');
    const bytes=statSync(source).size;
    const total=[...this.rooms.values()].reduce((n,r)=>n+this.tracks(r).reduce((a,t)=>a+t.bytes,0),0);
    if(bytes<1||bytes>8*1024*1024||total+bytes>256*1024*1024)throw new LabError('Room audio storage limit reached.');
    const id=randomBytes(8).toString('hex'),file=join(this.directory,'room-'+token+'-'+id+'.mp3');
    copyFileSync(source,file,constants.COPYFILE_EXCL);
    return {id,title:title.slice(0,120),seconds:Math.min(seconds,300),file,bytes,mode:'audio',section:'local'};
  }
  private silent(token:string):RoomTrack{
    const id='0000000000000000',file=join(this.directory,'room-'+token+'-'+id+'.mp3');
    const frame=Buffer.alloc(417);frame[0]=0xff;frame[1]=0xfb;frame[2]=0x90;
    const bytes=Buffer.concat(Array.from({length:38},()=>frame));
    writeFileSync(file,bytes,{mode:0o600,flag:'wx'});
    return {id,title:'Nothing playing yet',seconds:1,file,bytes:bytes.length,empty:true,mode:'audio',section:'local'};
  }
  private item(token:string,input:RoomInput):RoomTrack{
    if(input.source)return this.copy(token,input.title,input.seconds,input.source);
    const seconds=Number.isFinite(input.seconds)&&input.seconds>=1?Math.min(input.seconds,36000):600;
    if(input.moviebox&&input.section==='moviebox'){
      const mb=input.moviebox;
      return {id:randomBytes(8).toString('hex'),title:input.title.slice(0,120),seconds,url:'https://moviebox.ph/',
        mode:'video',section:'moviebox',moviebox:{...mb},
        ...(input.thumbnail?{thumbnail:input.thumbnail.slice(0,500)}:{}),bytes:0};
    }
    if(typeof input.url!=='string'||!input.url.startsWith('http'))throw new LabError('Invalid room source.');
    return {id:randomBytes(8).toString('hex'),title:input.title.slice(0,120),seconds,url:input.url,
      mode:input.mode==='video'?'video':'audio',section:input.section==='adult'?'adult':input.section==='youtube'?'youtube':'local',
      ...(input.thumbnail?{thumbnail:input.thumbnail.slice(0,500)}:{}),...(input.artist?{artist:input.artist.slice(0,120)}:{}),bytes:0};
  }
  private create(kind:'group'|'private',chat:number,host:number,title:string,seconds:number,source:string,open=false){
    this.expire();
    if(!Number.isSafeInteger(host)||host<=0)throw new LabError('Invalid host.');
    if(this.rooms.size>=8||[...this.rooms.values()].some(r=>kind==='group'?r.kind==='group'&&r.chat===chat:r.kind==='private'&&r.host===host))
      throw new LabError('A room already exists, or all eight rooms are full.');
    const token=randomBytes(16).toString('hex'),current=source?this.copy(token,title,seconds,source):this.silent(token);
    const r:Room={token,kind,chat,host,title:current.title,seconds:current.seconds,file:current.file??null,current,queue:[],history:[],repeat:'off',
      expires:this.now()+lifetime,playing:false,position:0,changed:this.now(),lastSeen:this.now(),reactions:[],serial:0,fires:new Map(),guests:new Map(),
      names:new Map(),reactionAt:new Map(),controlAt:-Infinity,approved:new Set([host]),requests:new Map(),blocked:new Set(),
      messages:[],chatSerial:0,chatEnabled:true,slow:2,messageAt:new Map(),open};
    this.rooms.set(token,r);return r;
  }
  open(chat:number,host:number,title:string,seconds:number,source:string){
    if(!Number.isSafeInteger(chat)||chat>=0)throw new LabError('Invalid group.');
    return this.create('group',chat,host,title,seconds,source);
  }
  openPrivate(host:number,title:string,seconds:number,source:string,open=false){return this.create('private',0,host,title,seconds,source,open);}
  openEmptyPrivate(host:number,title='Listening Room',open=false){
    if(!Number.isSafeInteger(host)||host<=0)throw new LabError('Invalid host.');
    return this.create('private',0,host,title.trim().slice(0,60)||'Listening Room',1,'',open);
  }
  discover(){this.expire();return [...this.rooms.values()].filter(r=>r.open||r.kind==='group').map(r=>({token:r.token,kind:r.kind,title:r.title,guests:r.guests.size,hostName:r.names.get(r.host)||'Listener '+String(r.host).slice(-4),playing:r.playing,expires:r.expires})).sort((a,b)=>b.guests-a.guests);}
  get(token:string){this.expire();return this.rooms.get(token);}
  find(chat:number){this.expire();return [...this.rooms.values()].find(r=>r.kind==='group'&&r.chat===chat);}
  ownPrivate(host:number){this.expire();return [...this.rooms.values()].find(r=>r.kind==='private'&&r.host===host);}
  occupied(){this.expire();return !!this.rooms.size;}
  closeRoom(chat:number,actor:number){const r=this.find(chat);return !!r&&this.closeToken(r,actor);}
  closeToken(r:Room,actor:number){if(r.host!==actor)return false;this.remove(r);return true;}
  rawPosition(r:Room){return Math.min(r.seconds,Math.max(0,r.position+(r.playing?(this.now()-r.changed)/1000:0)));}
  private switch(r:Room,t:RoomTrack,playing:boolean){
    r.current=t;r.file=t.file??null;r.title=t.title;r.seconds=t.seconds;r.position=0;r.changed=this.now();r.playing=playing;
    r.fires.clear();r.reactions=[];
  }
  private advance(r:Room,automatic=false){
    if(automatic&&r.repeat==='one'){r.position=0;r.changed=this.now();return true;}
    const next=r.queue.shift();
    if(!next){
      if(r.repeat==='all'&&r.history.length){
        r.queue.push(...r.history.filter(t=>!t.empty),...(!r.current.empty?[r.current]:[]));r.history=[];this.switch(r,r.queue.shift()!,r.playing);return true;
      }
      if(automatic&&r.repeat==='all'){r.position=0;r.changed=this.now();return true;}
      r.position=r.seconds;r.changed=this.now();r.playing=false;return false;
    }
    if(!r.current.empty)r.history.push(r.current);
    if(r.history.length>12){const old=r.history.shift()!;if(old.file)rmSync(old.file,{force:true});}
    this.switch(r,next,r.playing);return true;
  }
  position(r:Room){
    if(r.playing&&r.current.empty){r.playing=false;r.changed=this.now();}
    if(r.playing&&this.rawPosition(r)>=r.seconds)this.advance(r,true);
    return this.rawPosition(r);
  }
  enqueue(r:Room,actor:number,items:RoomInput[]){
    if(r.host!==actor||!items.length||items.length+r.queue.length>12)throw new LabError('Only the host may queue up to 12 tracks.');
    const made:RoomTrack[]=[];
    try{
      for(const item of items){const t=this.item(r.token,item);r.queue.push(t);made.push(t);}
    }catch(error){
      for(const t of made){const at=r.queue.indexOf(t);if(at>=0)r.queue.splice(at,1);if(t.file)rmSync(t.file,{force:true});}throw error;
    }
  }
  play(r:Room,actor:number,input:RoomInput){
    if(r.host!==actor)throw new LabError('Only the host may play in this room.');
    const t=this.item(r.token,input);
    if(!r.current.empty){r.history.push(r.current);if(r.history.length>12){const old=r.history.shift()!;if(old.file)rmSync(old.file,{force:true});}}
    this.switch(r,t,true);r.changed=this.now();r.controlAt=this.now();
  }
  private label(user:number,name?:string){return name||'Listener '+String(user).slice(-4);}
  request(r:Room,user:number,name?:string){
    if(r.kind!=='private')return false;
    if(r.approved.has(user))return true;
    if(r.blocked.has(user)||r.requests.size>=64&&!r.requests.has(user))return false;
    r.requests.set(user,this.label(user,name));return true;
  }
  approve(r:Room,actor:number,user:unknown,allow:unknown){
    if(r.kind!=='private'||r.host!==actor||!Number.isSafeInteger(user)||Number(user)<=0||user===actor||typeof allow!=='boolean')return false;
    const id=Number(user);
    if(allow){if(!r.requests.has(id)||r.approved.size>=64)return false;r.approved.add(id);r.blocked.delete(id);}
    else {if(!r.requests.has(id)&&!r.approved.has(id))return false;r.approved.delete(id);r.guests.delete(id);r.names.delete(id);if(r.blocked.size<256)r.blocked.add(id);}
    r.requests.delete(id);return true;
  }
  permitted(r:Room,user:number){return r.kind==='group'||r.open||r.approved.has(user);}
  join(r:Room,user:number,name?:string){
    if(!this.permitted(r,user))return false;
    for(const [id,time] of r.guests)if(this.now()-time>40_000){r.guests.delete(id);r.names.delete(id);}
    if(!r.guests.has(user)&&r.guests.size>=64)return false;
    r.guests.set(user,this.now());r.lastSeen=this.now();r.names.set(user,this.label(user,name));return true;
  }
  leave(r:Room,user:number){r.guests.delete(user);r.names.delete(user);}
  control(r:Room,user:number,action:unknown,pos:unknown){
    if(r.host!==user)return false;
    const now=this.now();if(now-r.controlAt<500)return false;
    const position=this.position(r);
    if(action==='play'){r.position=position>=r.seconds?0:position;r.playing=true;}
    else if(action==='pause'){r.position=position;r.playing=false;}
    else if(action==='seek'&&typeof pos==='number'&&Number.isFinite(pos)&&pos>=0&&pos<=r.seconds){r.position=pos;}
    else if(action==='next'){this.advance(r);}
    else if(action==='previous'){
      if(r.history.length&&r.queue.length<12){if(!r.current.empty)r.queue.unshift(r.current);this.switch(r,r.history.pop()!,r.playing);}else r.position=0;
    }else if(action==='repeat'&&(pos==='off'||pos==='one'||pos==='all'))r.repeat=pos;
    else if(action==='remove'&&Number.isInteger(pos)&&Number(pos)>=0&&Number(pos)<r.queue.length){const t=r.queue.splice(Number(pos),1)[0]!;if(t.file)rmSync(t.file,{force:true});}
    else if(action==='up'&&Number.isInteger(pos)&&Number(pos)>0&&Number(pos)<r.queue.length){
      const i=Number(pos);[r.queue[i-1],r.queue[i]]=[r.queue[i]!,r.queue[i-1]!];}
    else if(action==='clear'){for(const t of r.queue)if(t.file)rmSync(t.file,{force:true});r.queue=[];}
    else if(action==='chatEnabled'&&typeof pos==='boolean')r.chatEnabled=pos;
    else if(action==='open'&&typeof pos==='boolean'&&r.kind==='private')r.open=pos;
    else if(action==='slow'&&Number.isInteger(pos)&&Number(pos)>=2&&Number(pos)<=60)r.slow=Number(pos);
    else return false;
    if(!['next','previous'].includes(String(action))&&['repeat','remove','up','clear','chatEnabled','slow'].includes(String(action)))r.position=position;
    r.changed=now;r.controlAt=now;return true;
  }
  react(r:Room,user:number,emoji:unknown){
    if(typeof emoji!=='string'||!emojiSet.has(emoji)||!r.guests.has(user))return false;
    const now=this.now(),prior=r.reactionAt.get(user)??-Infinity,position=this.position(r);
    if(now-prior<2000||!r.playing||position>=r.seconds)return false;
    if(!r.reactionAt.has(user)&&r.reactionAt.size>=256)return false;
    r.reactionAt.set(user,now);r.reactions.push({id:++r.serial,emoji,at:now});
    if(r.reactions.length>100)r.reactions.shift();
    if(emoji==='🔥'){const bucket=Math.floor(position/5)*5,users=r.fires.get(bucket)??new Set<number>();users.add(user);r.fires.set(bucket,users);}
    return true;
  }
  message(r:Room,user:number,value:unknown){
    if(!r.chatEnabled||!r.guests.has(user)||typeof value!=='string'||value.length>500||!value.trim())return false;
    const now=this.now(),prior=r.messageAt.get(user)??-Infinity;
    if(now-prior<r.slow*1000||!r.messageAt.has(user)&&r.messageAt.size>=256)return false;
    r.messageAt.set(user,now);r.messages.push({id:++r.chatSerial,name:r.names.get(user)??this.label(user),
      host:user===r.host,text:value.trim().replace(/[\u0000-\u001f\u007f]/g,' '),at:now});
    if(r.messages.length>80)r.messages.shift();return true;
  }
  snapshot(r:Room,user:number){
    const position=this.position(r);let most:{at:number;count:number}|null=null;
    for(const [at,users] of r.fires)if(!most||users.size>most.count||users.size===most.count&&at<most.at)most={at,count:users.size};
    return {token:r.token,kind:r.kind,track:r.current.id,title:r.title,duration:r.seconds,position,playing:r.playing&&position<r.seconds,
      ...(r.current.empty?{empty:true}:{}),external:!!r.current.url,mode:r.current.mode??'audio',section:r.current.section??'local',
      ...(r.current.thumbnail?{thumbnail:r.current.thumbnail}:{}),...(r.current.artist?{artist:r.current.artist}:{}),
      ...(r.current.moviebox?{moviebox:r.current.moviebox}:{}),
      host:r.host===user,guests:r.guests.size,serverTime:this.now(),reactions:r.reactions.filter(x=>this.now()-x.at<10_000),most,
      queue:r.queue.map(t=>({id:t.id,title:t.title,duration:t.seconds,mode:t.mode??'audio',section:t.section??'local',...(t.thumbnail?{thumbnail:t.thumbnail}:{})})),repeat:r.repeat,chatEnabled:r.chatEnabled,slow:r.slow,
      messages:r.messages,open:r.open,members:[...r.guests.keys()].map(id=>({id,name:r.names.get(id),host:r.host===id})),
      requests:r.host===user?[...r.requests].map(([id,name])=>({id,name})):[],expires:r.expires};
  }
  close(){clearInterval(this.timer);for(const r of this.rooms.values())this.remove(r);}
}
type ServerOptions = { rooms: ListeningRooms; botToken:string; origin:string; member:(chat:number,user:number)=>Promise<boolean>;
  now?:()=>number; assets?:string; player?:PlayerApi; privatePlayer?:PlayerApi; privateSources?:PrivateSources; discovery?:PlayerDiscovery; apiPlayer?:ApiPlayer; aiAssistant?:AiAssistant; moviebox?:MovieBox; shareBase?:string; updating?:()=>Promise<boolean> };
const json = (res:ServerResponse,code:number,data:unknown) => {
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(data));
};
const textParam = (value:unknown) => typeof value==='string'?value:undefined;
async function body(req:IncomingMessage) {
  if(!String(req.headers['content-type']??'').startsWith('application/json'))throw new Error('JSON required');
  let bytes=0;const parts:Buffer[]=[];
  for await(const part of req){const buffer=Buffer.from(part);bytes+=buffer.length;if(bytes>2048)throw new Error('Payload too large');parts.push(buffer);}
  const data=JSON.parse(Buffer.concat(parts).toString());
  if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Invalid body');
  return data as Record<string,unknown>;
}
async function rawBody(req:IncomingMessage,limit:number) {
  let bytes=0;const parts:Buffer[]=[];
  for await(const part of req){const buffer=Buffer.from(part);bytes+=buffer.length;if(bytes>limit)throw new Error('Payload too large');parts.push(buffer);}
  return Buffer.concat(parts);
}
export function makeRoomServer(options:ServerOptions) {
  const {rooms,botToken,origin,member,player,privatePlayer}=options,now=options.now??Date.now;
  const privateSources=options.privateSources??new PrivateSources();
  const discovery=options.discovery??new PlayerDiscovery({now}),games=player?new PlayerGames(player.library.db,now):undefined;
  const apiPlayer=options.apiPlayer??new ApiPlayer({now,active:player?(u,s)=>player.active(u,s):undefined});
  const moviebox=options.moviebox??new MovieBox({now});
  const ai=options.aiAssistant??new AiAssistant();
  const assets=options.assets??resolve(import.meta.dirname,'../../../web/listening-room');
  const files=new Map([
    ['/',{type:'text/html; charset=utf-8',data:readFileSync(join(assets,'index.html'))}],
    ['/app.js',{type:'text/javascript; charset=utf-8',data:readFileSync(join(assets,'app.js'))}],
    ['/dash.min.js',{type:'text/javascript; charset=utf-8',data:readFileSync(join(assets,'dash.min.js'))}],
    ['/style.css',{type:'text/css; charset=utf-8',data:readFileSync(join(assets,'style.css'))}],
  ]);
  const rate=new Map<number,{start:number;count:number}>();
  const throttle=(user:number)=>{
    const t=now();
    if(rate.size>=4096&&!rate.has(user)){for(const [id,item] of rate)if(t-item.start>=60_000)rate.delete(id);}
    let bucket=rate.get(user);
    if(!bucket&&rate.size>=4096)return false;
    if(!bucket||t-bucket.start>=60_000){bucket={start:t,count:0};rate.set(user,bucket);}
    return ++bucket.count<=180;
  };
  const thumbRate=new Map<string,{start:number;count:number}>();
  const thumbThrottle=(key:string)=>{
    const t=now();
    if(thumbRate.size>=1024&&!thumbRate.has(key)){for(const [id,item] of thumbRate)if(t-item.start>=60_000)thumbRate.delete(id);}
    let bucket=thumbRate.get(key);
    if(!bucket&&thumbRate.size>=1024)return false;
    if(!bucket||t-bucket.start>=60_000){bucket={start:t,count:0};thumbRate.set(key,bucket);}
    return ++bucket.count<=60;
  };
  const memberships=new Map<string,{expires:number;check:Promise<boolean>}>();
  let concurrent=0,streaming=0;
  const request=async(req:IncomingMessage,res:ServerResponse)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; media-src 'self' blob:; img-src 'self' data: blob:; frame-src "+discovery.framePolicy()+"; base-uri 'none'; form-action 'none'");
    const url=new URL(req.url??'/',origin),path=url.pathname,staticFile=files.get(path),secureCookie=origin.startsWith('https:')?'; Secure':'';
    const readCookie=(name:string)=>String(req.headers.cookie??'').split(';').map(p=>p.trim()).filter(p=>p.startsWith(name+'=')).map(p=>p.slice(name.length+1))[0];
    if(req.method==='GET'&&staticFile){res.writeHead(200,{'Content-Type':staticFile.type});res.end(staticFile.data);return;}
    if(!path.startsWith('/api/')){json(res,404,{error:'Not found'});return;}
    if(req.headers.origin&&req.headers.origin!==origin){json(res,403,{error:'Invalid origin'});return;}
    if(moviebox.configured&&req.method==='GET'&&path==='/api/moviebox/cover'){
      const peer=String(req.socket.remoteAddress??'');
      const loopback=peer==='127.0.0.1'||peer==='::1'||peer==='::ffff:127.0.0.1';
      const forwarded=loopback?(String(req.headers['x-forwarded-for']??'').split(',')[0]??'').trim():'';
      const key=isIP(forwarded)?forwarded:peer||'anon';
      if(!thumbThrottle('mb:'+key)){res.setHeader('Retry-After','60');json(res,429,{error:'Slow down'});return;}
      await moviebox.cover(res,url.searchParams.get('u'));return;
    }
    if(path==='/api/player/media'&&player&&(req.method==='GET'||req.method==='HEAD')){await player.media(req,res,url);return;}
    if(apiPlayer&&path.startsWith('/api/stream/')&&(req.method==='GET'||req.method==='HEAD')){
      if(path.startsWith('/api/stream/t/')&&player){await apiPlayer.stream(req,res,path.slice('/api/stream/t/'.length),readCookie('vynox_api_media'),(u,s)=>player.active(u,s));return;}
      if(path.startsWith('/api/stream/thumb/')&&req.method==='GET'&&player){
        const cookieSession=player.sessionFromToken(readCookie('vynox_api_media'));
        const authed=cookieSession&&player.active(cookieSession.user,cookieSession.id)?cookieSession:undefined;
        const peer=String(req.socket.remoteAddress??'');
        const loopback=peer==='127.0.0.1'||peer==='::1'||peer==='::ffff:127.0.0.1';
        const forwarded=loopback?(String(req.headers['x-forwarded-for']??'').split(',')[0]??'').trim():'';
        const key=authed?String(authed.user):(isIP(forwarded)?forwarded:peer||'anon');
        if(!(authed?throttle(authed.user):thumbThrottle(key))){res.setHeader('Retry-After','60');json(res,429,{error:'Slow down'});return;}
        await apiPlayer.thumb(res,path.slice('/api/stream/thumb/'.length));return;
      }
      json(res,404,{error:'Not found'});return;
    }
    if(path==='/api/private-player/media'){
      if(!privateSources.available||!privatePlayer||!player){json(res,404,{error:'Not found'});return;}
      if(req.method!=='GET'&&req.method!=='HEAD'){json(res,405,{error:'Method not allowed.'});return;}
      await privatePlayer.media(req,res,url,user=>privateSources.consented(user,(uid,main)=>player.active(uid,main)));return;
    }
    const raw=req.headers.authorization;
    const auth=typeof raw==='string'&&raw.startsWith('TMA ')?validateInitData(raw.slice(4),botToken,now()):undefined;
    if(!auth){json(res,401,{error:'Access denied — open in Telegram.'});return;}
    const time=now();
    if(!throttle(auth.user)){res.setHeader('Retry-After','60');json(res,429,{error:'Slow down'});return;}
    if(moviebox.configured&&path.startsWith('/api/moviebox/')){
      const fail=(error:unknown)=>{
        const status=error instanceof MovieBoxVipRequired?403:error instanceof MovieBoxError?400:502;
        log('warn','moviebox-api',`${req.method} ${path.split('?')[0]} failed status=${status}`,undefined,error);
        json(res,status,{error:error instanceof Error?error.message:'MovieBox unavailable.'});
      };
      try{
        log('debug','moviebox-api',`${req.method} ${path.split('?')[0]} public=${path.startsWith('/api/moviebox/p/')}`);
        if(req.method==='GET'&&path==='/api/moviebox/home'){json(res,200,await moviebox.home(auth.user));return;}
        if(req.method==='GET'&&path==='/api/moviebox/tabs'){json(res,200,{tabs:await moviebox.tabs(auth.user)});return;}
        if(req.method==='GET'&&path==='/api/moviebox/trending'){json(res,200,await moviebox.trending(auth.user,url.searchParams.get('tabId'),url.searchParams.get('page')));return;}
        if(req.method==='GET'&&path==='/api/moviebox/detail'){json(res,200,await moviebox.detail(auth.user,url.searchParams.get('detailPath')));return;}
        if(req.method==='GET'&&path==='/api/moviebox/recs'){json(res,200,{items:await moviebox.recommendations(auth.user,url.searchParams.get('subjectId'),url.searchParams.get('page'))});return;}
        if(req.method==='POST'&&(path==='/api/moviebox/search'||path==='/api/moviebox/browse'||path==='/api/moviebox/play')){
          const payload=await body(req).catch(()=>undefined);
          if(!payload){log('warn','moviebox-api',`${path} invalid json`);json(res,400,{error:'Invalid JSON'});return;}
          if(path==='/api/moviebox/search'){json(res,200,await moviebox.search(auth.user,payload.keyword,payload.subjectType,payload.page));return;}
          if(path==='/api/moviebox/browse'){json(res,200,await moviebox.browse(auth.user,payload.channelId,payload.page,payload));return;}
          const played=await moviebox.play(auth.user,payload);
          log('info','moviebox-api',`play ok format=${played.format} duration=${played.duration ?? ''} dash=${played.dash}`);
          json(res,200,played);return;
        }
        if(req.method==='GET'&&path==='/api/moviebox/status'){
          const state=moviebox.status(auth.user,url.searchParams.get('t'));
          json(res,200,state??{state:'none'});return;
        }
        if(req.method==='POST'&&path==='/api/moviebox/log'){
          const payload=await body(req).catch(()=>undefined);
          const entries=Array.isArray(payload?.entries)?payload.entries.slice(-12):[];
          for(const item of entries){
            const row=item&&typeof item==='object'?item as Record<string,unknown>:{};
            const level=row.level==='warn'||row.level==='error'?row.level:'info';
            const scope=typeof row.scope==='string'?row.scope.replace(/[^a-zA-Z0-9_-]/g,'').slice(0,40):'client';
            const msg=typeof row.msg==='string'?row.msg.replace(/[?&](?:t|token|sig)=[^\s&]+/gi,'?redacted').replace(/https?:\/\/\S+/g,'[url]').slice(0,400):'';
            const error=typeof row.error==='string'?row.error.replace(/[?&](?:t|token|sig)=[^\s&]+/gi,'?redacted').replace(/https?:\/\/\S+/g,'[url]').slice(0,700):'';
            if(msg)log(level,'moviebox-client',`user=${auth.user} ${scope} ${msg}${error?' | '+error:''}`);
          }
          json(res,200,{ok:true});return;
        }
        if((req.method==='GET'||req.method==='HEAD')&&path==='/api/moviebox/stream'){await moviebox.stream(req,res,auth.user,url.searchParams.get('t'));return;}
        if((req.method==='GET'||req.method==='HEAD')&&path==='/api/moviebox/manifest'){await moviebox.manifest(req,res,auth.user,url.searchParams.get('t'));return;}
        if((req.method==='GET'||req.method==='HEAD')&&path==='/api/moviebox/segment'){await moviebox.segment(req,res,auth.user,url.searchParams.get('t'),url.searchParams.get('f'),url.searchParams.get('p')==='1');return;}
        if((req.method==='GET'||req.method==='HEAD')&&(path.startsWith('/api/moviebox/s/')||path.startsWith('/api/moviebox/p/'))){
          const publicSegment=path.startsWith('/api/moviebox/p/');
          const parts=path.slice((publicSegment?'/api/moviebox/p/':'/api/moviebox/s/').length).split('/');
          await moviebox.segment(req,res,auth.user,parts.shift(),parts.join('/'),publicSegment);return;
        }
        log('warn','moviebox-api',`${req.method} ${path.split('?')[0]} not found`);
        json(res,404,{error:'Not found'});return;
      }catch(error){fail(error);return;}
    }
    if(path.startsWith('/api/private-player/')){
      if(!privateSources.available||!privatePlayer||!player){json(res,404,{error:'Not found'});return;}
      const main=req.headers['x-vynox-session'];
      if(typeof main!=='string'||!player.active(auth.user,main)){json(res,409,{error:'Reopen in Telegram.'});return;}
      const enabled=privateSources.status(auth.user,main).optedIn;
      if(path==='/api/private-player/access'){
        if(req.method==='GET'){json(res,200,{enabled});return;}
        if(req.method!=='POST'){json(res,405,{error:'Method not allowed.'});return;}
        try{
          const data=await body(req).catch(()=>{throw new LabError('Invalid request.');});
          if(data.enabled===true){
            if(data.confirmed!==true)throw new LabError('Explicit confirmation is required.');
            if(!enabled)privatePlayer.revoke(auth.user);
            privateSources.optIn(auth.user,main,data.confirmed);
            json(res,200,{enabled:true});return;
          }
          if(data.enabled===false){privateSources.optOut(auth.user,main);privatePlayer.revoke(auth.user);
            res.setHeader('Set-Cookie','vynox_private_music=; Path=/api/private-player/media; Max-Age=0; HttpOnly; SameSite=Strict'+secureCookie);
            json(res,200,{enabled:false});return;}
          throw new LabError('Invalid preference.');
        }catch(e){json(res,e instanceof LabError?400:500,{error:e instanceof LabError?e.message:'Unable to change preference.'});return;}
      }
      if(!enabled){json(res,403,{error:'Enable private video access in Settings first.'});return;}
      if(!['/api/private-player/bootstrap','/api/private-player/library','/api/private-player/delete'].includes(path)){json(res,404,{error:'Not found'});return;}
      await privatePlayer.handle(req,res,url,auth.user);return;
    }
    if(path.startsWith('/api/ai/')&&player){
      const main=typeof req.headers['x-vynox-session']==='string'?req.headers['x-vynox-session']:'';
      if(!player.active(auth.user,main)){json(res,409,{error:'Reopen in Telegram.'});return;}
      try{
        if(path==='/api/ai/status'&&req.method==='GET'){json(res,200,ai.status);return;}
        if(req.method!=='POST'){json(res,405,{error:'Method not allowed.'});return;}
        if(path==='/api/ai/transcribe'){const raw=await rawBody(req,9*1024*1024);json(res,200,await ai.transcribe(auth.user,new Uint8Array(raw)));return;}
        if(path==='/api/ai/tts'){
          const data=JSON.parse((await rawBody(req,4096)).toString()) as Record<string,unknown>;
          const wav=await ai.speak(auth.user,data.text,data.language);
          res.writeHead(200,{'Content-Type':'audio/wav','Content-Length':String(wav.byteLength),'Cache-Control':'no-store'});res.end(wav);return;
        }
        if(path.startsWith('/api/ai/image/')){
          const action=path.slice('/api/ai/image/'.length);
          const raw=await rawBody(req,7168);
          let data:unknown={};if(raw.byteLength)data=JSON.parse(raw.toString());
          const result=await ai.image(auth.user,action,data);
          res.writeHead(result.status,{'Content-Type':result.type,'Cache-Control':'no-store'});res.end(result.body);return;
        }
        const data=JSON.parse((await rawBody(req,3*1024*1024)).toString()) as Record<string,unknown>;
        if(path==='/api/ai/chat'){json(res,200,await ai.chat(auth.user,data.message));return;}
        if(path==='/api/ai/analyze'){json(res,200,await ai.analyze(auth.user,data.image,data.question));return;}
        if(path==='/api/ai/file'){json(res,200,await ai.file(auth.user,data.prompt));return;}
        if(path==='/api/ai/intent'){json(res,200,ai.intent(auth.user,data.prompt));return;}
        json(res,404,{error:'Not found'});return;
      }catch(e){json(res,e instanceof LabError?400:500,{error:e instanceof LabError?e.message:'AI is unavailable right now.'});return;}
    }
    if(apiPlayer&&(path.startsWith('/api/player/api-')||path==='/api/player/adult/access')){
      const main=typeof req.headers['x-vynox-session']==='string'?req.headers['x-vynox-session']:'';
      if(!player||!player.active(auth.user,main)){json(res,409,{error:'Reopen in Telegram.'});return;}
      try{
        if(path==='/api/player/adult/access'){
          if(req.method==='GET'){json(res,200,apiPlayer.adultStatus(auth.user,main));return;}
          if(req.method!=='POST'){json(res,405,{error:'Method not allowed.'});return;}
          const data=await body(req).catch(()=>{throw new LabError('Invalid request.');});
          const status=apiPlayer.setAdultConsent(auth.user,main,data.enabled,data.confirmed);
          if(status.consent)res.setHeader('Set-Cookie',[
            'vynox_api_media='+main+'; Path=/api/stream; Max-Age=3600; HttpOnly; SameSite=Strict'+secureCookie,
            'vynox_api_media_room='+main+'; Path=/api/media; Max-Age=3600; HttpOnly; SameSite=Strict'+secureCookie,
          ]);
          json(res,200,status);return;
        }
        if(path==='/api/player/api-search'&&req.method==='GET'){json(res,200,await apiPlayer.search(auth.user,main,url.searchParams.get('section'),url.searchParams.get('q')));return;}
        if(path==='/api/player/api-link'&&req.method==='POST'){
          const data=await body(req).catch(()=>{throw new LabError('Invalid request.');});
          const saved=player.library.history(auth.user).find(h=>h.id==='ext:'+String(data?.id));
          const link=await apiPlayer.link(auth.user,main,data.id,data.mode,data.height,saved);
          const image=apiPlayer.imageFor(data.id);
          if(image)player.library.setImageUrl(auth.user,'ext:'+String(data.id),image);
          json(res,200,link);return;
        }
        if(path==='/api/player/api-permalink'&&req.method==='POST'){
          const data=await body(req).catch(()=>{throw new LabError('Invalid request.');});
          json(res,200,await apiPlayer.linkPermalink(auth.user,main,data?.permalink,data?.mode??'audio',player.library.history(auth.user)));return;
        }
        if(path==='/api/player/api-lyrics'&&req.method==='GET'){json(res,200,await apiPlayer.lyrics(auth.user,main,url.searchParams.get('title'),url.searchParams.get('artist'),Number(url.searchParams.get('duration'))));return;}
        json(res,405,{error:'Method not allowed.'});
      }catch(e){json(res,e instanceof LabError?400:500,{error:e instanceof LabError?e.message:'Media API unavailable.'});}return;
    }
    if(path==='/api/player/bootstrap'&&req.method==='GET'&&player){
      const session=player.bootstrap(auth.user,req.headers['x-vynox-session']);
      res.setHeader('Set-Cookie',[
        'vynox_api_media='+session.id+'; Path=/api/stream; Max-Age=3600; HttpOnly; SameSite=Strict'+secureCookie,
        'vynox_api_media_room='+session.id+'; Path=/api/media; Max-Age=3600; HttpOnly; SameSite=Strict'+secureCookie,
      ]);
    }
    if(player&&(path==='/api/player/search'||path==='/api/player/providers'||path==='/api/player/games'||path.startsWith('/api/player/games/'))){
      if(!player.active(auth.user,req.headers['x-vynox-session'])){json(res,409,{error:'Reopen in Telegram.'});return;}
      try{
        if(path==='/api/player/providers'&&req.method==='GET'){json(res,200,await discovery.status());return;}
        if(path==='/api/player/search'&&req.method==='GET'){json(res,200,await discovery.search(auth.user,url.searchParams.get('q'),player.library.list(auth.user)));return;}
        if(path==='/api/player/games'&&req.method==='GET'&&games){json(res,200,games.dashboard(auth.user));return;}
        if(req.method==='POST'&&games){
          const data=await body(req).catch(()=>{throw new LabError('Invalid request.');});
          if(path==='/api/player/games/profile'){json(res,200,games.profile(auth.user,data));return;}
          if(path==='/api/player/games/start'){json(res,200,games.start(auth.user,data.game));return;}
          if(path==='/api/player/games/finish'){json(res,200,games.finish(auth.user,data.id,data.answer));return;}
        }
        json(res,405,{error:'Method not allowed.'});
      }catch(e){json(res,e instanceof LabError?400:500,{error:e instanceof LabError?e.message:'Unable to complete that operation.'});}return;
    }
    if(path.startsWith('/api/player/')&&player){await player.handle(req,res,url,auth.user,origin.startsWith('https:'));return;}
    if(path==='/api/room/list'&&req.method==='GET'){
      const r=rooms.ownPrivate(auth.user);json(res,200,{own:r?{token:r.token,title:r.title,expires:r.expires,open:r.open}:null,
        public:rooms.discover(),launch:auth.room??null,shareBase:options.shareBase??null});return;
    }
    if(path==='/api/room/create'&&req.method==='POST'){
      if(!player||!player.active(auth.user,req.headers['x-vynox-session'])){json(res,409,{error:'Reopen in Telegram.'});return;}
      const data=await body(req).catch(()=>undefined);
      if(await options.updating?.()){json(res,503,{error:'Bot updating.'});return;}
      try{
        const r=data?.id
          ? (()=>{const item=player.library.get(auth.user,data.id),source=player.library.media(auth.user,data.id);
              if(!item||!source||data.rights!==true)throw new LabError('Choose your own track and confirm sharing rights.');
              return rooms.openPrivate(auth.user,item.title,item.seconds,source,data.open===true);})()
          : rooms.openEmptyPrivate(auth.user,typeof data?.title==='string'?data.title:'Listening Room',data?.open===true);
        json(res,201,rooms.snapshot(r,auth.user));
      }catch(e){json(res,400,{error:e instanceof LabError?e.message:'Could not create room.'});}return;
    }
    const token=url.searchParams.get('room')??auth.room??'';
    if(!tokenPattern.test(token)){json(res,404,{error:'Choose or create a Listening Room.'});return;}
    const room=rooms.get(token);
    if(!room){json(res,404,{error:'Room expired or closed'});return;}
    if(room.kind==='group'){
      const memberKey=room.token+':'+auth.user;
      let membership=memberships.get(memberKey);
      if(!membership||membership.expires<=time){
        for(const [id,item] of memberships)if(item.expires<=time)memberships.delete(id);
        if(memberships.size>=1024){json(res,429,{error:'Too many members'});return;}
        membership={expires:time+15_000,check:bounded(Promise.resolve().then(()=>member(room.chat,auth.user)),5000).catch(()=>false)};
        memberships.set(memberKey,membership);
      }
      if(!await membership.check||rooms.get(token)!==room){json(res,403,{error:'Verified group membership is required.'});return;}
    }else if(!rooms.permitted(room,auth.user)){
      if(path==='/api/room/request'&&req.method==='POST'&&rooms.request(room,auth.user,auth.name)){
        json(res,202,{pending:true,message:'Request sent to host.'});return;
      }
      json(res,403,{error:room.blocked.has(auth.user)?'Host denied access.':'Host approval required.',
        needsApproval:!room.blocked.has(auth.user),pending:room.requests.has(auth.user)});return;
    }
    if(!rooms.join(room,auth.user,auth.name)){json(res,429,{error:'Room is full'});return;}
    if(req.method==='GET'&&path==='/api/state'){json(res,200,rooms.snapshot(room,auth.user));return;}
    if((req.method==='GET'||req.method==='HEAD')&&path==='/api/media'){
      rooms.position(room);
      const version=url.searchParams.get('track');if(version&&version!==room.current.id){json(res,409,{error:'Track changed.'});return;}
      const current=room.current;
      if(current.section==='moviebox'&&moviebox.configured&&current.moviebox){
        log('debug','moviebox-api',`room media format=${current.moviebox.format} title=${current.title.slice(0,80)}`);
        if(current.moviebox.format==='DASH')await moviebox.manifest(req,res,auth.user,current.moviebox.streamToken,true);
        else await moviebox.stream(req,res,auth.user,current.moviebox.streamToken,true);
        return;
      }
      if(current.url&&apiPlayer&&player){
        const main=typeof req.headers['x-vynox-session']==='string'?req.headers['x-vynox-session']:player.sessionFromToken(readCookie('vynox_api_media_room'))??'';
        if(!player.active(auth.user,main)){json(res,409,{error:'Reopen in Telegram.'});return;}
        if(current.section==='adult'&&!apiPlayer.consented(auth.user,main)){json(res,403,{error:'Confirm 18+ access to watch this room video.',needsAdultConsent:true});return;}
        await apiPlayer.proxy(req,res,current.url,auth.user,main,current.section==='adult',current.mode??'audio');return;
      }
      if(!room.file){json(res,404,{error:'Nothing playing.'});return;}
      res.writeHead(200,{'Content-Type':current.mode==='video'?'video/mp4':'audio/mpeg','Content-Length':statSync(room.file).size});
      await pipeline(createReadStream(room.file),res).catch(()=>{});return;
    }
    if(req.method==='POST'&&['/api/control','/api/react','/api/room/chat','/api/room/approve','/api/room/play','/api/room/queue','/api/room/close','/api/room/leave'].includes(path)){
      const data=await body(req).catch(()=>undefined);
      if(!data){json(res,400,{error:'Invalid JSON'});return;}
      if(rooms.get(token)!==room){json(res,404,{error:'Room closed'});return;}
      let accepted=false;
      const main=typeof req.headers['x-vynox-session']==='string'?req.headers['x-vynox-session']:'';
      const sessionOk=!!player&&player.active(auth.user,main);
      const resolve=async(raw:unknown):Promise<RoomInput|undefined>=>{
        if(!raw||typeof raw!=='object')return;
        const row=raw as Record<string,unknown>;
        if(row.kind==='api'){
          if(!apiPlayer||!sessionOk)return;
          const saved=player!.library.history(auth.user).find(h=>h.id==='ext:'+String(row.id));
          const item=await apiPlayer.roomItem(auth.user,main,row.id,row.mode==='video'?'video':'audio',row.height,saved);
          return {title:item.title,seconds:item.seconds??600,url:item.url,mode:item.mode,section:item.section,thumbnail:item.thumbnail};
        }
        if(row.kind==='moviebox'){
          if(!moviebox.configured)return;
          const item=await moviebox.roomItem(auth.user,{detailPath:textParam(row.detailPath),subjectId:textParam(row.subjectId),se:Number(row.se),ep:Number(row.ep)});
          return item;
        }
        if(!sessionOk)return;
        const item=player!.library.get(auth.user,row.id);
        const mode=item?.kind==='video'?'video':'audio';
        const source=item?player!.library.media(auth.user,row.id,mode==='video'?'mp4':'mp3'):undefined;
        return item&&source?{title:item.title,seconds:item.seconds,source,artist:item.artist,mode,section:'local'}:undefined;
      };
      if(path==='/api/control')accepted=rooms.control(room,auth.user,data.action,data.position);
      if(path==='/api/react')accepted=rooms.react(room,auth.user,data.emoji);
      if(path==='/api/room/chat')accepted=rooms.message(room,auth.user,data.text);
      if(path==='/api/room/approve')accepted=rooms.approve(room,auth.user,data.user,data.allow);
      if(path==='/api/room/leave'){rooms.leave(room,auth.user);json(res,200,{left:true});return;}
      if(path==='/api/room/close'){
        if(rooms.closeToken(room,auth.user)){json(res,200,{closed:true});return;}
      }
      if(path==='/api/room/play'&&room.host===auth.user&&data.rights===true&&sessionOk){
        try{
          const input=await resolve(data);
          if(input){rooms.play(room,auth.user,input);accepted=true;}
        }catch(e){json(res,400,{error:e instanceof LabError||e instanceof MovieBoxError?e.message:'Could not play this item.'});return;}
      }
      if(path==='/api/room/queue'&&room.host===auth.user&&data.rights===true&&sessionOk){
        try{
          const list:unknown[]=Array.isArray(data.items)?data.items:(Array.isArray(data.ids)?data.ids.map(id=>({id})):[]);
          if(list.length<=12){
            const inputs:RoomInput[]=[];
            for(const row of list){const input=await resolve(row);if(!input)throw new LabError('Item unavailable in your library or search.');inputs.push(input);}
            if(inputs.length){rooms.enqueue(room,auth.user,inputs);accepted=true;}
          }
        }catch(e){log('warn','room-http',`queue failed path=${path}`,undefined,e);json(res,400,{error:e instanceof LabError||e instanceof MovieBoxError?e.message:'Could not queue tracks.'});return;}
      }
      if(!accepted){json(res,403,{error:'Action not allowed or rate limited.'});return;}
      json(res,200,rooms.snapshot(room,auth.user));return;
    }
    json(res,405,{error:'Method not allowed'});
  };
  const server=createServer((req,res)=>{
    const path=new URL(req.url??'/',origin).pathname;
    const stream=path==='/api/player/media'||path==='/api/private-player/media'||path==='/api/media'||path.startsWith('/api/stream/t/')||path.startsWith('/api/moviebox/stream')||path.startsWith('/api/moviebox/s/')||path.startsWith('/api/moviebox/p/')||path==='/api/moviebox/segment'||path==='/api/moviebox/manifest';
    if(stream?streaming>=128:concurrent>=48){json(res,503,{error:'Busy'});return;}
    if(stream)streaming++;else concurrent++;
    void request(req,res).catch(error=>{log('error','room-http',`${req.method} ${path} failed`,undefined,error);if(!res.headersSent)json(res,500,{error:'Room unavailable'});else res.destroy();}).finally(()=>{if(stream)streaming--;else concurrent--});
  });
  server.headersTimeout=10000;server.requestTimeout=125000;server.keepAliveTimeout=5000;
  server.maxHeadersCount=32;server.setTimeout(125000,socket=>socket.destroy());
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
  const library=new PlayerLibrary(join(stateDir,'web-library'),join(stateDir,'web-library.sqlite'));
  const player=new PlayerApi(library);
  const privateSources=new PrivateSources();
  let privatePlayer:PlayerApi|undefined;
  if(privateSources.available)try{
    const privateRoot=join(stateDir,'web-private');
    mkdirSync(privateRoot,{recursive:true,mode:0o700});
    if(!lstatSync(privateRoot).isDirectory())throw new LabError('Invalid private storage directory.');
    chmodSync(privateRoot,0o700);
    privatePlayer=new PlayerApi(new PlayerLibrary(join(privateRoot,'library'),join(privateRoot,'library.sqlite')),Date.now,'restricted-video');
  }catch(error){logFailure('lab','Optional private video storage unavailable',error);}
  const shareBase='https://t.me/'+botHandles[0]+(cfg.app?'/'+cfg.app:'');
  const apiPlayer=new ApiPlayer({now:Date.now});
  const moviebox=new MovieBox();
  const server=makeRoomServer({rooms,botToken,origin:cfg.origin,player,privatePlayer,privateSources,apiPlayer,moviebox,shareBase,updating,member:async(chat,user)=>{
    const m=await tg.getChatMember({chatId:chat,userId:user}).catch(()=>null);return isVerifiedGroupMember(m);
  }});
  server.on('close',()=>moviebox.close());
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
  return {occupied:()=>rooms.occupied(),close:async()=>{available=false;server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));rooms.close();player.close();privatePlayer?.close();apiPlayer.close();}};
}
