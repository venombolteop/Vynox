import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MovieBoxTranscoder, injectManifestPrefix, parseQualities } from '../dist/modules/lab/moviebox-transcode.js';

const MPD = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" mediaPresentationDuration="PT12S">
<Period id="0">
<AdaptationSet contentType="video">
<Representation id="2" codecs="hev1.1.6.L90.90" bandwidth="500000" width="1152" height="480">
<SegmentTemplate timescale="12800" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="64000"/><S d="64000"/></SegmentTimeline>
</SegmentTemplate>
</Representation>
</AdaptationSet>
<AdaptationSet contentType="audio">
<Representation id="3" codecs="mp4a.40.2" bandwidth="128000">
<SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1">
<SegmentTimeline><S t="0" d="96000"/><S d="96000"/></SegmentTimeline>
</SegmentTemplate>
</Representation>
</AdaptationSet>
</Period></MPD>`;

test('parseQualities extracts video and audio renditions', () => {
  const qualities = parseQualities(MPD);
  assert.deepEqual(qualities.map(q => [q.height, q.bitrate, q.codecs]), [
    [480, 500, 'hev1.1.6.L90.90'],
  ]);
});

test('injectManifestPrefix emits XML-safe proxy paths and preserves dash.js tokens', () => {
  const { out, templates } = injectManifestPrefix(MPD, '/api/moviebox/s/abc/');
  assert.equal(templates, 4);
  assert.ok(out.includes('initialization="/api/moviebox/s/abc/init-stream$RepresentationID$.m4s"'));
  assert.ok(out.includes('media="/api/moviebox/s/abc/chunk-stream$RepresentationID$-$Number%05d$.m4s"'));
  assert.ok(!/initialization="[^"]*&[^a]/.test(out));
});

test('MovieBoxTranscoder serves cached local manifest and segments with Range', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vynox-mb-transcode-'));
  try {
    const transcoder = new MovieBoxTranscoder({ stateDir: dir, fetcher: async () => { throw new Error('no network'); } });
    const key = 'a'.repeat(24);
    const target = join(dir, 'moviebox-transcode', key);
    mkdirSync(target, { recursive: true });
    const mpd = `<MPD><Period><AdaptationSet><Representation id="0" codecs="avc1.4d401e"><SegmentTemplate initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s"/></Representation></AdaptationSet></Period></MPD>`;
    writeFileSync(join(target, 'manifest.mpd'), mpd);
    writeFileSync(join(target, 'chunk-stream0-00001.m4s'), Buffer.from('0123456789'));
    writeFileSync(join(target, 'state.json'), JSON.stringify({ key, state: 'ready', progress: 1, total: 1, duration: 12,
      qualities: [{ id: 0, height: 480, bitrate: 600, codecs: 'avc1.4d401e', label: '480p · 600 kbps' }] }));
    assert.equal(transcoder.status(key)?.state, 'ready');
    assert.equal(transcoder.localManifest(key), mpd);
    assert.equal(transcoder.localSegment(key, 'chunk-stream0-00001.m4s').toString(), '0123456789');
    assert.equal(transcoder.localSegment(key, '../state.json'), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
