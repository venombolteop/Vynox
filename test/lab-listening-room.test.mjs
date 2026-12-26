import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHmac} from 'node:crypto';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateInitData,ListeningRooms,makeRoomServer,listeningConfig} from '../dist/modules/lab/listening-room.js';
const bot='123:fake-test-token';
const now=1700000000000;
function signed(room,user,auth=now,extra={}){
 const params=new URLSearchParams({auth_date:String(Math.floor(auth/1000)),start_param:room,user:JSON.stringify({id:user}),...extra});
 const check=[...params].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>k+'='+v).join('\n');
 params.set('hash',createHmac('sha256',createHmac('sha256','WebAppData').update(bot).digest()).update(check).digest('hex'));
 return params.toString();
}
test('initData validation rejects forged user, duplicate fields and expired date',()=>{
 const room='abcd'.repeat(8),data=signed(room,5);
 assert.deepEqual(validateInitData(data,bot,now),{room,user:5});
 assert.equal(validateInitData(data.replace('%225%22','%229%22')+'&user=x',bot,now),undefined);
 const p=new URLSearchParams(data);p.set('user','{"id":9}');assert.equal(validateInitData(p.toString(),bot,now),undefined);
 assert.equal(validateInitData(signed(room,5,now-3601000),bot,now),undefined);
 assert.equal(validateInitData(data,'wrong-token',now),undefined);
 assert.equal(listeningConfig({VM_LISTEN_URL:'http://x.com'}),undefined);
 assert.deepEqual(listeningConfig({VM_LISTEN_URL:'https://listen.example.com'}),{origin:'https://listen.example.com',port:8787,app:undefined});
});
test('real loopback HTTP server enforces authenticated membership, synced host controls and reactions',async()=>{
 const root=await mkdtemp(join(tmpdir(),'listening-room-')),file=join(root,'fixture.mp3');
 await writeFile(file,'authorized local fixture');
 let time=now;const rooms=new ListeningRooms(join(root,'media'),()=>time);
 const r=rooms.open(-100,5,'Test',30,file);
 const server=makeRoomServer({rooms,botToken:bot,origin:'https://listen.example.com',member:async(chat,user)=>chat===-100&&[5,6].includes(user),now:()=>time});
 try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port;
  const req=(path,user,body)=>fetch(url+path,{method:body?'POST':'GET',headers:{...(user?{authorization:'TMA '+signed(r.token,user,time)}:{}),...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  assert.equal((await fetch(url+'/')).status,200);
  assert.equal((await req('/api/media')).status,401);
  assert.equal((await req('/api/media',99)).status,403);
  assert.equal((await req('/api/media',5)).status,200);
  assert.equal((await req('/api/control',6,{action:'play'})).status,403);
  assert.equal((await req('/api/control',5,{action:'play'})).status,200);
  time+=6500;
  let state=await (await req('/api/state',6)).json();
  assert.equal(state.position,6.5);assert.equal(state.playing,true);
  assert.equal((await req('/api/react',6,{emoji:'🔥'})).status,200);
  assert.equal((await req('/api/react',6,{emoji:'🔥'})).status,403);
  assert.equal((await req('/api/react',5,{emoji:'🔥'})).status,200);
  state=await(await req('/api/state',6)).json();assert.deepEqual(state.most,{at:5,count:2});
  assert.equal((await req('/api/control',5,{action:'pause'})).status,200);
  time+=10000;state=await(await req('/api/state',6)).json();assert.equal(state.position,6.5);assert.equal(state.playing,false);
  assert.equal(rooms.closeRoom(-100,6),false);assert.equal(rooms.closeRoom(-100,5),true);
  assert.equal((await req('/api/state',6)).status,404);
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));rooms.close();await rm(root,{recursive:true,force:true});}
});

test('all six lab features have discoverable detail guides',async()=>{
 const {helpForInput}=await import('../dist/ui/menus.js');
 const context={assistantOnline:true,mediaConfigured:false,owner:false,inGroup:true};
 for(const cmd of ['remix','visualizer','beatdrop','capsule','mashup','room']){
   const guide=helpForInput({},context,cmd,'a1b2c3d4e5f67890');
   assert.match(guide,/Permissions/);assert.match(guide,/Back to Topic/);
 }
});
