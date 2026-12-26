import test from 'node:test';
import assert from 'node:assert/strict';
import {PrivateSources} from '../dist/modules/lab/private-sources.js';

const sid='a'.repeat(48),next='b'.repeat(48);
const config={VM_LISTEN_PRIVATE_ENABLED:'1'};
const denied={available:false,optedIn:false,links:[]};
const ready={available:true,optedIn:false,links:[]};

test('private category is available by default but consent is not; explicit disable and invalid operator values fail closed',()=>{
 for(const env of [{},{VM_LISTEN_PRIVATE_ENABLED:undefined},config]){
  const p=new PrivateSources(env);assert.deepEqual(p.status(1234,sid),ready);assert.equal(p.consented(1234,()=>true),false);
  assert.throws(()=>p.optIn(1234,sid,false),/Explicit/);
 }
 for(const env of [{VM_LISTEN_PRIVATE_ENABLED:''},{VM_LISTEN_PRIVATE_ENABLED:'true'},{VM_LISTEN_PRIVATE_ENABLED:'false'},{VM_LISTEN_PRIVATE_ENABLED:'0'},{VM_LISTEN_PRIVATE_ENABLED:' 1'},{VM_LISTEN_PRIVATE_ENABLED:'2'}]){
  const p=new PrivateSources(env);assert.deepEqual(p.status(1234,sid),denied);assert.throws(()=>p.optIn(1234,sid,true),/unavailable/);
 }
 const p=new PrivateSources({...config,VM_LISTEN_PRIVATE_LINKS:'[{"label":"Sample","url":"https://example.com/"}]'});
 assert.deepEqual(p.optIn(1234,sid,true),{...ready,optedIn:true});
});
test('each authenticated user independently opts in using explicit confirmation and valid session',()=>{
 const p=new PrivateSources(config);
 assert.deepEqual(p.status(1234,sid),ready);
 for(const [uid,token] of [[0,sid],[1234,'bad'],[1234,'A'.repeat(48)],[NaN,sid]]){
  assert.deepEqual(p.status(uid,token),denied);assert.throws(()=>p.optIn(uid,token,true),/unavailable/);
 }
 for(const value of [undefined,false,'true',1,{}])assert.throws(()=>p.optIn(1234,sid,value),/Explicit/);
 assert.deepEqual(p.optIn(1234,sid,true),{...ready,optedIn:true});
 assert.deepEqual(p.status(99,next),ready);
 assert.equal(p.consented(99,()=>true),false);
 p.optIn(99,next,true);
 p.optOut(99,next);assert.equal(p.status(1234,sid).optedIn,true);
 assert.equal(p.consented(1234,(uid,token)=>uid===1234&&token===sid),true);
});
test('new session, opt-out, invalidation and restart do not retain consent',()=>{
 const p=new PrivateSources(config);p.optIn(1234,sid,true);
 assert.deepEqual(p.status(1234,next),ready);
 assert.equal(p.status(1234,sid).optedIn,false);
 p.optIn(1234,next,true);p.invalidate(99);assert.equal(p.status(1234,next).optedIn,true);
 p.invalidate(1234,sid);assert.equal(p.status(1234,next).optedIn,true);
 assert.equal(p.optOut(1234,next).optedIn,false);
 p.optIn(1234,next,true);p.invalidate(1234,next);assert.equal(p.status(1234,next).optedIn,false);
 p.optIn(1234,next,true);p.invalidate(1234);assert.equal(p.status(1234,next).optedIn,false);
 assert.equal(new PrivateSources(config).status(1234,next).optedIn,false);
});
test('consent becomes invalid with main session loss or after one hour',()=>{
 let now=0;const p=new PrivateSources(config,()=>now);
 p.optIn(1,sid,true);assert.equal(p.consented(1,()=>false),false);
 assert.equal(p.status(1,sid).optedIn,false);
 p.optIn(1,sid,true);now+=60*60_000;
 assert.equal(p.consented(1,()=>true),false);assert.deepEqual(p.status(1,sid),ready);
});
test('consent storage is bounded and expired entries release capacity',()=>{
 let now=0;const p=new PrivateSources(config,()=>now);
 for(let user=1;user<=4096;user++)p.optIn(user,sid,true);
 assert.throws(()=>p.optIn(4097,next,true),/Too many/);
 p.optIn(1,next,true);p.optOut(1,next);p.optIn(4097,next,true);
 now+=60*60_000;p.optIn(4098,next,true);
 assert.equal(p.status(4098,next).optedIn,true);
});
