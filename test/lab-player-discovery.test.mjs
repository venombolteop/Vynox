import test from 'node:test';
import assert from 'node:assert/strict';
import {PlayerDiscovery,searchOwnTracks} from '../dist/modules/lab/player-discovery.js';

const own=[
 {id:'a',title:'Morning café',artist:'Fields',added:1},
 {id:'b',title:'Morning café instrumental',artist:'Fields',added:2},
 {id:'c',title:'Textures',artist:'Morning Café',added:3},
 {id:'d',title:'Night',artist:'Fields',added:4},
];
const response=(items,status=200)=>new Response(JSON.stringify({items}),{status,headers:{'content-type':'application/json'}});
const entry=(id,title='Sketch &amp; Study',channel='Example')=>({id:{videoId:id},snippet:{title,channelTitle:channel}});
test('local title ranking and artist fallback work without configured API key',async()=>{
 const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'',fetcher:async()=>assert.fail('disabled must never fetch')});
 const r=await discovery.search(1,'MORNING CAFE',own);
 assert.deepEqual(r.local.map(x=>x.id),['a','b','c']);
 assert.equal(r.youtube.status,'disabled');
 assert.equal(new URL(r.youtube.searchUrl).searchParams.get('search_query'),'MORNING CAFE');
 assert.equal(new URL(r.youtube.searchUrl).hostname,'www.youtube.com');
 assert.deepEqual(searchOwnTracks(own,'fields night').map(x=>x.id),['d']);
 assert.deepEqual(searchOwnTracks(own,'absent'),[]);
 assert.deepEqual(searchOwnTracks([{id:'x',title:'दिन',artist:'',added:1},{id:'y',title:'दीन',artist:'',added:1}],'दिन').map(x=>x.id),['x']);
 await assert.rejects(()=>discovery.search(0,'x',own),/Invalid user/);
 for(const query of ['', ' \n ', 'x'.repeat(121), {query:'x'}])await assert.rejects(()=>discovery.search(1,query,own),/1–120/);
});
test('official API metadata only, validates ids, builds canonical links, deduplicates and caches',async()=>{
 let calls=0,now=1;
 const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'fake-key',now:()=>now,fetcher:async(url,options)=>{
  calls++;
  assert.equal(url.origin,'https://www.googleapis.com');
  if(url.pathname==='/youtube/v3/videos')return response([]);
  assert.equal(url.pathname,'/youtube/v3/search');
  assert.equal(url.searchParams.get('key'),'fake-key');assert.equal(url.searchParams.get('type'),'video');
  assert.equal(url.searchParams.get('part'),'snippet');assert.equal(url.searchParams.get('maxResults'),'12');
  assert.equal(options.redirect,'error');assert.ok(options.signal instanceof AbortSignal);
  return response([entry('Abcd_123-Xy'),entry('Abcd_123-Xy'),entry('../bad?x=y'),entry('abcdefg_123',''),entry('0123456789A','Fractions &#39;101&#39;','Test')]);
 }});
 const r=await discovery.search(100,'sketch',own);
 assert.deepEqual(r.youtube.results,[
  {id:'Abcd_123-Xy',title:'Sketch & Study',channel:'Example',url:'https://www.youtube.com/watch?v=Abcd_123-Xy',platform:'youtube',source:'youtube-data-api'},
  {id:'0123456789A',title:"Fractions '101'",channel:'Test',url:'https://www.youtube.com/watch?v=0123456789A',platform:'youtube',source:'youtube-data-api'},
 ]);
 assert.equal(r.youtube.status,'ok');assert.equal(JSON.stringify(r).includes('fake-key'),false);
 await discovery.search(101,'SKETCH',[]);assert.equal(calls,2);
 now+=30*60_000+1;await discovery.search(101,'sketch',[]);assert.equal(calls,4);
});
test('concurrent same-query searches share metadata calls but retain separate own results',async()=>{
 let resolve,calls=0;
 const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'test',fetcher:()=>{calls++;return new Promise(r=>resolve=r)}});
 const one=discovery.search(1,'morning',own),two=discovery.search(2,'morning',[]);
 await new Promise(r=>setImmediate(r));assert.equal(calls,1);resolve(response([]));
 assert.equal((await one).local.length,3);assert.equal((await two).local.length,0);
});
test('outage, bad response and provider throttling preserve local and direct official fallback',async()=>{
 for(const failure of [
  ()=>{throw new Error('offline')},()=>response(null,500),
  ()=>new Response('not json'),()=>new Response('x'.repeat(129*1024)),
  ()=>new Response('x',{headers:{'content-length':'999999'}})
 ]){
  const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'test',fetcher:async()=>failure()});
  const r=await discovery.search(1,'morning',own);
  assert.equal(r.youtube.status,'unavailable');assert.equal(r.youtube.results.length,0);
  assert.equal(r.local.length,3);assert.ok(r.youtube.searchUrl.startsWith('https://www.youtube.com/results?'));
 }
 let calls=0;
 const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'test',fetcher:async()=>{calls++;return response(null,429)}});
 assert.equal((await discovery.search(1,'one',own)).youtube.status,'rate-limited');
 assert.equal((await discovery.search(1,'two',own)).youtube.status,'rate-limited');assert.equal(calls,1);
});
test('per-user/global rolling quotas protect free allocation and preserve local fallback',async()=>{
 let calls=0,now=1;
 const discovery=new PlayerDiscovery({mediaBase:'',mediaKey:'',apiKey:'test',now:()=>now,fetcher:async()=>{calls++;return response([])}});
 for(let i=0;i<5;i++)assert.equal((await discovery.search(1,'search '+i,own)).youtube.status,'ok');
 assert.equal((await discovery.search(1,'morning',own)).youtube.status,'rate-limited');
 assert.equal(calls,5);
 now+=60_001;
 assert.equal((await discovery.search(1,'morning',own)).youtube.status,'ok');
 for(let i=6;i<80;i++)assert.equal((await discovery.search(i,'search '+i,own)).youtube.status,'ok');
 assert.equal((await discovery.search(999,'one more',[])).youtube.status,'rate-limited');assert.equal(calls,80);
 now+=24*60*60_000+1;
 assert.equal((await discovery.search(999,'one more',[])).youtube.status,'ok');assert.equal(calls,81);
});

test('existing Venom API metadata is first and ignores untrusted returned URLs',async()=>{
 let calls=0;
 const discovery=new PlayerDiscovery({mediaBase:'http://127.0.0.1:3200',mediaKey:'fake-media-key',apiKey:'fake-official-key',fetcher:async(url,options)=>{
  calls++;
  if(url.pathname==='/youtube/v3/videos'){assert.equal(url.origin,'https://www.googleapis.com');return response([]);}
  assert.equal(url.href,'http://127.0.0.1:3200/v1/search');
  assert.equal(options.method,'POST');assert.equal(options.redirect,'error');
  assert.equal(options.headers['x-api-key'],'fake-media-key');
  assert.deepEqual(JSON.parse(options.body),{q:'sketch',limit:12});
  return new Response(JSON.stringify({results:[
   {id:'Abcd_123-Xy',title:'Example sketch',channel:'Channel',duration:85,url:'https://malicious.invalid/',stream:'https://private.invalid/',thumbnail:'https://bad.invalid/'},
   {id:'../bad?x=y',title:'Invalid'},
   {id:'0123456789A',title:'Unavailable',available:false},
  ]}));
 }});
 const r=await discovery.search(1,'sketch',own);
 assert.equal(calls,2);assert.equal(r.youtube.source,'venom-media-api');
 assert.deepEqual(r.youtube.results,[{id:'Abcd_123-Xy',title:'Example sketch',channel:'Channel',url:'https://www.youtube.com/watch?v=Abcd_123-Xy',platform:'youtube',source:'venom-media-api',seconds:85}]);
 assert.equal(JSON.stringify(r).includes('fake-media-key'),false);assert.equal(JSON.stringify(r).includes('.invalid'),false);
});
test('Venom empty or failing metadata falls through to official YouTube; invalid origin is not fetched',async()=>{
 for(const primary of [new Response('{"results":[]}'),new Response('error',{status:502})]){
  const calls=[];
  const d=new PlayerDiscovery({mediaBase:'https://metadata.example.test/',mediaKey:'fake',apiKey:'official',fetcher:async(url)=>{calls.push(url.origin);return url.hostname==='metadata.example.test'?primary:url.pathname==='/youtube/v3/videos'?response([]):response([entry('Abcd_123-Xy')]);}});
  const r=await d.search(1,'example',[]);
  assert.deepEqual(calls,['https://metadata.example.test','https://www.googleapis.com','https://www.googleapis.com']);assert.equal(r.youtube.source,'youtube-data-api');
 }
 for(const base of ['http://example.test','https://user:pass@example.test','https://metadata.example.test/path','https://metadata.example.test/?x=1','file:///tmp/a']){
  const d=new PlayerDiscovery({mediaBase:base,apiKey:'',fetcher:async()=>assert.fail('invalid origin')});
  assert.equal((await d.search(1,'example',[])).youtube.status,'unavailable');
 }
});
test('outbound links only use known platform hosts and safely encode query text',async()=>{
 const d=new PlayerDiscovery({apiKey:'',mediaBase:''});
 const r=await d.search(1,'a & b/../#c',[]);
 assert.deepEqual(r.links.map(x=>x.platform),['youtube','spotify','apple-music','soundcloud']);
 assert.equal(new URL(r.links[0].url).searchParams.get('search_query'),'a & b/../#c');
 assert.equal(new URL(r.links[1].url).origin,'https://open.spotify.com');
 assert.equal(decodeURIComponent(new URL(r.links[1].url).pathname.slice('/search/'.length)),'a & b/../#c');
 assert.equal(r.links[2].queryIncluded,false);assert.equal(r.links[3].queryIncluded,false);
 assert.equal(new URL((await d.search(1,'..',[])).links[1].url).pathname,'/search');
});

test('provider health probes only the validated health endpoint, caches and coalesces, and redacts details',async()=>{
 let resolve,calls=0,now=1;
 const d=new PlayerDiscovery({mediaBase:'https://meta.example.test',mediaKey:'fake-media-secret',apiKey:'fake-youtube-key',now:()=>now,fetcher:(url,options)=>{
  calls++;assert.equal(url.href,'https://meta.example.test/health');assert.equal(options.method,'GET');
  assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.headers['x-api-key'],undefined);
  assert.ok(options.signal instanceof AbortSignal);
  return new Promise(r=>resolve=r);
 }});
 const one=d.status(),two=d.status();assert.equal(calls,1);
 resolve(new Response(JSON.stringify({ok:true,status:'operational',checks:{secret:'private-path'},token:'secret'})));
 const r=await one;assert.deepEqual(await two,r);
 assert.deepEqual(r,{media:{configured:true,readiness:'ready',capabilities:['youtube-metadata-search']},youtube:{configured:true,readiness:'configured',capabilities:['youtube-metadata-search']},local:{readiness:'ready',capabilities:['private-library-search','private-audio-video-playback']}});
 assert.equal(JSON.stringify(r).includes('secret'),false);assert.equal(JSON.stringify(r).includes('meta.example.test'),false);
 await d.status();assert.equal(calls,1);
 now+=30_001;const fresh=d.status();assert.equal(calls,2);
 resolve(new Response(JSON.stringify({ok:false,status:'degraded',checks:{mongo:'unreachable'}})));
 assert.equal((await fresh).media.readiness,'degraded');
});
test('health failures are bounded, cached, and never disclose origins or malformed upstream details',async()=>{
 for(const scenario of [
  ()=>{throw new Error('secret')},()=>new Response('secret',{status:500}),
  ()=>new Response('{"ok":true,"status":"degraded"}'),
  ()=>new Response('{"ok":"true","status":"operational"}'),()=>new Response('x'.repeat(129*1024))
 ]){
  let calls=0;
  const d=new PlayerDiscovery({mediaBase:'http://127.0.0.1:3200',mediaKey:'fake',apiKey:'',fetcher:async()=>{calls++;return scenario();}});
  const first=await d.status();assert.equal(first.media.readiness,'unavailable');assert.equal(first.youtube.readiness,'disabled');
  assert.equal(JSON.stringify(first).includes('secret'),false);await d.status();assert.equal(calls,1);
 }
 const disabled=new PlayerDiscovery({apiKey:'',mediaBase:'',fetcher:async()=>assert.fail('unconfigured health must not fetch')});
 assert.deepEqual((await disabled.status()).media,{configured:false,readiness:'disabled',capabilities:['youtube-metadata-search']});
 const invalid=new PlayerDiscovery({apiKey:'',mediaBase:'http://example.com',fetcher:async()=>assert.fail('invalid origin must not fetch')});
 assert.equal((await invalid.status()).media.readiness,'unavailable');
});

test('official embeds are opt-in on exact approved IDs; upstream flags cannot enable them',async()=>{
 const approved='MockVideo01',unapproved='MockVideo02';
 const fixture=()=>new Response(JSON.stringify({results:[
  {id:approved,title:'Synthetic fixture',channel:'Fixture'},
  {id:unapproved,title:'Other fixture',embedAllowed:true,url:'https://untrusted.invalid'},
 ]}));
 const a=new PlayerDiscovery({mediaBase:'http://127.0.0.1:3200',mediaKey:'',apiKey:'',embedIds:approved+',../bad',fetcher:async(url)=>{assert.equal(url.pathname,'/v1/search');return fixture()}});
 assert.equal(a.framePolicy(),'https://www.youtube-nocookie.com/embed/'+approved);
 const r=await a.search(10,'fixture',[]);
 assert.equal(r.youtube.results[0].embedAllowed,true);
 assert.equal(r.youtube.results[1].embedAllowed,undefined);
 assert.equal(r.youtube.results[1].url,'https://www.youtube.com/watch?v='+unapproved);
 const b=new PlayerDiscovery({mediaBase:'http://127.0.0.1:3200',mediaKey:'',apiKey:'',embedIds:'',fetcher:async()=>fixture()});
 assert.equal(b.framePolicy(),"'none'");
 assert.ok((await b.search(10,'fixture',[])).youtube.results.every(x=>x.embedAllowed===undefined));
});


test('official batch eligibility allows only CC non-music embeddable metadata plus explicit approved IDs',async()=>{
 const ids=['MockVideo01','MockVideo02','MockVideo03','MockVideo04','MockVideo05','MockVideo06','MockVideo07','MockVideo08'];
 const [yes,standard,music,noembed,unknown,invalid,approved,absent]=ids;
 let searchCalls=0,verifyCalls=0,now=1;
 const d=new PlayerDiscovery({mediaBase:'',apiKey:'test',embedIds:approved,now:()=>now,fetcher:async(url,options)=>{
  assert.equal(url.origin,'https://www.googleapis.com');assert.equal(options.method,'GET');
  if(url.pathname==='/youtube/v3/search'){searchCalls++;return response(ids.map(id=>entry(id)));}
  assert.equal(url.pathname,'/youtube/v3/videos');verifyCalls++;
  assert.equal(url.searchParams.get('part'),'status,snippet');
  assert.deepEqual(url.searchParams.get('id').split(','),ids.filter(id=>id!==approved));
  assert.equal(url.searchParams.get('fields'),'items(id,status(embeddable,license),snippet(categoryId))');
  assert.equal(options.redirect,'error');assert.ok(options.signal);
  const status=(id,license='creativeCommon',embeddable=true,categoryId='27')=>({id,status:{embeddable,license},snippet:{categoryId}});
  return response([status(yes),status(standard,'youtube'),status(music,'creativeCommon',true,'10'),
   status(noembed,'creativeCommon',false),status(unknown,'creativeCommon',true,'999'),status(invalid,'creativeCommon','true'),status('OtherVideo1')]);
 }});
 assert.equal(d.framePolicy(),'https://www.youtube-nocookie.com/embed/');
 const result=await d.search(13,'fixture',[]);
 assert.deepEqual(result.youtube.results.filter(r=>r.embedAllowed).map(r=>r.id),[yes,approved]);
 now+=29*60_000;await d.search(14,'different fixture',[]);
 assert.equal(searchCalls,2);assert.equal(verifyCalls,1);
 now+=60_001;
 // Second query remains cached, but its attached permission has expired.
 assert.deepEqual((await d.search(14,'different fixture',[])).youtube.results.filter(r=>r.embedAllowed).map(r=>r.id),[approved]);
 await d.search(14,'new search',[]);assert.equal(verifyCalls,2);
});
test('metadata permission failure, duplicate, malformed and absent records remain link-only',async()=>{
 for(const failure of [
  ()=>{throw Error('offline')},()=>response(null,429),()=>new Response('bad json'),
  ()=>response([{id:'MockVideo01',status:{embeddable:true,license:'creativeCommon'},snippet:{categoryId:'27'}},{id:'MockVideo01',status:{embeddable:false}}]),
  ()=>response([{id:'MockVideo01',status:{embeddable:true,license:'creativeCommon'}}]),
 ]){
  const d=new PlayerDiscovery({apiKey:'test',embedIds:'',mediaBase:'',fetcher:async url=>url.pathname==='/youtube/v3/search'?response([entry('MockVideo01')]):failure()});
  const r=await d.search(1,'fixture',[]);assert.equal(r.youtube.status,'ok');assert.equal(r.youtube.results[0].embedAllowed,undefined);
 }
});
