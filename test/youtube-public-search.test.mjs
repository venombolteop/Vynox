import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { config } from '../dist/config/env.js';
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
    video(3,'upcoming','x',{ upcomingEventData: {} }), video(4,'hour','x',{ lengthText: { simpleText: '3:00:00' } }),
    video(9,'over the cap','x',{ lengthText: { simpleText: '3:00:01' } }),
    { shelfRenderer: { contents: [video(5,'shelf','x')] } }, { videoRenderer: { videoId: '../notvalid', title: { simpleText:'invalid' } } }];
  assert.deepEqual(publicSearchResults(html(rows, [video(8,'sidebar','x')])), [{ id:id(1), title:'Aaya Karo "}"', channel:'R DYNO', duration:204 }, { id:id(4), title:'hour', channel:'x', duration:10800 }]);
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

test('local mode uses ranked web results when downloader fails; API-first skips the page on success', async () => {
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

async function fixtureDownloader(t, command) {
  const dir = await mkdtemp(join(tmpdir(), 'vm-fallback-order-'));
  t.after(() => rm(dir, { recursive:true, force:true }));
  const bin = join(dir, 'yt-dlp'), marker = join(dir, 'ran');
  await writeFile(bin, '#!/bin/sh\nprintf 1 >> ' + JSON.stringify(marker) + '\n' + command + '\n', { mode:0o700 });
  return { bin, marker, dir };
}
const metadata = entries => "printf '%s\\n' '" + JSON.stringify({ entries }) + "'";

test('usable yt-dlp rows end the search before public web, and auto begins with API', async t => {
  const { bin, marker } = await fixtureDownloader(t,metadata([{ id:id(4), title:'Haseen by yt-dlp',duration:183 }]));
  const routes=[];
  const media = new Media({ffmpeg:cfg.ffmpeg,mediaBase:'http://127.0.0.1:3200',fallbackYoutube:{...cfg,bin}},async url => {
    const host=new URL(url).hostname;
    routes.push(host);
    assert.equal(host,'127.0.0.1');
    await assert.rejects(readFile(marker),{code:'ENOENT'});
    return new Response(null,{status:503});
  });
  const [track] = await media.search('Haseen Talwiinder');
  assert.equal(track.id,id(4));
  assert.equal(track.youtubeBackend,'local');
  assert.equal(await readFile(marker,'utf8'),'1');
  assert.deepEqual(routes,['127.0.0.1']);
});

test('empty API and only unplayable yt-dlp rows trigger public web in that order', async t => {
  const {bin,marker} = await fixtureDownloader(t,metadata([{id:id(4),title:'Private video',availability:'private',duration:183}]));
  const routes=[];
  const media=new Media({ffmpeg:cfg.ffmpeg,mediaBase:'http://127.0.0.1:3200',fallbackYoutube:{...cfg,bin}},async url => {
    const host=new URL(url).hostname; routes.push(host);
    if(host === '127.0.0.1') return Response.json({results:[]});
    assert.equal(await readFile(marker,'utf8'),'1');
    return reply(haseen);
  });
  const [track]=await media.search('Haseen Talwiinder NDS Rippy');
  assert.equal(track.id,id(2));
  assert.equal(track.youtubeBackend,'local');
  assert.deepEqual(routes,['127.0.0.1','www.youtube.com']);
});

test('rate limits never trigger a new access path and weak web matches preserve the original failure', async t => {
  const rated=await fixtureDownloader(t,"echo 'HTTP Error 429' >&2; exit 1");
  const local=new LocalYoutube({...cfg,bin:rated.bin},undefined,async () => assert.fail('rate limited'));
  await assert.rejects(local.search('Haseen',5),{reason:'rate',webSearch:'not-eligible'});
  assert.equal(await readFile(rated.marker,'utf8'),'1');
  const timed=await fixtureDownloader(t,"echo 'request timed out' >&2; exit 1");
  let called=false;
  const weak=new LocalYoutube({...cfg,bin:timed.bin},undefined,async () => {
    called=true; return reply([video(1,'Wrong result','Random')]);
  });
  await assert.rejects(weak.search('Haseen',5),{reason:'timeout',webSearch:'no-match'});
  assert.equal(called,true);
});

test('real config enables last fallback by default and preserves explicit opt-out',async t => {
  const {dir}=await fixtureDownloader(t,metadata([]));
  const env={VM_API_ID:'1',VM_API_HASH:'b'.repeat(32),VM_MEDIA_MODE:'local',VM_STATE_DIR:dir};
  assert.equal(config(env).localYoutube.fastSearch,true);
  const {mkdir}=await import('node:fs/promises');
  await mkdir(join(dir,'youtube'),{recursive:true});
  await writeFile(join(dir,'youtube','settings.json'),JSON.stringify({fastSearch:false}),{mode:0o600});
  assert.equal(config(env).localYoutube.fastSearch,false);
  const local=new LocalYoutube({...cfg,fastSearch:false,bin:'/usr/bin/false'},undefined,async () => assert.fail('opted out'));
  await assert.rejects(local.search('Haseen',5));
});

test('with a cookie file, guest fallback stays anonymous and only owner previews retry signed in', async t => {
  const {bin,dir} = await fixtureDownloader(t,metadata([]));
  const cookieFile=join(dir,'cookies.txt');
  await writeFile(cookieFile,[
    '# Netscape HTTP Cookie File',
    '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t0\tSYNTHETIC_OK\ttest-only',
    '.google.com\tTRUE\t/\tTRUE\t0\tOTHER_ORIGIN\tnever',
    '.youtube.com\tTRUE\t/watch\tTRUE\t0\tWRONG_PATH\tnever',
    '.youtube.com\tTRUE\t/\tTRUE\t1\tEXPIRED\tnever',
    '.youtube.com\tTRUE\t/\tTRUE\t0\tINVALID\tone; two'
  ].join('\n'),{mode:0o600});
  const calls=[];
  const media=new Media({ffmpeg:cfg.ffmpeg,localYoutube:{...cfg,bin,cookieFile,fastSearchCookies:true}},async (url,init) => {
    const target = new URL(url);
    assert.equal(target.origin,'https://www.youtube.com');
    assert.equal(target.pathname,'/results');
    assert.equal(init.redirect,'error');
    assert.equal(init.cache,'no-store');
    const cookie = new Headers(init.headers).get('cookie');
    calls.push(cookie);
    if(cookie) assert.equal(cookie,'SYNTHETIC_OK=test-only');
    return reply(cookie ? haseen : [video(8,'Other results','Another channel')]);
  });
  const [publicResult, privateResult] = await Promise.all([
    media.search('Haseen Talwiinder NDS Rippy'),
    media.search('Haseen Talwiinder NDS Rippy',5,true)
  ]);
  assert.deepEqual(publicResult,[]);
  assert.equal(privateResult[0].id,id(2));
  assert.deepEqual(await media.search('Haseen Talwiinder NDS Rippy'),[]);
  assert.equal((await media.search('Haseen Talwiinder NDS Rippy',5,true))[0].id,id(2));
  assert.deepEqual(calls,[null,'SYNTHETIC_OK=test-only','SYNTHETIC_OK=test-only']);
});

test('guest denial or rate limit never causes an owner-cookie retry', async t => {
  const {bin,dir} = await fixtureDownloader(t,metadata([]));
  const cookieFile=join(dir,'cookies.txt');
  await writeFile(cookieFile,'# Netscape HTTP Cookie File\n.youtube.com\tTRUE\t/\tTRUE\t0\tTEST\tfixture\n',{mode:0o600});
  for (const status of [403,429]) {
    let calls=0;
    const local=new LocalYoutube({...cfg,bin,cookieFile,fastSearchCookies:true},undefined,async (_url, init) => {
      calls++;
      assert.equal(new Headers(init.headers).has('cookie'),false);
      return new Response(null,{status});
    });
    assert.deepEqual(await local.search('Haseen',5,undefined,true),[]);
    assert.equal(calls,1);
  }
});
