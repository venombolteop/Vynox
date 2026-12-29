import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, statSync, copyFileSync, rmSync, constants } from 'node:fs';
import { join } from 'node:path';
import { LabError } from './jobs.js';

const trackId = /^[a-f0-9]{24}$/;
export const validTrackId = (id: unknown): id is string => typeof id === 'string' && trackId.test(id);
const USER_LIMIT = 256 * 1024 * 1024, GLOBAL_LIMIT = 2 * 1024 * 1024 * 1024;
export type Track = { id:string; title:string; artist:string; seconds:number; bytes:number; art:boolean; added:number; favorite:boolean; kind:'audio'|'video'; audio:boolean };
export type PlayerState = { queue:string[]; current:string|null; position:number; volume:number; repeat:'off'|'all'|'one';
  shuffle:boolean; speed:number; autoplay:boolean; theme:'dark'|'light'; mode:'audio'|'video' };
export const initialPlayer = ():PlayerState => ({queue:[], current:null, position:0, volume:.85,
  repeat:'off', shuffle:false, speed:1, autoplay:false, theme:'dark', mode:'audio'});
const text = (value:unknown,max:number) => typeof value==='string' ? value.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max) : '';
type TrackRow = {id:string;title:string;artist:string;seconds:number;bytes:number;art:number;added:number;favorite:number;kind:'audio'|'video';audio:number};
const track = (row:TrackRow):Track => ({...row,art:!!row.art,favorite:!!row.favorite,audio:!!row.audio});
export class PlayerLibrary {
  readonly db:DatabaseSync;
  constructor(private directory:string, file:string,private now=Date.now){
    mkdirSync(directory,{recursive:true,mode:0o700});
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY,user INTEGER NOT NULL,title TEXT NOT NULL,artist TEXT NOT NULL,
        seconds REAL NOT NULL,bytes INTEGER NOT NULL,art INTEGER NOT NULL,added INTEGER NOT NULL,sha TEXT NOT NULL,
        UNIQUE(user,sha)) STRICT;
      CREATE INDEX IF NOT EXISTS library_user ON tracks(user,added);
      CREATE TABLE IF NOT EXISTS favorite(user INTEGER NOT NULL, track TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        PRIMARY KEY(user,track)) STRICT;
      CREATE TABLE IF NOT EXISTS playlists(id TEXT PRIMARY KEY,user INTEGER NOT NULL,name TEXT NOT NULL,added INTEGER NOT NULL) STRICT;
      CREATE TABLE IF NOT EXISTS items(list TEXT NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
        track TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,ord INTEGER NOT NULL,PRIMARY KEY(list,track)) STRICT;
      CREATE TABLE IF NOT EXISTS recent(user INTEGER NOT NULL,track TEXT NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
        played INTEGER NOT NULL,PRIMARY KEY(user,track)) STRICT;
      CREATE TABLE IF NOT EXISTS play_history(user INTEGER NOT NULL,id TEXT NOT NULL,title TEXT NOT NULL,artist TEXT NOT NULL,
        kind TEXT NOT NULL,thumb TEXT NOT NULL,seconds INTEGER NOT NULL,section TEXT NOT NULL,result_id TEXT NOT NULL,
        url TEXT NOT NULL,modes TEXT NOT NULL,played INTEGER NOT NULL,PRIMARY KEY(user,id)) STRICT;
      CREATE TABLE IF NOT EXISTS player(user INTEGER PRIMARY KEY,data TEXT NOT NULL) STRICT;`);
    // Migrate pre-video libraries without removing saved media or player preferences.
    const columns=new Set(this.db.prepare('PRAGMA table_info(tracks)').all().map(r=>String(r.name)));
    if(!columns.has('kind'))this.db.exec("ALTER TABLE tracks ADD COLUMN kind TEXT NOT NULL DEFAULT 'audio' CHECK(kind IN ('audio','video'))");
    if(!columns.has('audio'))this.db.exec('ALTER TABLE tracks ADD COLUMN audio INTEGER NOT NULL DEFAULT 1 CHECK(audio IN (0,1))');
    const historyColumns=new Set(this.db.prepare('PRAGMA table_info(play_history)').all().map(r=>String(r.name)));
    if(!historyColumns.has('image_url'))this.db.exec("ALTER TABLE play_history ADD COLUMN image_url TEXT NOT NULL DEFAULT ''");
    if(!historyColumns.has('permalink'))this.db.exec("ALTER TABLE play_history ADD COLUMN permalink TEXT NOT NULL DEFAULT ''");
    for(const fileName of readdirSync(directory)){
      const match=/^([a-f0-9]{24})\.(?:mp3|mp4|jpg)$/.exec(fileName);
      if(match&&!this.db.prepare('SELECT 1 FROM tracks WHERE id=?').get(match[1]!))rmSync(join(directory,fileName),{force:true});
    }
  }
  private path(id:string,kind:'mp3'|'mp4'|'jpg'){if(!validTrackId(id))throw new LabError('Invalid track.');return join(this.directory,id+'.'+kind);}
  get(user:number,id:unknown):Track|undefined{
    if(!validTrackId(id))return;
    const row=this.db.prepare(`SELECT t.id,t.title,t.artist,t.seconds,t.bytes,t.art,t.added,t.kind,t.audio,
      EXISTS(SELECT 1 FROM favorite f WHERE f.track=t.id AND f.user=t.user) favorite FROM tracks t WHERE user=? AND id=?`).get(user,id) as TrackRow|undefined;
    return row&&track(row);
  }
  findSha(user:number,sha:string){
    const row=this.db.prepare('SELECT id FROM tracks WHERE user=? AND sha=?').get(user,sha);
    return row?this.get(user,row.id):undefined;
  }
  media(user:number,id:unknown,kind:'mp3'|'mp4'|'jpg'='mp3'){
    const item=this.get(user,id);
    if(!item||(kind==='jpg'&&!item.art)||(kind==='mp3'&&!item.audio)||(kind==='mp4'&&item.kind!=='video'))return;
    return this.path(item.id,kind);
  }
  assertCapacity(user:number,bytes=0){
    const a=this.db.prepare('SELECT count(*) n,coalesce(sum(bytes),0) total FROM tracks WHERE user=?').get(user)!;
    const total=this.db.prepare('SELECT coalesce(sum(bytes),0) total FROM tracks').get()!;
    if(Number(a.n)>=100||Number(a.total)+bytes>USER_LIMIT||Number(total.total)+bytes>GLOBAL_LIMIT)
      throw new LabError('Library storage limit reached. Remove a track before adding another.');
  }
  add(user:number,details:{title:string;artist:string;seconds:number;sha:string},source:string|undefined,cover?:string,video?:string){
    const prior=this.findSha(user,details.sha);if(prior)return prior;
    const id=randomBytes(12).toString('hex'),size=source?statSync(source).size:0,coverSize=cover?statSync(cover).size:0,videoSize=video?statSync(video).size:0;
    if(!Number.isSafeInteger(user)||user<1||!Number.isFinite(details.seconds)||details.seconds<1||details.seconds>300.3||
      (!source&&!video)||(source&&(size<1||size>8*1024*1024))||(video&&(videoSize<1||videoSize>40*1024*1024))||coverSize>256*1024||!/^([a-f0-9]{64})$/.test(details.sha))throw new LabError('Invalid media.');
    const bytes=size+coverSize+videoSize;this.assertCapacity(user,bytes);
    try{
      if(source)copyFileSync(source,this.path(id,'mp3'),constants.COPYFILE_EXCL);
      if(video)copyFileSync(video,this.path(id,'mp4'),constants.COPYFILE_EXCL);
      if(cover)copyFileSync(cover,this.path(id,'jpg'),constants.COPYFILE_EXCL);
      this.db.prepare('INSERT INTO tracks(id,user,title,artist,seconds,bytes,art,added,sha,kind,audio) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
        .run(id,user,text(details.title,120)||(video?'Untitled video':'Untitled audio'),text(details.artist,80),Math.min(details.seconds,300),bytes,cover?1:0,this.now(),details.sha,video?'video':'audio',source?1:0);
    }catch(error){rmSync(this.path(id,'mp3'),{force:true});rmSync(this.path(id,'mp4'),{force:true});rmSync(this.path(id,'jpg'),{force:true});throw error;}
    return this.get(user,id)!;
  }
  list(user:number):Track[]{
    return (this.db.prepare(`SELECT t.id,t.title,t.artist,t.seconds,t.bytes,t.art,t.added,t.kind,t.audio,
      EXISTS(SELECT 1 FROM favorite f WHERE f.track=t.id AND f.user=t.user) favorite FROM tracks t WHERE user=? ORDER BY added DESC,id`).all(user) as TrackRow[]).map(track);
  }
  delete(user:number,id:unknown){
    const item=this.get(user,id);if(!item)return false;
    this.db.prepare('DELETE FROM tracks WHERE user=? AND id=?').run(user,item.id);
    rmSync(this.path(item.id,'mp3'),{force:true});rmSync(this.path(item.id,'mp4'),{force:true});rmSync(this.path(item.id,'jpg'),{force:true});
    this.save(user,this.state(user));return true;
  }
  favorite(user:number,id:unknown,on:unknown){
    const item=this.get(user,id);if(!item||typeof on!=='boolean')return false;
    if(on)this.db.prepare('INSERT OR IGNORE INTO favorite VALUES(?,?)').run(user,item.id);
    else this.db.prepare('DELETE FROM favorite WHERE user=? AND track=?').run(user,item.id);
    return true;
  }
  recent(user:number){
    return this.db.prepare('SELECT track FROM recent WHERE user=? ORDER BY played DESC,track LIMIT 50').all(user).map(r=>String(r.track));
  }
  heard(user:number,id:unknown){if(!this.get(user,id))return false;
    this.db.prepare('INSERT INTO recent VALUES(?,?,?) ON CONFLICT(user,track) DO UPDATE SET played=excluded.played').run(user,id as string,this.now());
    this.db.prepare('DELETE FROM recent WHERE user=? AND track NOT IN (SELECT track FROM recent WHERE user=? ORDER BY played DESC,track LIMIT 50)').run(user,user);return true;
  }
  remember(user:number,value:unknown){
    const raw=value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:undefined;
    const id=raw?raw.id:value;
    if(this.get(user,id))return this.heard(user,id);
    if(!raw||typeof id!=='string'||!/^ext:[a-f0-9]{24}$/.test(id))return false;
    const resultId=id.slice(4),title=text(raw.title,160);if(!title)return false;
    const kind=raw.kind==='video'?'video':'audio';
    const thumb=typeof raw.thumb==='string'&&raw.thumb.startsWith('/api/stream/thumb/'+resultId)?raw.thumb.slice(0,120):'';
    const seconds=typeof raw.seconds==='number'&&Number.isFinite(raw.seconds)?Math.min(86400,Math.max(0,Math.floor(raw.seconds))):0;
    const section=raw.section==='adult'?'adult':raw.section==='youtube'?'youtube':'';
    const url=typeof raw.url==='string'&&raw.url.startsWith('https://')&&raw.url.length<=1024?raw.url:'';
    const modes=Array.isArray(raw.modes)?raw.modes.filter(m=>m==='audio'||m==='video').join(','):'';
    const imageUrl=typeof raw.imageUrl==='string'&&raw.imageUrl.startsWith('https://')&&raw.imageUrl.length<=1024?raw.imageUrl:'';
    const permalink=typeof raw.permalink==='string'&&/^\/stream\/[A-Za-z0-9_-]{6,32}$/.test(raw.permalink)?raw.permalink:'';
    this.db.prepare(`INSERT INTO play_history(user,id,title,artist,kind,thumb,seconds,section,result_id,url,modes,image_url,permalink,played) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(user,id) DO UPDATE SET title=excluded.title,artist=excluded.artist,kind=excluded.kind,thumb=excluded.thumb,
      seconds=excluded.seconds,section=excluded.section,result_id=excluded.result_id,url=excluded.url,modes=excluded.modes,image_url=excluded.image_url,permalink=excluded.permalink,played=excluded.played`)
      .run(user,id,title,text(raw.artist,100),kind,thumb,seconds,section,resultId,url,modes,imageUrl,permalink,this.now());
    this.db.prepare('DELETE FROM play_history WHERE user=? AND id NOT IN (SELECT id FROM play_history WHERE user=? ORDER BY played DESC,id LIMIT 50)').run(user,user);
    return true;
  }
  setImageUrl(user:number,id:unknown,imageUrl:unknown){
    if(typeof id!=='string'||!/^ext:[a-f0-9]{24}$/.test(id)||typeof imageUrl!=='string'||!imageUrl.startsWith('https://')||imageUrl.length>1024)return;
    this.db.prepare('UPDATE play_history SET image_url=? WHERE user=? AND id=?').run(imageUrl,user,id);
  }
  history(user:number){
    const local=this.db.prepare('SELECT track,played FROM recent WHERE user=?').all(user).map(r=>({id:String(r.track),played:Number(r.played),local:true}));
    const external=this.db.prepare('SELECT * FROM play_history WHERE user=?').all(user).map(r=>({
      id:String(r.id),title:String(r.title),artist:String(r.artist),kind:r.kind==='video'?'video':'audio',audio:true,
      thumb:String(r.thumb),seconds:Number(r.seconds),section:String(r.section),resultId:String(r.result_id),
      url:String(r.url),modes:String(r.modes).split(',').filter(Boolean),imageUrl:String(r.image_url??''),permalink:String(r.permalink??''),played:Number(r.played),local:false,
    }));
    return [...local,...external].sort((a,b)=>b.played-a.played||String(a.id).localeCompare(String(b.id))).slice(0,50)
      .map(item=>{const {played:_played,local:_local,...entry}=item;return entry});
  }
  clearRecent(user:number,id?:unknown){
    if(id===undefined){this.db.prepare('DELETE FROM recent WHERE user=?').run(user);this.db.prepare('DELETE FROM play_history WHERE user=?').run(user);}
    else{const key=typeof id==='string'?id:'';
      if(validTrackId(key))this.db.prepare('DELETE FROM recent WHERE user=? AND track=?').run(user,key);
      if(/^ext:[a-f0-9]{24}$/.test(key))this.db.prepare('DELETE FROM play_history WHERE user=? AND id=?').run(user,key);}
  }
  playlists(user:number){
    return this.db.prepare('SELECT id,name FROM playlists WHERE user=? ORDER BY added DESC,id').all(user).map(row=>({
      id:String(row.id),name:String(row.name),tracks:this.db.prepare('SELECT track FROM items WHERE list=? ORDER BY ord,track').all(String(row.id)).map(x=>String(x.track)),
    }));
  }
  private ownList(user:number,id:unknown){return validTrackId(id)&&!!this.db.prepare('SELECT 1 FROM playlists WHERE user=? AND id=?').get(user,id);}
  playlist(user:number,data:Record<string,unknown>){
    const {action,id}=data,name=text(data.name,50);
    if(action==='create'){
      const count=Number(this.db.prepare('SELECT count(*) n FROM playlists WHERE user=?').get(user)?.n);
      if(count>=20||!name)throw new LabError('Choose a name; maximum 20 playlists.');
      this.db.prepare('INSERT INTO playlists VALUES(?,?,?,?)').run(randomBytes(12).toString('hex'),user,name,this.now());return;
    }
    if(!this.ownList(user,id))throw new LabError('Playlist not found.');
    const list=id as string;
    if(action==='rename'&&name){this.db.prepare('UPDATE playlists SET name=? WHERE user=? AND id=?').run(name,user,list);return;}
    if(action==='delete'){this.db.prepare('DELETE FROM playlists WHERE user=? AND id=?').run(user,list);return;}
    const item=this.get(user,data.track);
    if(!item)throw new LabError('Track not found in your library.');
    if(action==='add'){
      const order=Number(this.db.prepare('SELECT coalesce(max(ord)+1,0) n FROM items WHERE list=?').get(list)?.n);
      if(Number(this.db.prepare('SELECT count(*) n FROM items WHERE list=?').get(list)?.n)>=100)throw new LabError('Playlist is full.');
      this.db.prepare('INSERT OR IGNORE INTO items VALUES(?,?,?)').run(list,item.id,order);return;
    }
    if(action==='remove'){this.db.prepare('DELETE FROM items WHERE list=? AND track=?').run(list,item.id);return;}
    throw new LabError('Invalid playlist action.');
  }
  private clean(user:number,raw:Record<string,unknown>):PlayerState{
    const base=initialPlayer(),ids=new Set(this.list(user).map(t=>t.id));
    const queue=Array.isArray(raw.queue)?[...new Set(raw.queue.filter((id):id is string=>typeof id==='string'&&ids.has(id)))].slice(0,100):[];
    const current=typeof raw.current==='string'&&ids.has(raw.current)?raw.current:null;
    if(current&&!queue.includes(current))queue.unshift(current);
    const item=current?this.get(user,current):undefined,seconds=item?.seconds??0;
    const mode=item?.kind==='video'&&(item.audio===false||raw.mode!=='audio')?'video':'audio';
    const clamp=(value:unknown,min:number,max:number,fallback:number)=>typeof value==='number'&&Number.isFinite(value)?Math.min(max,Math.max(min,value)):fallback;
    return {queue,current,position:clamp(raw.position,0,seconds,0),volume:clamp(raw.volume,0,1,base.volume),
      repeat:raw.repeat==='all'||raw.repeat==='one'?raw.repeat:'off',shuffle:raw.shuffle===true,
      speed:clamp(raw.speed,.75,1.5,1),autoplay:raw.autoplay===true,theme:raw.theme==='light'?'light':'dark',mode};
  }
  state(user:number):PlayerState{
    const row=this.db.prepare('SELECT data FROM player WHERE user=?').get(user);
    try{return row?this.clean(user,JSON.parse(String(row.data))):initialPlayer();}catch{return initialPlayer();}
  }
  save(user:number,data:Record<string,unknown>|PlayerState){const cleaned=this.clean(user,data);this.db.prepare('INSERT INTO player VALUES(?,?) ON CONFLICT(user) DO UPDATE SET data=excluded.data').run(user,JSON.stringify(cleaned));return cleaned;}
  dashboard(user:number){return {tracks:this.list(user),playlists:this.playlists(user),recent:this.recent(user),history:this.history(user),player:this.state(user),
    maxTracks:100,maxBytes:USER_LIMIT};}
  close(){this.db.close();}
}
