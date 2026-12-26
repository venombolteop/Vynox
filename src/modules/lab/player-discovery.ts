import { LabError } from './jobs.js';
import type { Track } from './player-library.js';

// This service retrieves discovery metadata only. It never resolves streams,
// downloads media, or accepts caller-controlled origins.
const API='https://www.googleapis.com/youtube/v3/search';
const VIDEO_METADATA='https://www.googleapis.com/youtube/v3/videos';
// Known non-music category IDs; uncertain, legacy and unknown categories are
// link-only. Creative Commons and embeddability must also be explicit.
const nonMusicCategories=new Set(['1','2','15','17','19','20','22','23','24','25','26','27','28','29']);
const videoId=/^[A-Za-z0-9_-]{11}$/;
const cacheTtl=30*60_000, failureTtl=60_000, minute=60_000, day=24*60*minute;
const maxDaily=80, maxPerMinute=5, maxConcurrent=4, maxCache=256, maxResponse=128*1024;
type Source='venom-media-api'|'youtube-data-api'|'official-link';
type Result={id:string;title:string;channel:string;url:string;platform:'youtube';source:Exclude<Source,'official-link'>;seconds?:number;embedAllowed?:true};
type Status='ok'|'disabled'|'unavailable'|'rate-limited';
type Remote={status:Status;results:Result[];source:Source};
type Cached={value:Remote;expires:number};
type Quota={start:number;count:number};
type MediaReadiness='ready'|'degraded'|'unavailable'|'disabled';
const healthTtl=30_000;
const fold=(value:string)=>value.normalize('NFD').replace(/(\p{Script=Latin})\p{M}+/gu,'$1').normalize('NFC').toLocaleLowerCase('en').replace(/[^\p{L}\p{M}\p{N}]+/gu,' ').trim();
function normalizedQuery(value:unknown){
 if(typeof value!=='string'||value.length>120)throw new LabError('Enter a search of 1–120 characters.');
 const query=value.normalize('NFC').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/gu,' ').trim();
 if(!query)throw new LabError('Enter a search of 1–120 characters.');
 return query;
}
/** Case/accent tolerant matching with exact titles ranked first. Caller supplies only that user's tracks. */
export function searchOwnTracks(tracks:readonly Track[],query:string):Track[]{
 const wanted=fold(query),terms=wanted.split(' ').filter(Boolean);
 if(!terms.length)return [];
 const score=(t:Track)=>{
  const title=fold(t.title),artist=fold(t.artist),combined=title+' '+artist;
  if(title===wanted)return 100;
  if(title.startsWith(wanted))return 80;
  if(title.includes(wanted))return 65;
  if(artist===wanted)return 60;
  if(artist.includes(wanted))return 50;
  return terms.every(x=>combined.includes(x))?35+terms.filter(x=>title.includes(x)).length:0;
 };
 return tracks.map(t=>({track:t,score:score(t)})).filter(t=>t.score>0)
  .sort((a,b)=>b.score-a.score||b.track.added-a.track.added||a.track.id.localeCompare(b.track.id)).slice(0,50).map(t=>t.track);
}
function displayText(value:unknown,max:number){
 if(typeof value!=='string')return '';
 return value.slice(0,2000).replace(/&(?:amp|quot|apos|lt|gt|#\d{1,7}|#x[0-9a-fA-F]{1,6});/g,entity=>{
  if(entity.startsWith('&#')){
   const n=entity.startsWith('&#x')?parseInt(entity.slice(3,-1),16):Number(entity.slice(2,-1));
   return n>0&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'';
  }
  return ({'&amp;':'&','&quot;':'"','&apos;':"'",'&lt;':'<','&gt;':'>'})[entity]??'';
 }).replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max);
}
async function readBoundedJson(res:Response):Promise<unknown>{
 const length=Number(res.headers.get('content-length')??0);
 if(!Number.isFinite(length)||length<0||length>maxResponse||!res.body){await res.body?.cancel().catch(()=>{});throw new Error('Invalid response');}
 const reader=res.body.getReader();let size=0;const chunks:Buffer[]=[];
 try{
  while(true){const next=await reader.read();if(next.done)break;size+=next.value.byteLength;if(size>maxResponse)throw new Error('Response too large');chunks.push(Buffer.from(next.value));}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
 }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function metadata(raw:unknown,source:Exclude<Source,'official-link'>):Result[]{
 const field=source==='venom-media-api'?'results':'items';
 if(!raw||typeof raw!=='object')throw new Error('Invalid metadata');
 const items=(raw as Record<string,unknown>)[field];
 if(!Array.isArray(items))throw new Error('Invalid metadata');
 const results:Result[]=[],seen=new Set<string>();
 for(const item of items.slice(0,30)){
  const media=source==='venom-media-api',id=media?item?.id:item?.id?.videoId;
  if(typeof id!=='string'||!videoId.test(id)||seen.has(id)||item?.available===false||item?.is_live===true)continue;
  const title=displayText(media?item?.title:item?.snippet?.title,160);
  if(!title)continue;
  seen.add(id);
  const channel=displayText(media?(item?.channel??item?.uploader):item?.snippet?.channelTitle,100);
  const seconds=media&&typeof item?.duration==='number'&&Number.isFinite(item.duration)&&item.duration>0&&item.duration<=86400?Math.floor(item.duration):undefined;
  // Ignore returned links, stream URLs and thumbnails; generate only the canonical allowlisted link.
  results.push({id,title,channel,url:'https://www.youtube.com/watch?v='+id,platform:'youtube',source,...(seconds?{seconds}:{})});
  if(results.length>=12)break;
 }
 return results;
}
function mediaOrigin(value:string):URL|undefined{
 try{
  const url=new URL(value);
  if(url.username||url.password||url.pathname!=='/'||url.search||url.hash||
   !(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','[::1]'].includes(url.hostname)))return;
  return url;
 }catch{return;}
}
const fallback=(status:Status):Remote=>({status,results:[],source:'official-link'});
export class PlayerDiscovery {
 private readonly key:string;
 private readonly embedIds:Set<string>;
 private readonly mediaBase?:URL;
 private readonly mediaKey:string;
 private readonly mediaConfigured:boolean;
 private readonly fetcher:typeof fetch;
 private readonly now:()=>number;
 private cache=new Map<string,Cached>();
 private inflight=new Map<string,Promise<Remote>>();
 private users=new Map<number,Quota>();
 private calls:number[]=[];
 private verificationCalls:number[]=[];
 private eligibility=new Map<string,{allowed:boolean;expires:number}>();
 private verificationPausedUntil=0;
 private mediaCalls:number[]=[];
 private mediaPausedUntil=0;
 private pausedUntil=0;
 private healthCache?:{value:MediaReadiness;expires:number};
 private healthPending?:Promise<MediaReadiness>;
 constructor(options:{apiKey?:string;mediaBase?:string;mediaKey?:string;embedIds?:string;fetcher?:typeof fetch;now?:()=>number}={}){
  this.embedIds=new Set((options.embedIds??process.env.VM_LISTEN_EMBED_IDS??'').split(/[\s,]+/).filter(id=>videoId.test(id)).slice(0,200));
  this.key=(options.apiKey??process.env.VM_LISTEN_YOUTUBE_API_KEY??'').trim();
  const configured=(options.mediaBase??process.env.VM_MEDIA_URL??'').trim();
  this.mediaConfigured=!!configured;this.mediaBase=mediaOrigin(configured);
  this.mediaKey=(options.mediaKey??process.env.VM_MEDIA_KEY??'').trim();
  this.fetcher=options.fetcher??fetch;this.now=options.now??Date.now;
 }
 framePolicy(){if(this.key)return 'https://www.youtube-nocookie.com/embed/';return this.embedIds.size?[...this.embedIds].map(id=>'https://www.youtube-nocookie.com/embed/'+id).join(' '):"'none'";}
 private async probeHealth():Promise<MediaReadiness>{
  if(!this.mediaBase)return this.mediaConfigured?'unavailable':'disabled';
  try{
   // The existing /health route is unauthenticated and reports dependency
   // state. Read only its summary, never expose dependency names or details.
   const response=await this.fetcher(new URL('/health',this.mediaBase),{
    method:'GET',redirect:'error',cache:'no-store',credentials:'omit',
    signal:AbortSignal.timeout(3000),headers:{accept:'application/json'}
   });
   if(!response.ok){await response.body?.cancel().catch(()=>{});return 'unavailable';}
   const raw=await readBoundedJson(response);
   if(!raw||typeof raw!=='object')return 'unavailable';
   const summary=raw as Record<string,unknown>;
   if(summary.ok===true&&summary.status==='operational')return 'ready';
   if(summary.ok===false&&summary.status==='degraded')return 'degraded';
   return 'unavailable';
  }catch{return 'unavailable';}
 }
 private async mediaHealth():Promise<MediaReadiness>{
  if(!this.mediaBase)return this.mediaConfigured?'unavailable':'disabled';
  if(this.healthCache&&this.healthCache.expires>this.now())return this.healthCache.value;
  if(this.healthPending)return this.healthPending;
  const request=this.probeHealth().then(value=>{
   this.healthCache={value,expires:this.now()+healthTtl};return value;
  }).finally(()=>{this.healthPending=undefined;});
  this.healthPending=request;return request;
 }
 async status(){
  const readiness=await this.mediaHealth();
  return {
   media:{configured:this.mediaConfigured,readiness,capabilities:['youtube-metadata-search']},
   // A configured API key is not a successful live query; do not spend
   // external search quota on a synthetic probe or report it as ready.
   youtube:{configured:!!this.key,readiness:this.key?'configured':'disabled',capabilities:['youtube-metadata-search']},
   local:{readiness:'ready',capabilities:['private-library-search','private-audio-video-playback']},
  };
 }
 private quota(user:number){
  const now=this.now();
  if(this.inflight.size>=maxConcurrent)return false;
  for(const [id,entry] of this.users)if(now-entry.start>=minute)this.users.delete(id);
  let q=this.users.get(user);
  if(!q){if(this.users.size>=256)return false;q={start:now,count:0};this.users.set(user,q);}
  if(q.count>=maxPerMinute)return false;
  q.count++;return true;
 }
 private async mediaLookup(query:string):Promise<Remote>{
  if(!this.mediaBase)return fallback(this.mediaConfigured?'unavailable':'disabled');
  if(query.length<2)return {status:'ok',results:[],source:'venom-media-api'};
  const now=this.now();
  this.mediaCalls=this.mediaCalls.filter(t=>t>now-minute);
  if(this.mediaCalls.length>=60||this.mediaPausedUntil>now)return fallback('rate-limited');
  this.mediaCalls.push(now);
  try{
   // /v1/search is the existing Venom Media API metadata route; it never
   // calls /download, /stream, /warm or /resolve.
   const response=await this.fetcher(new URL('/v1/search',this.mediaBase),{
    method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(7500),
    headers:{'content-type':'application/json',accept:'application/json',...(this.mediaKey?{'x-api-key':this.mediaKey}:{})},
    body:JSON.stringify({q:query,limit:12})
   });
   if(!response.ok){
    if(response.status===401||response.status===403||response.status===429)this.mediaPausedUntil=this.now()+minute;
    await response.body?.cancel().catch(()=>{});
    return fallback(response.status===429?'rate-limited':'unavailable');
   }
   return {status:'ok',results:metadata(await readBoundedJson(response),'venom-media-api'),source:'venom-media-api'};
  }catch{return fallback('unavailable');}
 }
 private async officialLookup(query:string):Promise<Remote>{
  if(!this.key)return fallback('disabled');
  const now=this.now();
  // A rolling daily allowance avoids exhausting the default 100 searches/day.
  this.calls=this.calls.filter(t=>t>now-day);
  if(this.calls.length>=maxDaily||this.pausedUntil>now)return fallback('rate-limited');
  this.calls.push(now);
  try{
   const url=new URL(API);
   url.search=new URLSearchParams({key:this.key,part:'snippet',type:'video',q:query,maxResults:'12',safeSearch:'moderate',fields:'items(id(videoId),snippet(title,channelTitle))'}).toString();
   const response=await this.fetcher(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5_000),headers:{accept:'application/json'}});
   if(!response.ok){
    // Quota/authorization problems should not repeatedly burn requests.
    if(response.status===403||response.status===429)this.pausedUntil=this.now()+5*minute;
    await response.body?.cancel().catch(()=>{});
    return fallback(response.status===429?'rate-limited':'unavailable');
   }
   return {status:'ok',results:metadata(await readBoundedJson(response),'youtube-data-api'),source:'youtube-data-api'};
  }catch{return fallback('unavailable');}
 }
 private async eligibilityFor(results:Result[]):Promise<Remote['results']>{
  if(!this.key||!results.length)return results;
  const now=this.now();
  for(const [id,row] of this.eligibility)if(row.expires<=now)this.eligibility.delete(id);
  const ids=results.map(r=>r.id).filter(id=>!this.embedIds.has(id)&&!this.eligibility.has(id));
  this.verificationCalls=this.verificationCalls.filter(t=>t>now-day);
  if(ids.length&&this.verificationCalls.length<160&&this.verificationPausedUntil<=now){
   this.verificationCalls.push(now);
   const allowed=new Set<string>(),requested=new Set(ids);let validResponse=false;
   try{
    const url=new URL(VIDEO_METADATA);
    url.search=new URLSearchParams({key:this.key,part:'status,snippet',id:ids.join(','),fields:'items(id,status(embeddable,license),snippet(categoryId))'}).toString();
    const response=await this.fetcher(url,{method:'GET',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(4000),headers:{accept:'application/json'}});
    if(!response.ok){
     if(response.status===403||response.status===429)this.verificationPausedUntil=this.now()+5*minute;
     await response.body?.cancel().catch(()=>{});
    }else{
     const raw=await readBoundedJson(response);
     if(raw&&typeof raw==='object'&&'items' in raw&&Array.isArray(raw.items)){
      validResponse=true;const seen=new Set<string>(),duplicates=new Set<string>();
      for(const item of raw.items.slice(0,50)){
       const id=item?.id;
       if(typeof id!=='string'||!requested.has(id))continue;
       if(seen.has(id)){duplicates.add(id);continue;}seen.add(id);
       if(item.status?.embeddable===true&&item.status?.license==='creativeCommon'&&
          typeof item.snippet?.categoryId==='string'&&nonMusicCategories.has(item.snippet.categoryId))allowed.add(id);
      }
      for(const id of duplicates)allowed.delete(id);
     }
    }
   }catch{/* Missing, rejected, or malformed official metadata is link-only. */}
   for(const id of ids){
    if(this.eligibility.size>=2048){const oldest=this.eligibility.keys().next().value;if(oldest!==undefined)this.eligibility.delete(oldest);}
    this.eligibility.set(id,{allowed:allowed.has(id),expires:this.now()+(validResponse?cacheTtl:failureTtl)});
   }
  }
  return results;
 }
 private async lookup(query:string):Promise<Remote>{
  const primary=await this.mediaLookup(query);if(primary.results.length)return {...primary,results:await this.eligibilityFor(primary.results)};
  const secondary=await this.officialLookup(query);
  if(secondary.status==='ok')return {...secondary,results:await this.eligibilityFor(secondary.results)};
  if(primary.status==='ok')return primary;
  return secondary.status==='disabled'?primary:secondary;
 }
 private async youtube(user:number,query:string):Promise<Remote>{
  if(!this.key&&!this.mediaConfigured)return fallback('disabled');
  const key=query.toLocaleLowerCase('en'),now=this.now();
  for(const [s,entry] of this.cache)if(entry.expires<=now)this.cache.delete(s);
  const cached=this.cache.get(key);if(cached)return cached.value;
  const pending=this.inflight.get(key);if(pending)return pending;
  if(!this.quota(user))return fallback('rate-limited');
  const request=this.lookup(query).then(value=>{
   if(this.cache.size>=maxCache){const first=this.cache.keys().next().value;if(first!==undefined)this.cache.delete(first);}
   this.cache.set(key,{value,expires:this.now()+(value.status==='ok'&&value.results.length?cacheTtl:failureTtl)});
   return value;
  }).finally(()=>this.inflight.delete(key));
  this.inflight.set(key,request);return request;
 }
 private canEmbed(id:string){
  const proof=this.eligibility.get(id);
  return this.embedIds.has(id)||!!(proof?.allowed&&proof.expires>this.now());
 }
 async search(user:number,value:unknown,tracks:readonly Track[]){
  if(!Number.isSafeInteger(user)||user<1)throw new LabError('Invalid user.');
  const query=normalizedQuery(value),local=searchOwnTracks(tracks,query);
  const youtube=await this.youtube(user,query);
  const searchUrl='https://www.youtube.com/results?'+new URLSearchParams({search_query:query});
  // These are outbound search links, not server-side searches or local playback.
  const spotifyTerm=encodeURIComponent(query);
  const links=[
   {label:'Search YouTube',platform:'youtube',url:searchUrl,queryIncluded:true},
   {label:'Search Spotify',platform:'spotify',url:spotifyTerm==='.'||spotifyTerm==='..'?'https://open.spotify.com/search':'https://open.spotify.com/search/'+spotifyTerm,queryIncluded:spotifyTerm!=='.'&&spotifyTerm!=='..'},
   {label:'Open Apple Music search',platform:'apple-music',url:'https://music.apple.com/in/search',queryIncluded:false},
   {label:'Open SoundCloud',platform:'soundcloud',url:'https://soundcloud.com/',queryIncluded:false},
  ];
  return {query,local,youtube:{...youtube,results:youtube.results.map(result=>({...result,...(this.canEmbed(result.id)?{embedAllowed:true}:{})})),searchUrl},links};
 }
}
