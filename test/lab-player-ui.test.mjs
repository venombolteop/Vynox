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
    this.dataset={};this.className='';this._text=content;this.hidden=false;this.disabled=false;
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
  append(...nodes){for(let n of nodes){if(n==null)continue;if(typeof n==='string')n=this.doc.createTextNode(n);n.remove();n.parentNode=this;this.childNodes.push(n)}}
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
  constructor(){this.sources=[];this.root=new Element('#document',this);for(const child of parseDocument(html).children)this.root.append(this.convert(child));this.documentElement=this.root.querySelector('html')}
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
function createApp(initData='',options={}){
  let privateEnabled=!!options.privateEnabled,privateSession=null,privateSerial=0;
  const doc=new MockDocument(),requests=[],opened=[],timers=new Map(),intervals=new Map(),blobs=[],revoked=[];let tick=0,nextTimer=1,ready=false;
  class MockURL extends URL {
    static createObjectURL(blob){const value='blob:fixture.invalid/'+(blobs.length+1);blobs.push({blob,value});return value}
    static revokeObjectURL(url){revoked.push(url)}
  }
  let state={current:null,queue:[],position:0,volume:.85,repeat:'off',shuffle:false,speed:1,autoplay:false,theme:'dark',mode:'audio'};
  const snapshot=()=>({session:'fixture-session',tracks:syntheticTracks,playlists:[],recent:[],player:state});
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
    if(parsed.pathname==='/api/room/list')return response({own:null,shareBase:null});
    if(parsed.pathname==='/api/player/search')return response({local:[],youtube:{source:'youtube-data-api',status:'ok',results:externalResults},links:[]});
    if(parsed.pathname==='/api/player/heard'||parsed.pathname==='/api/player/library')return response(snapshot());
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
  const win={Telegram:initData?{WebApp:{initData,ready(){ready=true},expand(){},openLink(url){opened.push(url)}}}:undefined,scrollTo(){},addEventListener(){},open(url){opened.push(url)}};
  runInNewContext(script,{window:win,document:doc,location:{origin:'https://fixture.invalid'},navigator:{},URL:MockURL,Blob,AbortController,performance:{now:()=>tick},fetch,
    setTimeout:(fn,ms)=>delay(timers,fn,ms),clearTimeout:id=>timers.delete(id),setInterval:(fn,ms)=>delay(intervals,fn,ms),clearInterval:id=>intervals.delete(id)},
    {filename:'web/listening-room/app.js'});
  const id=id=>doc.getElementById(id);
  const byLabel=label=>doc.root.querySelector('[aria-label="'+label+'"]');
  const named=(name,root=doc.root)=>root.querySelectorAll('button').find(b=>b.textContent===name);
  const choice=label=>id('modalBody').querySelectorAll('.media-choice-option').find(b=>b.querySelector('strong')?.textContent===label);
  const navigate=async page=>{doc.root.querySelector('[data-page="'+page+'"]').click();await turn()};
  const click=async node=>{assert.ok(node,'Expected a rendered button');node.click();await turn()};
  return {doc,id,byLabel,named,choice,navigate,click,requests,opened,advance,blobs,revoked,get ready(){return ready},get state(){return state}};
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

test('metadata rows open unapproved results externally and only approved synthetic video creates iframe; closing removes it',async()=>{
  const app=createApp(signed());await turn();await app.navigate('search');
  const search=app.byLabel('Search tracks');search.value='synthetic';search.dispatch('input');
  await app.advance(600);
  assert.ok(app.requests.some(r=>r.path==='/api/player/search?q=synthetic'));
  await app.click(app.byLabel('Open YouTube · Unapproved fixture'));
  assert.deepEqual(app.opened,['https://www.youtube.com/watch?v=TESTdef5678']);
  assert.equal(app.doc.root.querySelector('iframe'),null);
  assert.equal(app.id('modal').hidden,true);
  await app.click(app.byLabel('Watch here · Approved fixture'));
  const iframe=app.doc.root.querySelector('iframe');
  assert.ok(iframe?.isConnected);
  assert.match(iframe.src,/^https:\/\/www\.youtube-nocookie\.com\/embed\/TESTabc1234\?/);
  assert.equal(iframe.parentNode.className,'provider-embed');
  assert.equal(app.id('modal').hidden,false);
  assert.equal(app.doc.sources.filter(x=>x.tag==='IFRAME').length,1);
  await app.click(app.id('closeModal'));
  assert.equal(app.doc.root.querySelector('iframe'),null);
  assert.equal(iframe.isConnected,false);assert.equal(app.id('modal').hidden,true);
  assert.ok(app.requests.every(r=>r.path.startsWith('/api/')));
  assert.equal(app.doc.sources.filter(x=>x.tag==='IFRAME').length,1);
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
