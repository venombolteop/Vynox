import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Media } from '../dist/media/provider.js';
import { LocalYoutube } from '../dist/media/platforms/youtube.js';
import { PublicYoutubeSearch, publicSearchResults, rankPublicSearch } from '../dist/media/platforms/youtube-public-search.js';

const id = n => String(n).padStart(11, 'V');
const video = (n, title, channel, opts = {}) => ({ videoRenderer: { videoId: id(n), title: { runs: [{ text: title }] },
  ownerText: { simpleText: channel }, lengthText: { simpleText: '3:24' }, ...opts } });
const html = (rows, side = []) => '<script>window["ytInitialData"] = ' + JSON.stringify({
  contents: { twoColumnSearchResultsRenderer: {
    primaryContents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: rows } }] } },
    secondaryContents: side
  } }
}) + '; console.log("must never execute");</script>';
const reply = (rows, opts) => new Response(html(rows), { headers: { 'content-type': 'text/html' }, ...opts });
const cfg = { bin: '/usr/bin/false', ffmpeg: '/usr/bin/ffmpeg', fastSearch: true };
const haseen = [video(1,'TALWIINDER - HASEEN (feat. SIMAR) | NDS | RIPPY | BOWDHITYA (VISUALIZER)','Fan'), video(2,'HASEEN - TALWIINDER, NDS, RIPPY (Official Visualizer)','Talwiinder')];

test('reads only primary song videos, handles JSON escapes, validates metadata, deduplicates and ignores live broadcasts', () => {
  const first = video(1,'Aaya Karo "}"', 'R DYNO', { title: { runs: [{ text: 'Aaya ' }, { text: 'Karo "}"' }] } });
  const rows = [first, first, video(2,'stream','x',{ thumbnailOverlays: [{ thumbnailOverlayTimeStatusRenderer: { style: 'LIVE' } }] }),
    video(3,'upcoming','x',{ upcomingEventData: {} }), video(4,'hour','x',{ lengthText: { simpleText: '1:01:01' } }),
    { shelfRenderer: { contents: [video(5,'shelf','x')] } }, { videoRenderer: { videoId: '../notvalid', title: { simpleText:'invalid' } } }];
  assert.deepEqual(publicSearchResults(html(rows, [video(8,'sidebar','x')])), [{ id:id(1), title:'Aaya Karo "}"', channel:'R DYNO', duration:204 }]);
  assert.equal(publicSearchResults('<script>var ytInitialData={"broken":'), undefined);
});

test('ranks likely official versions, rejects unrelated or unwanted covers, handles Devanagari and explicit live intent', () => {
  assert.equal(rankPublicSearch('Haseen Talwiinder NDS Rippy',publicSearchResults(html(haseen)),5)[0].id,id(2));
  const rows = publicSearchResults(html([
    video(1,'Kya Mujhe Pyar Lyrical Video Song | Woh Lamhe | Pritam | K.K.','T-Series'),
    video(2,'Believer (Acoustic Cover)','Fan'), video(3,'Believer Pinkpop Live','Imagine Dragons'),
    video(4,'Entrectinib as Treatment for NTRK-Positive Solid Tumors','Medical')
  ]));
  assert.equal(rankPublicSearch('क्या मुझे प्यार है KK',rows,5)[0].id,id(1));
  assert.deepEqual(rankPublicSearch('Believer Imagine Dragons',rows,5),[]);
  assert.equal(rankPublicSearch('Believer Imagine Dragons Pinkpop live',rows,5)[0].id,id(3));
  assert.deepEqual(rankPublicSearch('qxzv ntrk 9m7p4w8k2d6r5t',rows,5),[]);
});

test('uses one key-free request for concurrent and cached terms, never shares mutable results', async () => {
  let n=0;
  const search = new PublicYoutubeSearch(async (url, init) => {
    n++;
    assert.equal(url.origin,'https://www.youtube.com');
    assert.equal(url.pathname,'/results');
    assert.equal(url.searchParams.get('search_query'),'Haseen Talwiinder NDS Rippy');
    assert.equal(url.searchParams.has('key'),false);
    assert.equal(init.credentials,'omit');
    assert.equal(init.redirect,'error');
    return reply(haseen);
  });
  const [a,b] = await Promise.all([search.search('Haseen Talwiinder NDS Rippy',1), search.search('Haseen Talwiinder NDS Rippy',5)]);
  a[0].title = 'changed';
  assert.equal(b.length,2);
  const c = await search.search('Haseen Talwiinder NDS Rippy',1);
  assert.match(c[0].title,/Official Visualizer/);
  assert.equal(n,1);
});

test('honors Retry-After and distinguishes a low-confidence match from a transport failure', async () => {
  let n=0, now=10;
  const search = new PublicYoutubeSearch(async () => ++n === 1
    ? new Response(null,{status:429, headers:{'retry-after':'120'}})
    : reply([video(3,'Unrelated result','Other')]), undefined, () => now);
  assert.equal(await search.search('Haseen Talwiinder',5),undefined);
  now+=119_000;
  assert.equal(await search.search('Other query',5),undefined);
  assert.equal(n,1);
  now+=1_000;
  assert.deepEqual(await search.search('Other query',5),[]);
  assert.equal(n,2);
});

test('enforces deadline and rejects oversized decoded responses', async () => {
  const timeout = new PublicYoutubeSearch(async (_url,{signal}) => {
    await new Promise(resolve => {
      const timer=setTimeout(resolve,250);
      signal.addEventListener('abort',() => { clearTimeout(timer); resolve(); },{once:true});
    });
    assert.equal(signal.aborted,true);
    throw signal.reason;
  },undefined,Date.now,15);
  assert.equal(await timeout.search('Haseen',5),undefined);
  const huge = new PublicYoutubeSearch(async () => new Response('x'.repeat(4*1024*1024+1),{ headers:{'content-type':'text/html'} }));
  assert.equal(await huge.search('Haseen',5),undefined);
});

test('local mode uses ranked web results; API-first mode never fetches the page on API success', async () => {
  const local = new Media({ffmpeg:cfg.ffmpeg,localYoutube:cfg},async url => {
    assert.equal(new URL(url).pathname,'/results');
    return reply(haseen);
  });
  const tracks = await local.search('Haseen Talwiinder NDS Rippy');
  assert.equal(tracks[0].id,id(2));
  assert.equal(tracks[0].seconds,204);
  assert.equal(tracks[0].artist,'Talwiinder');
  let calls=0;
  const api = new Media({ffmpeg:cfg.ffmpeg,mediaBase:'http://127.0.0.1:3200',fallbackYoutube:cfg},async url => {
    calls++;
    assert.equal(new URL(url).hostname,'127.0.0.1');
    return Response.json({results:[{id:id(3),title:'Haseen'}]});
  });
  assert.equal((await api.search('Haseen'))[0].id,id(3));
  assert.equal(calls,1);
});

test('auto API outage uses fast local search and marks downloads for the local backend; direct links bypass fast search', async () => {
  const routes=[];
  const api = new Media({ffmpeg:cfg.ffmpeg,mediaBase:'http://127.0.0.1:3200',fallbackYoutube:cfg},async url => {
    const u = new URL(url);
    routes.push(u.hostname);
    return u.hostname === '127.0.0.1' ? new Response(null,{status:503}) : reply(haseen);
  });
  const tracks = await api.search('Haseen Talwiinder NDS Rippy');
  assert.equal(tracks[0].youtubeBackend,'local');
  assert.deepEqual(routes,['127.0.0.1','www.youtube.com']);
  const local = new Media({ffmpeg:cfg.ffmpeg,localYoutube:cfg},async () => assert.fail('direct link called web search'));
  await assert.rejects(local.search('https://www.youtube.com/watch?v='+id(1)));
});

test('configured cookie or proxy file suppresses the direct search, even after a cached public result', async t => {
  const dir=await mkdtemp(join(tmpdir(),'vm-public-search-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const proxyFile=join(dir,'proxy.txt');
  await writeFile(proxyFile,'',{mode:0o600});
  let n=0;
  const local=new LocalYoutube({...cfg,proxyFile},undefined,async () => {n++;return reply(haseen);});
  assert.equal((await local.search('Haseen Talwiinder',5)).length,2);
  await writeFile(proxyFile,'invalid private config');
  await assert.rejects(local.search('Haseen Talwiinder',5),/proxy/);
  assert.equal(n,1);
});

test('falls back to the real yt-dlp wrapper on unavailable HTML, but filters unmatched downloader rows', async t => {
  const dir = await mkdtemp(join(tmpdir(),'vm-fast-fallback-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const bin = join(dir,'yt-dlp');
  const marker=join(dir,'ran');
  await writeFile(bin, '#!/bin/sh\nprintf 1 >> ' + JSON.stringify(marker) +
    '\nprintf \'%s\\n\' ' + "'" + JSON.stringify({entries:[
      {id:id(3),title:'Medical NTRK video',duration:180},
      {id:id(2),title:'Haseen Talwiinder (Official Visualizer)',duration:200,uploader:'Talwiinder'}
    ]}) + "'\n", {mode:0o700});
  const { readFile } = await import('node:fs/promises');
  let webCalls=0;
  const local = new LocalYoutube({...cfg,bin},undefined,async () => {
    webCalls++; return new Response(null,{status:503});
  });
  assert.deepEqual((await local.search('Haseen Talwiinder',5)).map(row => row.id),[id(2)]);
  assert.deepEqual(await local.search('qxzv ntrk 9m7p4w8k2d6r5t',5),[]);
  assert.equal(webCalls,1);
  assert.equal(await readFile(marker,'utf8'),'11');
  const weak = new LocalYoutube({...cfg,bin},undefined,async () => reply([video(5,'Wrong track','Other')]));
  assert.deepEqual(await weak.search('Haseen Talwiinder',5),[]);
  assert.equal(await readFile(marker,'utf8'),'11');
});
