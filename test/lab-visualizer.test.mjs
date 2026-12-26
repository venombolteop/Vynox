import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runTool } from '../dist/modules/lab/jobs.js';
import { makeVisualizer } from '../dist/modules/lab/visualizer.js';
test('visualizer renders a real 15s vertical MP4 with audio and waveform using local fixture', async () => {
  const dir=await mkdtemp(join(tmpdir(),'vynox-vis-'));
  try {
    const signal=AbortSignal.timeout(120_000);
    const input=join(dir,'fixture.wav'),output=join(dir,'out.mp4');
    await runTool('/usr/bin/ffmpeg',['-v','error','-f','lavfi','-i','anoisesrc=d=2:a=0.1','-y',input],signal);
    await makeVisualizer('/usr/bin/ffmpeg',input,dir,output,{title:"Test: quote ' %",dedication:'Friend',username:'vynox_bot'},signal);
    const probe=JSON.parse(await runTool('/usr/bin/ffprobe',['-v','error','-show_streams','-show_format','-of','json',output],signal));
    const video=probe.streams.find(s=>s.codec_type==='video');
    assert.equal(video.width,720);assert.equal(video.height,1280);
    assert.ok(probe.streams.some(s=>s.codec_type==='audio'));
    assert.ok(Math.abs(Number(probe.format.duration)-15)<0.2);
  } finally {await rm(dir,{recursive:true,force:true})}
});
