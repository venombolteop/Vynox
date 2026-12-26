import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {matchTracks,mixStems} from '../dist/modules/lab/mashup.js';
import {runTool} from '../dist/modules/lab/jobs.js';
const a={bpm:100,phase:.1,tempoConfidence:.6,key:0,mode:'major',keyConfidence:.5};
test('matching handles tempo, octave ambiguity, phase, pitch and poor pairs',()=>{
 const plan=matchTracks(a,{...a,bpm:110,phase:.3,key:2});
 assert.equal(plan.tempo,1.1);assert.equal(plan.pitch,2);assert.ok(plan.offset>.2);assert.deepEqual(plan.warnings,[]);
 assert.equal(matchTracks(a,{...a,bpm:190}).tempo,.95);
 const poor=matchTracks(a,{...a,bpm:135,key:6,mode:'minor'});
 assert.equal(poor.tempo,1);assert.equal(poor.pitch,0);assert.equal(poor.warnings.length,2);
 assert.equal(matchTracks({...a,tempoConfidence:0,keyConfidence:0},a).warnings.length,2);
});
test('FFmpeg real stem mix applies tempo and pitch safely to local nonmusical fixtures',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'mashup-'));
 try{
  const a=join(dir,'a.wav'),b=join(dir,'b.wav'),out=join(dir,'mashup.mp3'),signal=AbortSignal.timeout(20000);
  for(const file of [a,b])await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','anoisesrc=d=4:a=.1','-y',file],signal);
  await mixStems('/usr/bin/ffmpeg',a,b,out,{tempo:1.1,pitch:2,offset:.2,warnings:[]},signal);
  assert.ok((await stat(out)).size>2000);
 }finally{await rm(dir,{recursive:true,force:true})}
});
test('local PCM analysis estimates tempo of synthetic nonmusical pulse train',async(t)=>{
 const dir=await mkdtemp(join(tmpdir(),'mashup-analysis-'));
 try{
  const path=join(dir,'pulse.wav'),signal=AbortSignal.timeout(30000);
  const python='/usr/bin/python3';
  await runTool(python,['-c','import wave,struct,sys\nr=22050\nwith wave.open(sys.argv[1],"wb") as f:\n f.setparams((1,2,r,0,"NONE","not compressed")); f.writeframes(b"".join(struct.pack("<h",10000 if k%(r//2)<80 else 0) for k in range(r*10)))',path],signal);
  // Use the CI host's Python via PATH; NumPy is required for this optional local feature.
  try { await runTool('python3',['-c','import numpy'],signal); } catch { t.skip('NumPy not installed for optional analysis'); return; }
  const result=JSON.parse(await runTool('python3',['scripts/mashup-analysis.py',path],signal));
  assert.ok(result.tempoConfidence>.15);
  assert.ok(Math.abs(result.bpm-120)<5 || Math.abs(result.bpm-60)<3);
 }finally{await rm(dir,{recursive:true,force:true})}
});

test('optional AI advice stays off by default and sends only match metrics to configured endpoint',async()=>{
 const {optionalMatchAdvice}=await import('../dist/modules/lab/ai-advice.js');
 const config={AI_BASE_URL:'http://127.0.0.1:8888/v1',AI_MODEL:'local'};
 let count=0;
 const request=async(url,opts)=>{count++;assert.equal(String(url),'http://127.0.0.1:8888/v1/chat/completions');
 const body=JSON.parse(opts.body);assert.equal(body.model,'local');assert.match(body.messages[1].content,/tempo/);
 return new Response(JSON.stringify({choices:[{message:{content:'Try a closer tempo.'}}]}))};
 const match={tempo:1,pitch:0,offset:0,warnings:['Poor match']};
 assert.equal(await optionalMatchAdvice(match,AbortSignal.timeout(5000),config,request),undefined);
 assert.equal(count,0);
 assert.equal(await optionalMatchAdvice(match,AbortSignal.timeout(5000),{...config,VM_MASHUP_AI_ADVICE:'1'},request),'Try a closer tempo.');
 assert.equal(count,1);
});
