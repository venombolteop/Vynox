import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHmac } from 'node:crypto';
import { parseDocument } from 'htmlparser2';
import { validateInitData } from '../dist/modules/lab/listening-room.js';

const html=readFileSync(new URL('../web/listening-room/index.html',import.meta.url),'utf8');
const script=readFileSync(new URL('../web/listening-room/app.js',import.meta.url),'utf8');
const token='42:synthetic-ui-test-only';
const signed=()=>{
  const params=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id:77,first_name:'Fixture'})});
  const data=[...params].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
  params.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(token).digest()).update(data).digest('hex'));
  return params.toString();
};

// Minimal deterministic DOM/media double. It never loads images, audio, video,
// iframe documents or scripts. The app's own script and HTML are read verbatim.
class Element {
  constructor(tag,doc,content=''){
    this.tagName=tag.toUpperCase();this.doc=doc;this.parentNode=null;this.childNodes=[];this.attributes={};
    this.dataset={};this.className='';this.style={};this._text=content;this.hidden=false;this.disabled=false;
    this.events=new Map();this.paused=true;this.readyState=0;this.duration=60;this.currentTime=0;this.volume=1;this.playbackRate=1;this.controls=false;this.value='';
    const classes=()=>new Set(this.className.split(/\s+/).filter(Boolean));
    this.classList={
      add:(...values)=>{const c=classes();values.forEach(x=>c.add(x));this.className=[...c].join(' ')},
      remove:(...values)=>{const c=classes();values.forEach(x=>c.delete(x));this.className=[...c].join(' ')},
      contains:v=>classes().has(v),
      toggle:(v,force)=>{const yes=force===undefined?!classes().has(v):force;yes?this.classList.add(v):this.classList.remove(v);return yes},
    };
  }
  get id(){return this.attributes.id||''} set id(v){this.attributes.id=String(v)}
  get src(){return this.attributes.src||''} set src(v){this.attributes.src=String(v);this.doc.sources.push({tag:this.tagName,src:String(v)})}
  get children(){return this.childNodes.filter(n=>n.tagName!=='#TEXT')}
  get firstChild(){return this.childNodes[0]??null}
  get textContent(){return this._text+this.childNodes.map(n=>n.textContent).join('')}
  set textContent(v){this.replaceChildren();this._text=String(v??'')}
  set innerHTML(v){this.replaceChildren();for(const n of parseDocument(v).children)this.append(this.doc.convert(n))}
  get isConnected(){let p=this;while(p){if(p===this.doc.root)return true;p=p.parentNode}return false}
  append(...nodes){for(let n of nodes){if(n==null)continue;if(typeof n==='string')n=this.doc.createTextNode(n);n.remove();n.parentNode=this;this.childNodes.push(n);if(n.tagName==='SCRIPT'&&n.onload)n.onload()}}
  replaceChildren(...nodes){for(const n of this.childNodes)n.parentNode=null;this.childNodes=[];this._text='';this.append(...nodes)}
  remove(){if(this.parentNode){this.parentNode.childNodes=this.parentNode.childNodes.filter(n=>n!==this);this.parentNode=null}}
  setAttribute(name,value){
    this.attributes[name]=String(value);
    if(name==='class')this.className=String(value);
    if(name==='hidden')this.hidden=true;
    if(name==='disabled')this.disabled=true;
    if(name==='value')this.value=String(value);
    if(name==='type')this.type=String(value);
    if(name.startsWith('data-'))this.dataset[name.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(value);
  }
  getAttribute(name){return this.attributes[name]??null}
  removeAttribute(name){delete this.attributes[name];if(name==='hidden')this.hidden=false;}
  matches(selector){
    if(selector.startsWith('#'))return this.id===selector.slice(1);
    let attr=/^([a-z]+)?\[([a-z-]+)(?:="([^"]*)")?\]$/i.exec(selector);
    if(attr)return(!attr[1]||this.tagName===attr[1].toUpperCase())&&this.getAttribute(attr[2])!==null&&(attr[3]===undefined||this.getAttribute(attr[2])===attr[3]);
    const cls=/^([a-z]+)?\.([a-z-]+)$/i.exec(selector);
    if(cls)return(!cls[1]||this.tagName===cls[1].toUpperCase())&&this.classList.contains(cls[2]);
    return this.tagName===selector.toUpperCase();
  }
  querySelectorAll(selector){let result=[];for(const child of this.children){if(child.matches(selector))result.push(child);result.push(...child.querySelectorAll(selector))}return result}
  querySelector(selector){return this.querySelectorAll(selector)[0]??null}
  addEventListener(name,fn,options){const arr=this.events.get(name)||[];arr.push({fn,once:!!options?.once});this.events.set(name,arr)}
  removeEventListener(name,fn){this.events.set(name,(this.events.get(name)||[]).filter(item=>item.fn!==fn))}
  scrollIntoView(){}
  dispatch(name,extra={}){const event={target:this,...extra};this['on'+name]?.(event);for(const item of [...(this.events.get(name)||[])]){if(item.once)this.events.set(name,(this.events.get(name)||[]).filter(x=>x!==item));item.fn(event)}}
  click(){if(!this.disabled)this.dispatch('click')}
  load(){this.currentTime=0;this.readyState=this.src?1:0;if(this.src)this.dispatch('loadedmetadata')}
  play(){this.paused=false;this.dispatch('play');return Promise.resolve()}
  pause(){if(!this.paused){this.paused=true;this.dispatch('pause')}}
}
class MockDocument {
  constructor(){this.sources=[];this.root=new Element('#document',this);for(const child of parseDocument(html).children)this.root.append(this.convert(child));this.documentElement=this.root.querySelector('html');this.head=this.root.querySelector('head')||this.createElement('head');if(!this.head.parentNode)this.root.append(this.head)}
  convert(n){if(n.type==='text')return this.createTextNode(n.data);const el=this.createElement(n.name||'comment');for(const [k,v] of Object.entries(n.attribs||{}))el.setAttribute(k,v);for(const c of n.children||[])el.append(this.convert(c));return el}
  createElement(tag){return new Element(tag,this)}
  createTextNode(s){return new Element('#text',this,String(s))}
  getElementById(id){return this.root.querySelector('#'+id)}
  querySelectorAll(s){return this.root.querySelectorAll(s)}
  addEventListener(...args){this.root.addEventListener(...args)}
  removeEventListener(...args){this.root.removeEventListener(...args)}
}
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const syntheticTracks=[
  {id:'fixture-audio',title:'Fixture Noise',artist:'Local',kind:'audio',audio:true,art:false,seconds:60,bytes:30},
  {id:'fixture-video',title:'Fixture Geometry',artist:'Local',kind:'video',audio:true,art:false,seconds:60,bytes:40},
  {id:'fixture-silent',title:'Fixture Silent',artist:'Local',kind:'video',audio:false,art:false,seconds:60,bytes:20},
];
const externalResults=[
  {id:'TESTabc1234',title:'Approved fixture',channel:'Fixture',url:'https://www.youtube.com/watch?v=TESTabc1234',embedAllowed:true},
  {id:'TESTdef5678',title:'Unapproved fixture',channel:'Fixture',url:'https://www.youtube.com/watch?v=TESTdef5678',embedAllowed:false}
];
const privateFixture={id:'fixture-private-shapes',title:'Fixture private shapes',kind:'video',audio:false,seconds:60,bytes:40};
const apiResults=[
  {id:'api-aaa111',title:'API Track One',channel:'Fixture Channel',site:'YouTube',url:'https://www.youtube.com/watch?v=TESTabc1234',videoId:'TESTabc1234',seconds:120,section:'youtube',modes:['audio','video']},
  {id:'api-bbb222',title:'API Track Two',channel:'Fixture Channel',site:'YouTube',url:'https://www.youtube.com/watch?v=TESTdef5678',videoId:'TESTdef5678',seconds:90,section:'youtube',modes:['audio','video']},
];
const adultResults=[
  {id:'ad-ccc333',title:'Adult Fixture',channel:'Fixture Tube',site:'Fixture Tube',url:'https://www.xvideos.com/video123',seconds:180,section:'adult',modes:['video']},
];
function createApp(initData='',options={}){
  let privateEnabled=!!options.privateEnabled,privateSession=null,privateSerial=0;
  let adultEnabled=options.adultEnabled!==false,adultConsent=!!options.adultConsent;
  const doc=new MockDocument(),requests=[],opened=[],timers=new Map(),intervals=new Map(),blobs=[],revoked=[];let tick=0,nextTimer=1,ready=false;
  class MockURL extends URL {
    static createObjectURL(blob){const value='blob:fixture.invalid/'+(blobs.length+1);blobs.push({blob,value});return value}
    static revokeObjectURL(url){revoked.push(url)}
  }
  let state={current:null,queue:[],position:0,volume:.85,repeat:'off',shuffle:false,speed:1,autoplay:false,theme:'dark',mode:'audio'};
  let recentLocal=[...(options.recent||[])],playedHistory=[...(options.history||[])];
  const snapshot=()=>({session:'fixture-session',tracks:syntheticTracks,playlists:[],recent:recentLocal,history:playedHistory,player:state});
  const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>structuredClone(data)});
  const fetch=async(path,opts)=>{
    // Prevent unforeseen API requests from touching any real network.
    assert.ok(path.startsWith('/api/'),path);
    const parsed=new URL(path,'https://fixture.invalid'),body=opts.body?JSON.parse(opts.body):undefined;
    requests.push({path,method:opts.method,headers:opts.headers,body});
    if(['/api/player/media','/api/private-player/media'].includes(parsed.pathname)){
      assert.equal(opts.credentials,'same-origin');assert.equal(opts.method,'GET');
      assert.equal(opts.headers,undefined);
      if(parsed.pathname==='/api/private-player/media')assert.ok(privateEnabled&&privateSession);
      const kind=parsed.searchParams.get('kind'),mime=kind==='video'?'video/mp4':'audio/mpeg';
      const bytes=new Uint8Array([1,2,3,4,5,6]);let read=false;
      return {ok:true,headers:{get:name=>name==='content-type'?mime:name==='content-length'?String(bytes.length):null},
        body:{getReader:()=>({read:async()=>read?{done:true}:(read=true,{done:false,value:bytes}),cancel:async()=>{},releaseLock(){}})}};
    }
    const verified=validateInitData(String(opts.headers.authorization||'').slice(4),token);
    if(!verified)return response({error:'No session'},401);
    if(parsed.pathname==='/api/player/bootstrap')return response(snapshot());
    assert.equal(opts.headers['x-vynox-session'],'fixture-session');
    if(parsed.pathname==='/api/moviebox/home')return response({banners:[{id:'123456789',detailPath:'fixture-movie-abc',title:'Fixture Movie',type:1}],rows:[]});
    if(parsed.pathname==='/api/moviebox/detail')return response({card:{id:'123456789',detailPath:'fixture-movie-abc',title:'Fixture Movie',type:1},description:'Fixture description',seasons:[{se:0,maxEp:0}],resolutions:[1080],stars:[],recs:[]});
    if(parsed.pathname==='/api/moviebox/play')return response(options.movieboxPlay||{card:{id:'123456789',detailPath:'fixture-movie-abc',title:'Fixture Movie'},duration:900,dash:true,stream:'/api/moviebox/manifest?t='+'a'.repeat(32)});
    if(parsed.pathname==='/api/room/list')return response({own:null,shareBase:null,public:options.roomList||[],launch:options.roomLaunch||null});
    if(parsed.pathname==='/api/room/create')return response(options.createdRoom||{token:'c'.repeat(32),title:'New room',duration:42,position:0,playing:false,host:true,guests:1,kind:'private',open:!!body?.open,track:'t',repeat:'off',chatEnabled:true,slow:2,messages:[],members:[],requests:[],reactions:[],most:null,queue:[]},201);
    if(parsed.pathname==='/api/state'){
     if(options.roomStateCalls){
      const calls=options.roomStateCalls.shift();
      if(!calls)return response({error:'Room not found'},404);
      return response(calls);
     }
     return response(options.roomState||{error:'Room not found'},404);
    }
    if(parsed.pathname==='/api/player/search')return response({local:[],youtube:{source:'youtube-data-api',status:'ok',results:externalResults},links:[]});
    if(parsed.pathname==='/api/player/adult/access'){
      if(opts.method==='GET')return response({enabled:adultEnabled,consent:adultConsent});
      if(body.enabled===true&&body.confirmed!==true)return response({error:'Confirm first'},400);
      adultConsent=body.enabled===true;return response({enabled:adultEnabled,consent:adultConsent});
    }
    if(parsed.pathname==='/api/player/api-search'){
      const section=parsed.searchParams.get('section');
      if(section==='adult')return response(adultConsent?{query:parsed.searchParams.get('q'),section,status:'ok',results:adultResults}:{query:'',section,status:'confirm_required',results:[]});
      return response({query:parsed.searchParams.get('q'),section:'youtube',status:'ok',results:apiResults});
    }
    if(parsed.pathname==='/api/player/api-link'){
      const item=[...apiResults,...adultResults].find(x=>x.id===body.id);
      if(!item)return response({error:'Search again'},404);
      if(item.section==='adult'&&body.mode!=='video')return response({error:'Adult videos are video-only with audio.'},400);
       const slug=item.id.slice(0,12);
       return response({id:item.id,title:item.title,mode:body.mode,stream:'/api/stream/t/'+(body.mode==='video'?'b'.repeat(32):'a'.repeat(32)),seconds:item.seconds,quality:body.mode==='video'?'360p':undefined,section:item.section,permalink:'/stream/'+slug,share:'/?api='+slug});
    }
    if(parsed.pathname==='/api/player/api-permalink'){
      const item=(options.permalinkResult)||adultResults[0];
      return response({id:item.id,title:item.title,mode:body?.mode||'video',stream:'/api/stream/t/'+'b'.repeat(32),seconds:item.seconds,thumbnail:item.thumbnail,section:item.section,permalink:body?.permalink,share:'/?api=shared123'});
    }
    if(parsed.pathname==='/api/player/api-lyrics')return response(options.lyrics??{lines:[{time:0,text:'Line one'},{time:10,text:'Line two'}]});
    if(parsed.pathname.startsWith('/api/player/games')){
      const board={alias:null,enabled:false,scores:['pattern','math','trivia','rhythm','scramble'].map(game=>({game,best:0,played:0})),
        leaderboard:{pattern:[],math:[],trivia:[],rhythm:[],scramble:[]}};
      if(parsed.pathname==='/api/player/games')return response(board);
      if(parsed.pathname==='/api/player/games/start'){
        if(body.game==='trivia')return response({id:'trivia-round',game:'trivia',prompt:'How many semitones are in an octave?',options:['8','12','10','16'],revealUntil:0,expires:Date.now()+30000});
        if(body.game==='rhythm')return response({id:'rhythm-round',game:'rhythm',prompt:'Tap the beat',intervalMs:550,taps:4,revealUntil:0,expires:Date.now()+30000});
        if(body.game==='scramble')return response({id:'scramble-round',game:'scramble',prompt:'Unscramble',scrambled:'ELODYM',hint:'6 letters',revealUntil:0,expires:Date.now()+30000});
      }
      if(parsed.pathname==='/api/player/games/finish')return response({correct:true,score:120,...board});
    }
    if(parsed.pathname==='/api/player/heard'){
     if(body?.track?.id){
      const entry=body.track;playedHistory=[entry,...playedHistory.filter(x=>x.id!==entry.id)].slice(0,50);
     }else if(body?.id){recentLocal=[body.id,...recentLocal.filter(x=>x!==body.id)].slice(0,50);
      playedHistory=[{id:body.id,played:Date.now()},...playedHistory.filter(x=>x.id!==body.id)].slice(0,50);}
     return response(snapshot());
    }
    if(parsed.pathname==='/api/player/history'){playedHistory=playedHistory.filter(x=>x.id!==body?.id);recentLocal=recentLocal.filter(x=>x!==body?.id);return response(snapshot());}
    if(parsed.pathname==='/api/player/library')return response(snapshot());
    if(parsed.pathname==='/api/player/state'){state=body;return response({player:state})}
    if(parsed.pathname.startsWith('/api/private-player/')){
      if(options.privateFeature===false)return response({error:'Not found'},404);
      if(parsed.pathname==='/api/private-player/access'){
        if(opts.method==='GET')return response({enabled:privateEnabled});
        if(body.enabled===true&&body.confirmed!==true)return response({error:'Confirm first'},400);
        privateEnabled=body.enabled===true;if(!privateEnabled)privateSession=null;
        return response({enabled:privateEnabled});
      }
      if(!privateEnabled)return response({error:'Consent required'},403);
      if(parsed.pathname==='/api/private-player/bootstrap'){
        privateSession='private-fixture-session-'+(++privateSerial);
        return response({session:privateSession,tracks:[privateFixture]});
      }
      assert.equal(opts.headers['x-vynox-private-session'],privateSession);
      if(parsed.pathname==='/api/private-player/library')return response({tracks:[privateFixture]});
    }
    if(parsed.pathname==='/api/ai/status')return response({chat:true,vision:true,asr:true,tts:true,image:true,model:'glm-5.3-flash',imageModel:'Z-Image-Turbo (local)',imageModels:[{id:'z-image-turbo',label:'Z-Image Turbo',description:'Fast local model'},{id:'dreamshaper-8',label:'DreamShaper 8',description:'Painterly art'}],imageRatios:[{id:'1:1',label:'1:1 Square'},{id:'16:9',label:'16:9 Wide'},{id:'4:1',label:'4:1 Banner'}]});
    if(parsed.pathname==='/api/ai/chat')return response({reply:'Namaste from fixture'});
    if(parsed.pathname==='/api/ai/image/current')return response({status:'idle'});
    if(parsed.pathname==='/api/ai/image/start')return response({status:'running',percent:18,stage:'base',detail:'Refining image 2/9',prompt:body.prompt});
    if(parsed.pathname==='/api/ai/image/status')return response({status:'running',percent:64,stage:'base',detail:'Refining image 6/9',prompt:'a neon cat'});
    if(parsed.pathname==='/api/ai/image/cancel')return response({status:'cancelled'});
    throw new Error('Unexpected mock request: '+path);
  };
  const delay=(map,fn,ms)=>{const id=nextTimer++;map.set(id,{fn,at:tick+Number(ms||0)});return id};
  async function advance(ms){
    const end=tick+ms;
    while(true){
      const due=[...timers.entries()].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
      if(!due)break;timers.delete(due[0]);tick=due[1].at;due[1].fn();await turn();
    }
    tick=end;await turn();
  }
  const win={Telegram:initData?{WebApp:{initData,ready(){ready=true},expand(){},openLink(url){opened.push(url)}}}:undefined,scrollTo(){},addEventListener(){},open(url){opened.push(url)},dashjs:options.dashjs};
    runInNewContext(script,{window:win,document:doc,location:{origin:'https://fixture.invalid'},navigator:{clipboard:options.clipboard},URL:MockURL,URLSearchParams,Blob,AbortController,performance:{now:()=>tick},fetch,
    setTimeout:(fn,ms)=>delay(timers,fn,ms),clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>delay(intervals,fn,ms),clearInterval:id=>intervals.delete(id)},
    {filename:'web/listening-room/app.js'});
  const id=id=>doc.getElementById(id);
  const byLabel=label=>doc.root.querySelector('[aria-label="'+label+'"]');
  const named=(name,root=doc.root)=>root.querySelectorAll('button').find(b=>b.textContent===name);
  const choice=label=>id('modalBody').querySelectorAll('.media-choice-option').find(b=>b.querySelector('strong')?.textContent===label);
  const navigate=async page=>{doc.root.querySelector('[data-page="'+page+'"]').click();await turn()};
  const click=async node=>{assert.ok(node,'Expected a rendered button');node.click();await turn()};
  return {doc,id,byLabel,named,choice,navigate,click,requests,opened,advance,blobs,revoked,intervals,get ready(){return ready},get state(){return state}};
}

test('actual Mini App script denies absent and forged initData, accepts synthetically signed direct launch',async()=>{
  const anonymous=createApp();await turn();
  assert.equal(anonymous.id('app').hidden,true);assert.equal(anonymous.id('gate').hidden,false);
  assert.match(anonymous.id('gateTitle').textContent,/Access denied.*Telegram/);assert.equal(anonymous.requests.length,0);
  const forged=createApp('forged');await turn();
  assert.equal(forged.id('app').hidden,true);assert.equal(forged.requests.length,1);
  const app=createApp(signed());await turn();
  assert.equal(app.ready,true);assert.equal(app.id('gate').hidden,true);assert.equal(app.id('app').hidden,false);
  assert.equal(app.requests[0].path,'/api/player/bootstrap');assert.equal(app.id('headerTitle').textContent,'Discover');
});

test('API search plays YouTube audio and video through same-origin signed streams without an iframe',async()=>{
  const app=createApp(signed());await turn();await app.navigate('search');
  const search=app.byLabel('Search tracks');search.value='synthetic';search.dispatch('input');
  await app.advance(600);
  assert.ok(app.requests.some(r=>r.path==='/api/player/api-search?section=youtube&q=synthetic'));
  assert.ok(app.doc.root.querySelector('.api-result'));
  await app.click(app.named('Audio',app.doc.root.querySelector('.api-result-actions')));
  const firstLink=app.requests.filter(r=>r.path==='/api/player/api-link').at(-1);
  assert.equal(firstLink.path,'/api/player/api-link');
  assert.deepEqual(firstLink.body,{id:'api-aaa111',mode:'audio'});
  assert.equal(app.requests.filter(r=>r.path==='/api/player/heard').at(-1).body.track.id,'ext:api-aaa111');
  assert.equal(app.id('audio').src,'/api/stream/t/'+'a'.repeat(32));
  assert.equal(app.id('audio').paused,false);
  assert.equal(app.doc.root.querySelector('iframe'),null);
  assert.equal(app.id('nowTitle').textContent,'API Track One');
  const videoAction=[...app.doc.root.querySelector('.api-result-actions').querySelectorAll('button')].find(b=>b.textContent==='Video');
  await app.click(videoAction);
  assert.deepEqual(app.requests.filter(r=>r.path==='/api/player/api-link').at(-1).body,{id:'api-aaa111',mode:'video'});
  assert.equal(app.id('personalVideo').src,'/api/stream/t/'+'b'.repeat(32));
  assert.equal(app.id('personalVideo').parentNode.className,'video-host');
  assert.equal(app.id('personalVideo').paused,false);
  assert.match(app.id('modalBody').textContent,/VIDEO QUALITY/);
  await app.click(app.named('360p',app.id('modalBody')));
  assert.deepEqual(app.requests.filter(r=>r.path==='/api/player/api-link').at(-1).body,{id:'api-aaa111',mode:'video',height:360});
  assert.ok(app.requests.every(r=>r.path.startsWith('/api/')));
});

test('18+ section requires explicit confirmation, searches adult API and plays video with audio only',async()=>{
  const app=createApp(signed());await turn();await app.navigate('adult');
  assert.match(app.id('view').textContent,/I confirm I am 18 or older/);
  assert.equal(app.byLabel('Search 18+ videos'),null);
  await app.advance(600);
  assert.ok(!app.requests.some(r=>r.path.startsWith('/api/player/api-search?section=adult')));
  const gate=app.id('view').querySelectorAll('input').find(e=>e.type==='checkbox');gate.checked=true;
  await app.click(app.named('Enter 18+ section'));
  assert.deepEqual(app.requests.at(-1).body,{enabled:true,confirmed:true});
  const adultSearch=app.id('view').querySelector('[aria-label="Search 18+ videos"]');
  adultSearch.value='adult terms';adultSearch.dispatch('input');
  await app.advance(600);
  assert.ok(app.requests.some(r=>r.path==='/api/player/api-search?section=adult&q=adult%20terms'));
  assert.match(app.id('view').textContent,/Adult Fixture/);
  const result=app.id('view').querySelector('.api-result');
  assert.equal([...result.querySelectorAll('button')].some(b=>b.textContent==='Audio'),false);
  await app.click(app.named('Watch',result));
  assert.deepEqual(app.requests.filter(r=>r.path==='/api/player/api-link').at(-1).body,{id:'ad-ccc333',mode:'video'});
  assert.equal(app.requests.filter(r=>r.path==='/api/player/heard').at(-1).body.track.section,'adult');
  assert.equal(app.id('personalVideo').src,'/api/stream/t/'+'b'.repeat(32));
  assert.equal(app.id('personalVideo').paused,false);
  assert.equal(app.id('audio').paused,true);
  await app.click(app.named('Leave 18+'));
  assert.deepEqual(app.requests.at(-1).body,{enabled:false});
});

test('local track choice uses correct private audio/video source, preserves seek when switching, and disables audio on silent video',async()=>{
  const app=createApp(signed());await turn();await app.navigate('library');
  await app.click(app.byLabel('Play Fixture Geometry'));
  assert.ok(app.choice('Video'));assert.equal(app.choice('Audio').disabled,false);
  await app.click(app.choice('Video'));
  const audio=app.id('audio'),video=app.id('personalVideo');
  assert.equal(video.src,'/api/player/media?id=fixture-video&kind=video');
  assert.equal(video.parentNode.className,'video-host');assert.equal(video.controls,true);
  assert.equal(video.paused,false);
  const seek=app.id('fullProgress');seek.value='17';seek.dispatch('change');
  await app.advance(450);
  assert.equal(video.currentTime,17);
  assert.equal(app.state.mode,'video');assert.equal(app.state.position,17);
  await app.click(app.named('Audio',app.id('modalBody')));
  assert.equal(audio.src,'/api/player/media?id=fixture-video');
  assert.equal(audio.currentTime,17);assert.equal(audio.paused,false);
  assert.equal(video.parentNode.id,'mediaParking');
  await app.advance(450);
  assert.equal(app.state.mode,'audio');assert.equal(app.state.position,17);
  await app.click(app.id('fullPlay'));assert.equal(audio.paused,true);
  await app.click(app.id('fullPlay'));assert.equal(audio.paused,false);
  await app.click(app.id('closeModal'));
  await app.click(app.byLabel('Play Fixture Silent'));
  assert.equal(app.choice('Audio'),undefined);
  await app.click(app.choice('Video'));
  assert.equal(video.src,'/api/player/media?id=fixture-silent&kind=video');
  assert.equal(app.named('Audio',app.id('modalBody')),undefined);
  await app.click(app.id('closeModal'));
  await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  assert.equal(audio.src,'/api/player/media?id=fixture-audio');assert.equal(audio.paused,false);
  await app.advance(450);assert.equal(app.state.mode,'audio');
});

test('private viewing entry is absent before Settings and when globally disabled (404), with normal player access preserved',async()=>{
  const app=createApp(signed(),{privateFeature:false});await turn();
  assert.equal(app.requests.some(r=>r.path.startsWith('/api/private-player/')),false);
  assert.equal(app.doc.root.querySelector('.private-settings'),null);
  await app.navigate('settings');
  assert.deepEqual(app.requests.filter(r=>r.path.startsWith('/api/private-player/')).map(r=>r.path),['/api/private-player/access']);
  assert.equal(app.doc.root.querySelector('.private-settings'),null);
  assert.equal(app.named('Enable private library'),undefined);assert.equal(app.id('app').hidden,false);
  assert.equal(app.byLabel('Private video playback'),null);
  assert.ok(!app.id('view').textContent.includes(privateFixture.title));
  assert.ok(app.doc.sources.every(x=>!x.src.startsWith('/api/private-player/')));
  await app.navigate('library');assert.ok(app.byLabel('Play Fixture Noise'));
});

test('private video is explicitly opted in, uses modal-only native playback, private session header and complete cleanup with opt-out',async()=>{
  const app=createApp(signed());await turn();
  await app.navigate('library');await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  assert.equal(app.id('audio').paused,false);
  const countPrivate=()=>app.requests.filter(r=>r.path.startsWith('/api/private-player/'));
  assert.deepEqual(countPrivate(),[]);
  await app.navigate('settings');
  const settings=app.doc.root.querySelector('.private-settings');assert.ok(settings);
  assert.equal(countPrivate().length,1);assert.equal(countPrivate()[0].method,'GET');
  assert.equal(app.id('view').textContent.includes(privateFixture.title),false);
  await app.click(app.named('Enable private library',settings));
  const modal=app.id('modalBody');
  assert.match(modal.textContent,/I confirm I am 18 or older/);
  assert.equal(modal.textContent.includes(privateFixture.title),false);
  await app.click(app.named('Enable private library',modal)); // unchecked consent
  assert.equal(countPrivate().length,1);assert.equal(app.byLabel('Private video playback'),null);
  const agreement=modal.querySelectorAll('input').find(e=>e.type==='checkbox');
  assert.ok(agreement);agreement.checked=true;
  await app.click(app.named('Enable private library',modal));
  assert.deepEqual(countPrivate().map(r=>r.path),['/api/private-player/access','/api/private-player/access','/api/private-player/bootstrap']);
  assert.deepEqual(countPrivate()[1].body,{enabled:true,confirmed:true});assert.equal(countPrivate()[1].method,'POST');
  assert.equal(countPrivate()[1].headers['x-vynox-session'],'fixture-session');
  assert.equal(app.id('audio').paused,true);
  assert.equal(app.id('modal').hidden,false);
  assert.ok(modal.textContent.includes(privateFixture.title));
  assert.equal(app.id('view').textContent.includes(privateFixture.title),false);
  const video=app.byLabel('Private video playback');
  assert.ok(video?.isConnected);assert.equal(video.controls,true);assert.equal(video.playsInline,true);
  assert.equal(video.parentNode.hidden,true);assert.equal(video.src,'');
  assert.notEqual(video,app.id('personalVideo'));
  await app.click(app.named('Refresh',modal));
  const refresh=countPrivate().at(-1);assert.equal(refresh.path,'/api/private-player/library');
  assert.equal(refresh.headers['x-vynox-private-session'],'private-fixture-session-1');
  assert.equal(refresh.headers['x-vynox-session'],'fixture-session');
  await app.click(app.named('Watch',modal));
  assert.equal(video.src,'/api/private-player/media?id='+privateFixture.id+'&kind=video');
  assert.equal(video.parentNode.hidden,false);assert.equal(video.paused,false);
  assert.equal(app.id('nowTitle').textContent,'Fixture Noise');
  await app.click(app.named('Loop: off',modal));assert.equal(video.loop,true);
  assert.ok(app.named('Loop: on',modal));
  await app.click(app.named('Stop video',modal));assert.equal(video.paused,true);assert.equal(video.src,'');assert.equal(video.parentNode.hidden,true);
  const save=app.byLabel('Save video file to device');assert.ok(save);
  assert.equal(save.href,'/api/private-player/media?id='+privateFixture.id+'&kind=video&download=1');
  assert.notEqual(save.getAttribute('download'),null);
  await app.click(app.named('Download & play',modal));assert.equal(video.paused,false);
  assert.equal(video.src,app.blobs.at(-1).value);assert.equal(app.blobs.at(-1).blob.type,'video/mp4');
  const bufferedUrl=video.src;
  assert.equal(app.requests.at(-1).path,'/api/private-player/media?id='+privateFixture.id+'&kind=video');
  await app.click(app.id('closeModal'));
  assert.ok(app.revoked.includes(bufferedUrl));
  assert.equal(app.id('modal').hidden,true);assert.equal(video.paused,true);
  assert.equal(video.src,'');assert.equal(video.isConnected,false);
  assert.equal(app.byLabel('Private video playback'),null);
  await app.navigate('library');assert.ok(!app.id('view').textContent.includes(privateFixture.title));
  await app.navigate('settings');assert.ok(app.named('Open private library'));
  await app.click(app.named('Open private library'));
  const second=app.byLabel('Private video playback');
  assert.ok(second?.isConnected);assert.notEqual(second,video);
  await app.click(app.named('Refresh',modal));
  assert.equal(countPrivate().at(-1).headers['x-vynox-private-session'],'private-fixture-session-2');
  await app.click(app.named('Close private library',modal));
  await app.click(app.named('Disable private access'));
  assert.match(modal.textContent,/Stored videos are not deleted/);
  await app.click(app.named('Disable access',modal));
  assert.deepEqual(countPrivate().at(-1).body,{enabled:false});
  assert.equal(app.id('modal').hidden,true);assert.equal(app.byLabel('Private video playback'),null);
  assert.ok(app.named('Enable private library'));assert.equal(app.named('Open private library'),undefined);
  assert.equal(app.named('Disable private access'),undefined);
  assert.ok(app.requests.every(r=>r.path.startsWith('/api/')));
  assert.ok(app.requests.filter(r=>r.path==='/api/player/heard').every(r=>r.body.id!==privateFixture.id));
});

test('local authorized video can buffer to a bounded Blob and save links stay private, switching tracks revokes Blob URL',async()=>{
  const app=createApp(signed());await turn();await app.navigate('library');
  await app.click(app.byLabel('Play Fixture Geometry'));
  const video=app.id('personalVideo'),saveVideo=app.byLabel('Save video file to device'),saveAudio=app.byLabel('Save audio file to device');
  assert.equal(saveVideo.href,'/api/player/media?id=fixture-video&kind=video&download=1');
  assert.equal(saveAudio.href,'/api/player/media?id=fixture-video&download=1');
  assert.notEqual(saveVideo.getAttribute('download'),null);
  const videoChoice=app.choice('Video').parentNode;
  await app.click(app.named('Download & play',videoChoice));
  assert.equal(app.blobs.length,1);assert.equal(app.blobs[0].blob.type,'video/mp4');assert.equal(app.blobs[0].blob.size,6);
  assert.equal(video.src,app.blobs[0].value);assert.equal(video.paused,false);
  assert.ok(app.requests.some(r=>r.path==='/api/player/media?id=fixture-video&kind=video'));
  await app.click(app.id('closeModal'));
  await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  assert.ok(app.revoked.includes(app.blobs[0].value));
  assert.equal(app.id('audio').src,'/api/player/media?id=fixture-audio');
});

test('arcade renders all five games and submits trivia, rhythm and scramble rounds',async()=>{
  const app=createApp(signed());await turn();await app.navigate('games');
  for(const title of ['Pattern Memory','Quick Calculate','Music Trivia','Beat Tap','Word Scramble'])assert.ok(app.doc.root.textContent.includes(title));
  const cards=app.doc.root.querySelectorAll('.arcade-card');assert.equal(cards.length,5);
  const play=(title)=>{const card=cards.find(c=>c.querySelector('h2')?.textContent===title);assert.ok(card);return card.querySelectorAll('button').find(b=>b.textContent==='Play now')};
  await app.click(play('Music Trivia'));
  assert.equal(app.requests.at(-1).body.game,'trivia');
  await app.click(app.named('12'));
  assert.equal(app.requests.at(-1).path,'/api/player/games/finish');assert.equal(app.requests.at(-1).body.answer,1);
  await app.click(play('Beat Tap'));
  assert.equal(app.requests.at(-1).body.game,'rhythm');
  for(let i=0;i<4;i++){const button=app.named('Tap the beat');assert.ok(button);button.click();await app.advance(550)}
  assert.equal(app.requests.at(-1).path,'/api/player/games/finish');assert.equal(app.requests.at(-1).body.answer.length,4);
  await app.click(play('Word Scramble'));
  assert.equal(app.requests.at(-1).body.game,'scramble');
  const guess=app.doc.root.querySelector('.arcade-challenge').querySelectorAll('input')[0];guess.value='melody';
  await app.click(app.named('Submit word'));
  assert.equal(app.requests.at(-1).path,'/api/player/games/finish');assert.equal(app.requests.at(-1).body.answer,'melody');
});

test('upload and import controls are removed; animated profile and spinning vinyl are available',async()=>{
 const app=createApp(signed());await turn();
 assert.equal(app.id('openUpload'),null);
 assert.equal(app.named('Upload media'),undefined);
 assert.equal(app.named('Import media'),undefined);
 assert.doesNotMatch(html,/openUpload|Import private media/);
 assert.doesNotMatch(script,/uploadDialog|pollUpload|\/api\/player\/upload|\/api\/private-player\/upload/);
 assert.equal(app.id('profileInitials').textContent,'FI');
 await app.click(app.byLabel('Open your profile'));
 assert.match(app.id('modalBody').textContent,/Fixture/);
 assert.ok(app.id('modalBody').querySelector('.profile-avatar'));
 assert.ok(app.id('modalBody').querySelector('.profile-eq'));
 assert.ok(app.id('modalBody').querySelector('.profile-stats'));
 await app.click(app.id('closeModal'));
 await app.navigate('library');
 await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  await app.click(app.id('expandPlayer'));
  const vinyl=app.id('modalBody').querySelector('.vinyl-wrap');
  assert.ok(vinyl);assert.ok(vinyl.querySelector('.art'));assert.ok(vinyl.querySelector('.vinyl-arm'));
  const panel=app.id('modalBody').querySelector('.full-player');
  assert.equal(panel.classList.contains('playing'),true);
  panel.classList.remove('playing');
  app.id('audio').dispatch('playing');
  assert.equal(panel.classList.contains('playing'),true);
});

test('first gesture unlocks autoplay with a CSP-allowed blob preview and ignores its unload',async()=>{
  const policy=readFileSync(new URL('../src/modules/lab/listening-room.ts',import.meta.url),'utf8');
  assert.match(policy,/media-src 'self' blob:/);
  const app=createApp(signed());await turn();
  app.doc.root.dispatch('pointerdown');
  const preview=app.blobs.at(-1);
  assert.ok(preview);assert.match(preview.value,/^blob:/);assert.equal(preview.blob.type,'audio/wav');
  assert.equal(app.id('audio').src,preview.value);
  app.id('audio').dispatch('error');await turn();
  assert.equal(app.requests.filter(r=>r.path==='/api/player/api-link').length,0);
});

test('first-gesture unlock never clears a video source that started during unlock and 18+ stalls recover without request storms',async()=>{
  const app=createApp(signed());await turn();
  app.doc.root.dispatch('pointerdown');
  await app.navigate('adult');await app.advance(600);
  const gate=app.id('view').querySelectorAll('input').find(e=>e.type==='checkbox');gate.checked=true;
  await app.click(app.named('Enter 18+ section'));await app.advance(600);
  const search=app.byLabel('Search 18+ videos');search.value='neon';search.dispatch('input');await app.advance(600);
  await app.click(app.named('Watch',app.id('view')));await app.advance(20);
  const stream='/api/stream/t/'+'b'.repeat(32);
  assert.equal(app.id('personalVideo').src,stream,'real video source survives unlock restore');
  const linksBefore=app.requests.filter(r=>r.path==='/api/player/api-link').length;
  app.id('personalVideo').dispatch('waiting');await app.advance(9500);
  assert.equal(app.requests.filter(r=>r.path==='/api/player/api-link').length,linksBefore+1,'prolonged waiting re-resolves the stream');
  app.id('personalVideo').dispatch('waiting');await app.advance(6000);
  assert.equal(app.requests.filter(r=>r.path==='/api/player/api-link').length,linksBefore+1,'recovery is throttled');
});

const externalHistoryEntry={
  id:'ext:api-aaa111',title:'API Track One',artist:'Fixture Channel',kind:'audio',audio:true,
  thumb:'/api/stream/thumb/api-aaa111',seconds:120,section:'youtube',resultId:'api-aaa111',
  url:'https://www.youtube.com/watch?v=TESTabc1234',modes:['audio','video'],
};

test('external API tracks appear in history, replay from saved metadata and can be removed',async()=>{
  const app=createApp(signed(),{history:[externalHistoryEntry]});await turn();
  assert.match(app.id('view').textContent,/API Track One/);
  await app.click(app.byLabel('Play API Track One'));
  await app.advance(20);
  assert.equal(app.requests.filter(r=>r.path==='/api/player/api-link').at(-1).body.id,'api-aaa111');
  assert.equal(app.id('audio').src,'/api/stream/t/'+'a'.repeat(32));
  assert.equal(app.id('audio').paused,false);
  await app.navigate('library');
  const recentTab=app.named('Recent',app.id('view'));
  assert.ok(recentTab);
  await app.click(recentTab);
  assert.match(app.id('view').textContent,/API Track One/);
  const more=app.byLabel('Track actions');assert.ok(more);
  await app.click(more);
  await app.click(app.named('Remove from history',app.id('modalBody')));
  assert.deepEqual(app.requests.filter(r=>r.path==='/api/player/history').at(-1).body,{id:'ext:api-aaa111'});
  assert.doesNotMatch(app.id('view').textContent,/API Track One/);
});

test('timed lyrics parse LRC offsets, follow playback position, seek on tap and cache',async()=>{
  const app=createApp(signed(),{lyrics:{offset:500,lyrics:'[00:00.00]First line\n[00:10.00]Second line\n[00:20.00]Third line'}});
  await turn();await app.navigate('library');
  await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  await app.click(app.id('expandPlayer'));
  await app.click(app.named('Lyrics',app.id('modalBody')));
  const lines=()=>app.id('modalBody').querySelectorAll('.lyric-line');
  assert.equal(lines().length,3);
  assert.equal(lines()[0].textContent,'First line');assert.equal(lines()[0].dataset.at,'0.5');
  assert.equal(lines()[1].dataset.at,'10.5');
  assert.equal(lines()[0].classList.contains('active'),true,JSON.stringify(lines().map(n=>[n.className,n.dataset.at])));
  await app.click(lines()[2]);
  assert.equal(app.id('audio').currentTime,20.5);
  const lyricTick=[...app.intervals.entries()].find(([,v])=>v.fn.name==='sync');assert.ok(lyricTick);
  await lyricTick[1].fn();
  assert.equal(lines()[2].classList.contains('active'),true);
  assert.equal(lines()[1].classList.contains('near'),true);
  const count=app.requests.filter(r=>r.path.startsWith('/api/player/api-lyrics')).length;
  await app.click(app.id('closeModal'));
  await app.click(app.id('expandPlayer'));
  await app.click(app.named('Lyrics',app.id('modalBody')));
  assert.equal(app.requests.filter(r=>r.path.startsWith('/api/player/api-lyrics')).length,count);
});

test('mute toggle, buffering status, speed options and search history work in the Mini App',async()=>{
  const app=createApp(signed());await turn();
  const mute=app.byLabel('Mute');assert.ok(mute);
  assert.equal(app.state.volume,.85);
  await app.click(mute);await app.advance(450);
  assert.equal(app.state.volume,0);assert.equal(app.id('audio').volume,0);
  assert.ok(app.byLabel('Unmute'));
  await app.click(app.byLabel('Unmute'));await app.advance(450);
  assert.equal(app.state.volume,.85);
  const audio=app.id('audio');audio.readyState=2;audio.paused=false;
  audio.dispatch('waiting');await app.advance(450);
  assert.equal(app.id('connection').textContent.includes('Buffering'),true);
  assert.equal(app.id('connection').classList.contains('busy'),true);
  audio.readyState=4;audio.dispatch('playing');
  assert.equal(app.id('connection').textContent.includes('Connected'),true);
  await app.navigate('library');await app.click(app.byLabel('Play Fixture Noise'));await app.click(app.choice('Audio'));
  await app.click(app.id('expandPlayer'));
  assert.doesNotMatch(app.id('modalBody').textContent,/2×/);
  await app.click(app.id('closeModal'));
  await app.navigate('search');
  const search=app.byLabel('Search tracks');search.value='synthetic';search.dispatch('input');
  assert.ok(app.id('view').querySelector('.loading-state'));
  await app.advance(600);
  const chips=app.id('view').querySelector('.recent-searches').querySelectorAll('.chip');
  assert.ok(chips.some(b=>b.textContent==='synthetic'));
});

test('listening room polling stops when a room expires or is denied',async()=>{
  const token='a'.repeat(32);
  const roomState={title:'Shared room',guests:1,host:true,kind:'private',playing:false,duration:60,position:0,
    queue:[],repeat:'off',chatEnabled:true,messages:[],members:[],requests:[],reactions:[],most:null};
  const app=createApp(signed(),{roomLaunch:token,roomStateCalls:[structuredClone(roomState)]});await turn();
  assert.equal(app.requests.some(r=>r.path==='/api/state?room='+token),true);
  const poll=[...app.intervals.entries()].find(([,v])=>v.fn.name==='pollRoom');
  assert.ok(poll,JSON.stringify([...app.intervals.values()].map(v=>[v.fn.name,v.at]))+' | '+app.id('view').textContent.slice(0,260));
  await app.navigate('rooms');
  await poll[1].fn();await turn();
  assert.equal(app.intervals.has(poll[0]),false);
   assert.match(app.id('view').textContent,/Room not found|expired|closed|denied/i);
 });

test('Rooms lobby lists active rooms and joins another host directly',async()=>{
  const token='d'.repeat(32);
  const app=createApp(signed(),{roomList:[{token,kind:'private',title:'Friday Vinyl',guests:3,hostName:'Asha',playing:true,expires:Date.now()+60000}],
    roomState:{title:'Friday Vinyl',guests:3,host:false,kind:'private',playing:true,duration:60,position:0,open:true,
      repeat:'off',chatEnabled:true,messages:[],members:[],requests:[],reactions:[],most:null,queue:[]}});await turn();
  await app.navigate('rooms');
  assert.match(app.id('view').textContent,/Friday Vinyl/);
  const join=[...app.id('view').querySelectorAll('button')].find(b=>/Join/.test(b.textContent));
  assert.ok(join,'active room join button is rendered');join.click();await turn();
  assert.equal(app.requests.some(r=>r.path==='/api/state?room='+token),true);
  assert.equal(app.id('headerTitle').textContent,'Listening Rooms');
});

test('Create room stays in Rooms and forwards the public-room flag',async()=>{
  const app=createApp(signed(),{createdRoom:{token:'e'.repeat(32),title:'My room',guests:1,host:true,kind:'private',playing:false,
    duration:42,position:0,open:true,track:'t',repeat:'off',chatEnabled:true,slow:2,messages:[],members:[],requests:[],reactions:[],most:null,queue:[]},
    roomState:{title:'My room',guests:1,host:true,kind:'private',playing:false,duration:42,position:0,open:true,
      queue:[],repeat:'off',chatEnabled:true,messages:[],members:[],requests:[],reactions:[],most:null,queue:[]}});await turn();
  await app.navigate('rooms');
  await app.click(app.named('Create a room'));
  const checks=[...app.id('modalBody').querySelectorAll('input')].filter(i=>i.type==='checkbox');
  assert.equal(checks.length,1);checks[0].checked=true;
  await app.click(app.named('Create room'));await turn();
  const created=app.requests.find(r=>r.path==='/api/room/create');
  assert.equal(created.body.open,true);
  assert.equal(app.id('headerTitle').textContent,'Listening Rooms');
});

test('18+ result copies a shareable permalink that works for other sessions',async()=>{
  const copied=[];
  const app=createApp(signed({permitsAdult:true}),{clipboard:{writeText:async value=>copied.push(value)}});await turn();
  await app.navigate('adult');await app.advance(600);
  const gate=app.id('view').querySelectorAll('input').find(e=>e.type==='checkbox');gate.checked=true;
  await app.click(app.named('Enter 18+ section'));await app.advance(600);
  const search=app.byLabel('Search 18+ videos');search.value='neon';search.dispatch('input');await app.advance(600);
  await app.click(app.byLabel('Copy permalink'));await app.advance(20);
  const link=app.requests.find(r=>r.path==='/api/player/api-link');
  assert.equal(link.body.mode,'video');
  assert.deepEqual(copied,['https://fixture.invalid/?api='+adultResults[0].id.slice(0,12)]);
});


test('Mini App shows six one-line navigation items, an all-sections menu and AI Studio with dotted image card',async()=>{
  const app=createApp(signed());await turn();
  assert.equal(app.id('mobileNav').querySelectorAll('button').length,7);
  assert.equal(app.id('railNav').querySelectorAll('button').length,7);
  assert.equal(app.id('sectionGrid').querySelectorAll('button').length,5);
  for(const btn of app.id('mobileNav').querySelectorAll('button'))assert.ok(btn.querySelector('i[data-icon]'));
  app.id('mobileNav').querySelector('[data-menu="sections"]').click();await turn();
  assert.equal(app.id('sectionMenu').hidden,false);
  await app.navigate('settings');
  assert.equal(app.id('sectionMenu').hidden,true);
  assert.equal(app.id('headerTitle').textContent,'Settings');
  await app.navigate('ai');
  await app.advance(50);
  assert.equal(app.requests.some(r=>r.path==='/api/ai/status'),true);
  assert.match(app.id('view').textContent,/What do you want to create today|Chat|Image|Vision|Voice|File/);
  const input=[...app.id('view').querySelectorAll('textarea'),...app.id('view').querySelectorAll('input')].find(i=>i.getAttribute('aria-label')==='AI message');
  assert.ok(input,'AI message input');input.value='Hello';
  await app.click(app.named('Send',app.id('view')));
  assert.equal(app.requests.some(r=>r.path==='/api/ai/chat'),true);
  assert.match(app.id('view').textContent,/Namaste from fixture/);
  await app.click(app.named('Image',app.id('view')));
  const modelSelect=app.id('view').querySelector('select[aria-label="Image model"]');
  const ratioSelect=app.id('view').querySelector('select[aria-label="Image size"]');
  assert.ok(modelSelect,'image model selector');assert.ok(ratioSelect,'image size selector');
  assert.equal(modelSelect.value,'z-image-turbo');assert.equal(ratioSelect.value,'1:1');
  modelSelect.value='dreamshaper-8';modelSelect.onchange();await turn();
  const freshRatio=app.id('view').querySelector('select[aria-label="Image size"]');
  freshRatio.value='4:1';freshRatio.onchange();await turn();
  const prompt=[...app.id('view').querySelectorAll('textarea'),...app.id('view').querySelectorAll('input')].find(i=>i.getAttribute('aria-label')==='Image prompt');
  assert.ok(prompt,'Image prompt input');prompt.value='a neon cat';
  await app.click(app.named('Generate',app.id('view')));
  await app.advance(10);
  const start=app.requests.find(r=>r.path==='/api/ai/image/start');
  assert.equal(start.body.model,'dreamshaper-8');assert.equal(start.body.ratio,'4:1');
  assert.ok(app.id('view').querySelector('.ai-canvas'),'dotted animation canvas');
  assert.ok(app.id('view').querySelector('.ai-pill'),'status pill');
  assert.ok(app.id('view').querySelector('.ai-progress-fill'),'progress bar');
  assert.match(app.id('view').textContent,/64%|Refining image/);
  await app.click(app.named('Cancel',app.id('view')));
  assert.equal(app.requests.some(r=>r.path==='/api/ai/image/cancel'),true);
});

test('MovieBox plays DASH directly without creating a room and keeps template tokens in the manifest URL',async()=>{
  const players=[];
  const MediaPlayer=()=>({create:()=>{
    const handlers={},player={handlers,on:(name,fn)=>{handlers[name]=fn},updateSettings(){},initialize:(video,src,autoplay)=>{players.push({video,src,autoplay});if(autoplay)handlers[MediaPlayer.events.STREAM_INITIALIZED]?.()},reset(){}};
    return player;
  }});
  MediaPlayer.events={ERROR:'error',PLAYBACK_ERROR:'playbackError',STREAM_INITIALIZED:'streamInitialized'};
  const dashjs={MediaPlayer};
  const app=createApp(signed(),{dashjs});await turn();await app.navigate('moviebox');await app.advance(10);
  assert.ok(app.requests.some(r=>r.path==='/api/moviebox/home'));
  await app.click(app.named('Watch now',app.id('view')));
  assert.equal(app.requests.some(r=>r.path==='/api/moviebox/play'),true);
  assert.equal(players.length,1);
  assert.equal(players[0].video.id,'moviePlayer');
  assert.equal(players[0].src,'/api/moviebox/manifest?t='+'a'.repeat(32));
  assert.equal(players[0].autoplay,true);
  assert.equal(app.id('moviePlayer').parentNode.className,'mb-video-host');
  assert.equal(app.id('moviePlayer').paused,false);
  assert.equal(app.requests.some(r=>/^\/api\/room\/(?:create|play|queue)/.test(r.path)),false);
  assert.ok(app.named('Play video',app.id('modalBody')));
  assert.ok(app.named('Watch in room',app.id('modalBody')));
});
