import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {BeatDrop,renderBeatDrop} from '../dist/modules/lab/beatdrop.js';
import {runTool} from '../dist/modules/lab/jobs.js';
const base={chat:1,actor:1,message:2,document:'123',seconds:8,title:'Noise'};
test('private library and score/streak persistence, atomic first winner, host blocked, expiry',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'beatdrop-'));
  const db=join(dir,'state.sqlite');
  let now=100;
  try{
    let game=new BeatDrop(db,()=>now);
    game.add(base,'Noise!');
    assert.equal(game.pick(1).answer,'Noise!');
    assert.equal(game.pick(2),undefined);
    let r=game.start(-100,1,base,'Noise!');
    assert.throws(()=>game.start(-100,1,base,'Noise'),/already active/);
    game.ready(-100,r,8,()=>{});
    assert.equal(game.guess(-100,1,'noise'),undefined);
    assert.equal(game.guess(-100,2,'noise').wins,1);
    assert.equal(game.guess(-100,3,'noise'),undefined);
    r=game.start(-100,1,base,'Noise!');
    game.ready(-100,r,9,()=>{});
    assert.equal(game.guess(-100,2,'NOISE!!').streak,2);
    r=game.start(-100,1,base,'Noise!');
    game.ready(-100,r,10,()=>{});
    assert.equal(game.guess(-100,3,'noise').streak,1);
    r=game.start(-100,1,base,'Noise!');
    game.ready(-100,r,11,()=>{});now+=31000;
    assert.equal(game.guess(-100,3,'noise'),undefined);
    game.close();game=new BeatDrop(db,()=>now);
    assert.deepEqual(game.board(-100),[{user:2,wins:2,streak:0,best:2},{user:3,wins:1,streak:1,best:1}]);
    assert.equal(game.pick(1).source.document,'123');
    game.clear(1);assert.equal(game.pick(1),undefined);game.close();
  }finally{await rm(dir,{recursive:true,force:true})}
});
test('real FFmpeg produces 3-second title-free voice clip',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'beatdrop-clip-'));
  try{
    const input=join(dir,'fixture.wav'),out=join(dir,'clip.ogg'),signal=AbortSignal.timeout(15000);
    await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','anoisesrc=d=8:a=.1','-y',input],signal);
    await renderBeatDrop('/usr/bin/ffmpeg',input,out,8,signal);
    const p=JSON.parse(await runTool('/usr/bin/ffprobe',['-v','error','-show_format','-show_streams','-of','json',out],signal));
    assert.ok(Math.abs(Number(p.format.duration)-3)<.1);
    assert.equal(p.streams[0].codec_name,'opus');
    assert.equal(p.format.tags?.title,undefined);
  }finally{await rm(dir,{recursive:true,force:true})}
});
