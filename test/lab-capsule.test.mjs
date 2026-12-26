import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,writeFile,access} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Capsules,capsuleDate} from '../dist/modules/lab/capsule.js';
test('explicit offset date validates calendar and future range',()=>{
 const now=Date.parse('2026-12-26T00:00:00Z');
 assert.equal(capsuleDate('2027-01-01T09:00+05:30',now),Date.parse('2027-01-01T03:30Z'));
 assert.throws(()=>capsuleDate('2027-02-30T09:00Z',now),/calendar/);
 assert.throws(()=>capsuleDate('2027-01-01T09:00',now),/timezone/);
 assert.throws(()=>capsuleDate('2026-12-25T09:00Z',now),/one year/);
});
test('persistent capsule survives restart with own chat, stable random ID, retry and cancel',async()=>{
 const root=await mkdtemp(join(tmpdir(),'capsule-')),dir=join(root,'media'),db=join(root,'state.sqlite'),input=join(root,'fixture');
 const source={actor:3,chat:-100,title:'Authorized audio'};
 let now=1000,attempts=[];
 const deliver=async(row,file)=>{await access(file);attempts.push(row);if(attempts.length===1)throw Error('offline')};
 try{
  await writeFile(input,'local fixture');
  let caps=new Capsules(dir,db,deliver,()=>now);
  const id=caps.add(source,11,2000,'hello',input);
  assert.equal(caps.cancel(-100,4,id),false);
  assert.equal(caps.cancel(-120,3,id),false);
  await caps.tick();assert.equal(attempts.length,0);
  await caps.close();
  caps=new Capsules(dir,db,deliver,()=>now);
  now=2000;await caps.tick();assert.equal(attempts.length,1);
  assert.equal(caps.list(-100,3)[0].status,'pending');
  await caps.close();
  now=35000;caps=new Capsules(dir,db,deliver,()=>now);
  await caps.tick();assert.equal(attempts.length,2);assert.equal(attempts[0].random,attempts[1].random);
  assert.equal(attempts[1].topic,11);assert.equal(attempts[1].note,'hello');assert.deepEqual(caps.list(-100,3),[]);
  await assert.rejects(access(join(dir,id+'.mp3')));
  const cancel=caps.add(source,0,now+1000,'cancel',input);
  assert.equal(caps.cancel(-100,3,cancel),true);await assert.rejects(access(join(dir,cancel+'.mp3')));
  await caps.close();
 }finally{await rm(root,{recursive:true,force:true})}
});
