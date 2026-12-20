import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Media } from '../dist/media/provider.js';
import { decoderArgs, decoderSeconds } from '../dist/media/ffmpeg-stream.js';
import { isPlaybackFile } from '../dist/voice/frame-pump.js';
import { seekSeconds } from '../dist/modules/music/access.js';
import { audioDownloadMaxBytes, videoDownloadMaxBytes, playbackMaxSeconds } from '../dist/media/limits.js';

test('search, direct links and playlists admit 3 hours and exclude tracks above it', async () => {
  const t = {id: 'abcdefghijk', title: 'Long music', duration: 10800};
  const tooLong = { ...t, id: 'abcdefghijx', duration: 10801 };
  const m = new Media({ffmpeg:'/usr/bin/ffmpeg',mediaBase:'http://127.0.0.1:3200'}, async (url, init) => {
    if (url.pathname.endsWith('/resolve')) return Response.json(JSON.parse(init.body).url.endsWith('x') ? tooLong : t);
    return Response.json(url.pathname.endsWith('/search') ? {results:[t,tooLong]} : {videos:[t,tooLong]});
  });
  assert.equal((await m.playRequest('Long music')).tracks[0].seconds, 10800);
  assert.deepEqual((await m.videoCandidates('Long music')).tracks.map(t => t.seconds), [10800]);
  assert.deepEqual(await m.search('https://youtu.be/abcdefghijx'), []);
  assert.equal((await m.playRequest('https://youtu.be/abcdefghijk')).tracks[0].seconds, 10800);
  assert.deepEqual((await m.playlist('Playlist123')).map(t => t.seconds), [10800]);
});

test('long audio and video prepare beyond 12 minutes and pass the worker with a late seek', async t => {
  const d = await mkdtemp(join(tmpdir(), 'vynox-long-test-'));
  t.after(() => rm(d, { recursive: true, force: true }));
  const ffmpeg = join(d, 'ffmpeg');
  // Use a deterministic probe rather than transferring three hours of fixture video.
  await writeFile(join(d, 'ffprobe'), '#!/bin/sh\nprintf "%s" \'{"streams":[{"codec_type":"audio","duration":"10800"},{"codec_type":"video","width":854,"height":480}]}\'\n', {mode:0o700});
  for (const video of [false, true]) {
    const requests = [];
    const m = new Media({ffmpeg, mediaBase:'http://127.0.0.1:3200'}, async (url, init) => {
      const body = JSON.parse(init.body); requests.push(body);
      assert.equal(body.type, video ? 'video' : 'audio');
      if (video) assert.equal(body.height, 480);
      // This validates header admission without allocating a large payload.
      return new Response(new Uint8Array([1,2,3]), {headers:{'content-length':String(80 * 1024 ** 2)}});
    });
    const track = {source:'api',id:'abcdefghijk',title:'Long music',seconds:playbackMaxSeconds,video};
    const offset = seekSeconds('2:59:30');
    assert.equal(offset, 10770);
    assert.equal(seekSeconds('10770'), offset);
    const ready = await m.audio(track, offset);
    try {
      assert.equal(ready.seconds, 30);
      const data = {generation:1, offset, path:ready.path, decoder:ready.decoder, video:ready.video};
      assert.equal(isPlaybackFile(data), true);
      assert.equal(isPlaybackFile({...data, offset:10800}), false);
      assert.equal(isPlaybackFile({...data, decoder:{...ready.decoder,duration:10801}}), false);
      assert.equal(decoderSeconds(data), 30);
      const args = decoderArgs(data, video ? 'video' : 'audio');
      assert.equal(args[args.indexOf('-ss') + 1], '10770');
      assert.equal(args[args.indexOf('-t') + 1], '30');
    } finally { await ready.dispose(); }
    await assert.rejects(m.audio(track, 10800), /Invalid playback position/);
    await assert.rejects(m.audio({ ...track, seconds: 10801 }), /limited to 3 hours/);
    assert.equal(requests.length, 1);
  }
});

test('long-playback downloads still reject oversized audio/video before decoding', async () => {
  for (const video of [false, true]) {
    const cap = video ? videoDownloadMaxBytes : audioDownloadMaxBytes;
    const m = new Media({ffmpeg:'/usr/bin/ffmpeg',mediaBase:'http://127.0.0.1:3200'}, async () =>
      new Response('oversize fixture', {headers:{'content-length':String(cap + 1)}}));
    await assert.rejects(m.audio({source:'api',id:'abcdefghijk',title:'Long music',seconds:10800,video}), /size limit/);
  }
});
