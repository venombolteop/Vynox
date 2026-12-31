import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiPlayer } from '../dist/modules/lab/api-player.js';
import { PlayerLibrary } from '../dist/modules/lab/player-library.js';
import { PlayerApi } from '../dist/modules/lab/player-api.js';
import { LabJobs } from '../dist/modules/lab/jobs.js';
import { makeRoomServer, ListeningRooms } from '../dist/modules/lab/listening-room.js';

test('API player serves signed YouTube/adult streams, enforces 18+ consent, Range/HEAD proxy and thumbnail allowlist', async () => {
  const key = 'test-media-key';
  const upstream = createServer((req, res) => {
    if (req.url?.startsWith('/img')) {
      res.writeHead(200, { 'content-type': 'image/jpeg' });
      res.end('JPEGDATA');
      return;
    }
    if (req.headers['x-api-key'] !== key) { res.writeHead(401); res.end(); return; }
    if (req.url === '/v1/search') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', channel: 'Blender', duration: 635, thumbnail: 'https://img.example.com/bunny.jpg' },
        { id: 'invalid', title: 'Nope' },
      ] }));
      return;
    }
    if (req.url === '/v1/xsearch') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { url: 'https://www.pornhub.com/view_video.php?viewkey=abc', title: 'Adult Clip', site: 'Pornhub', duration: 200, thumbnail: 'https://img.example.com/adult.jpg' },
        { url: 'https://evil.example.com/clip', title: 'Blocked', site: 'Evil' },
      ] }));
      return;
    }
    if (req.url?.startsWith('/v1/link')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ stream_url: '/stream/abc12345678', title: 'Stream', quality: '360p' }));
      return;
    }
    if (req.url === '/stream/abc12345678') {
      if (req.headers.range === 'bytes=0-3') {
        res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-3/15', 'content-length': '4', 'accept-ranges': 'bytes' });
        res.end('AUDI'); return;
      }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': '15', 'accept-ranges': 'bytes' });
      res.end(req.method === 'HEAD' ? undefined : 'AUDIOVIDEOBYTES');
      return;
    }
    if (req.url === '/v1/lyrics') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ lyrics: 'la la' }));
      return;
    }
    if (req.url === '/media') {
      const body = 'AUDIOVIDEOBYTES';
      const range = req.headers.range;
      if (range === 'bytes=0-3') {
        res.writeHead(206, { 'content-type': 'audio/mpeg', 'content-range': 'bytes 0-3/15', 'content-length': '4', 'accept-ranges': 'bytes' });
        res.end(body.slice(0, 4));
        return;
      }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': String(body.length), 'accept-ranges': 'bytes' });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${upstream.address().port}`;
  const dir = await mkdtemp(join(tmpdir(), 'vynox-api-http-'));
  const token = '42:fixture-api'; let now = Date.now();
  const lib = new PlayerLibrary(join(dir, 'media'), join(dir, 'db'));
  const jobs = new LabJobs(join(dir, 'work'), 1, 8, 0);
  const player = new PlayerApi(lib, () => now);
  const rooms = new ListeningRooms(join(dir, 'rooms'), () => now);
  const apiPlayer = new ApiPlayer({ base, key, adultEnabled: true, active: (u, s) => player.active(u, s), fetcher: (input, init) => {
    const url = String(input).replace('https://img.example.com/', base + '/img?name=');
    return fetch(url, init);
  } });
  const server = makeRoomServer({ rooms, player, apiPlayer, botToken: token, origin: 'https://music.example.com', member: async () => false, now: () => now });
  let restarted, restartedRooms;
  function signed(user) {
    const p = new URLSearchParams({ auth_date: String(Math.floor(now / 1000)), user: JSON.stringify({ id: user, first_name: 'PRIVATE NAME' }) });
    const d = [...p].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + '=' + v).join('\n');
    p.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(token).digest()).update(d).digest('hex'));
    return p.toString();
  }
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const root = 'http://127.0.0.1:' + server.address().port;
    const req = (path, user, sid, data, extra = {}) => fetch(root + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { ...(user ? { authorization: 'TMA ' + signed(user) } : {}), ...(sid ? { 'x-vynox-session': sid } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }), ...extra },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const sid = (await (await req('/api/player/bootstrap', 10)).json()).session;
    const auth = { authorization: 'TMA ' + signed(10), 'x-vynox-session': sid };
    const cookie = 'vynox_api_media=' + sid;

    const yt = await (await req('/api/player/api-search?section=youtube&q=big+buck', 10, sid)).json();
    assert.equal(yt.status, 'ok'); assert.equal(yt.results.length, 1);
    assert.deepEqual(yt.results[0].modes, ['audio', 'video']);
    assert.match(yt.results[0].thumbnail, /^\/api\/stream\/thumb\/[a-f0-9]{24}$/);
    assert.equal((await fetch(root + yt.results[0].thumbnail)).status, 200);
    const thumb = await fetch(root + yt.results[0].thumbnail, { headers: { cookie } });
    assert.equal(thumb.status, 200); assert.equal(await thumb.text(), 'JPEGDATA');

    const audio = await (await req('/api/player/api-link', 10, sid, { id: yt.results[0].id, mode: 'audio' })).json();
    assert.match(audio.stream, /^\/api\/stream\/t\/[a-f0-9]{32}$/);
    assert.match(audio.permalink, /^\/stream\/[A-Za-z0-9_-]{6,32}$/);
    assert.equal(audio.share, '/?api=' + audio.permalink.slice('/stream/'.length));
    const fromPermalink = await (await req('/api/player/api-permalink', 10, sid, { permalink: audio.permalink, mode: 'audio' })).json();
    assert.equal((await fetch(root + fromPermalink.stream, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie }, method: 'HEAD' })).status, 200);
    const range = await fetch(root + audio.stream, { headers: { cookie, range: 'bytes=0-3' } });
    assert.equal(range.status, 206); assert.equal(range.headers.get('content-range'), 'bytes 0-3/15');
    assert.equal(await range.text(), 'AUDI');
    assert.equal((await fetch(root + audio.stream)).status, 200);
    assert.equal((await fetch(root + '/api/stream/t/' + 'f'.repeat(32))).status, 403);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie: 'vynox_api_media=' + 'a'.repeat(48) } })).status, 200);

    const heard = await req('/api/player/heard', 10, sid, { track: {
      id: 'ext:' + yt.results[0].id, title: 'Big Buck Bunny', artist: 'Blender', kind: 'audio',
      thumb: yt.results[0].thumbnail, seconds: 635, section: 'youtube',
      url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', modes: ['audio', 'video'], permalink: audio.permalink,
    } });
    assert.equal(heard.status, 200);
    now += 31 * 60_000;
    const savedLink = await (await req('/api/player/api-link', 10, sid, { id: yt.results[0].id, mode: 'audio' })).json();
    assert.equal((await fetch(root + savedLink.stream, { headers: { cookie } })).status, 200);
    const savedThumb = await fetch(root + yt.results[0].thumbnail);
    assert.equal(savedThumb.status, 200); assert.equal(await savedThumb.text(), 'JPEGDATA');
    const keepAlive = await (await req('/api/player/bootstrap', 10, sid)).json();
    assert.equal(keepAlive.session, sid);

    restartedRooms = new ListeningRooms(join(dir, 'rooms2'), () => now);
    restarted = makeRoomServer({ rooms: restartedRooms, player,
      apiPlayer: new ApiPlayer({ base, key, adultEnabled: true, active: (u, s) => player.active(u, s), fetcher: (input, init) => fetch(String(input).replace('https://img.example.com/', base + '/img?name='), init) }),
      botToken: token, origin: 'https://music.example.com', member: async () => false, now: () => now });
    await new Promise(r => restarted.listen(0, '127.0.0.1', r));
    const root2 = 'http://127.0.0.1:' + restarted.address().port;
    const relink = await (await fetch(root2 + '/api/player/api-link', { method: 'POST', headers: { authorization: 'TMA ' + signed(10), 'x-vynox-session': sid, 'content-type': 'application/json' }, body: JSON.stringify({ id: yt.results[0].id, mode: 'audio' }) })).json();
    assert.equal((await fetch(root2 + relink.thumbnail)).status, 200);
    assert.equal((await fetch(root2 + relink.stream, { headers: { cookie } })).status, 200);

    const video = await (await req('/api/player/api-link', 10, sid, { id: yt.results[0].id, mode: 'video', height: 720 })).json();
    assert.equal(video.mode, 'video'); assert.equal(video.quality, '360p');
    assert.equal((await fetch(root + video.stream, { headers: { cookie } })).status, 200);

    assert.deepEqual(await (await req('/api/player/adult/access', 10, sid)).json(), { enabled: true, consent: false });
    assert.equal((await req('/api/player/api-search?section=adult&q=red', 10, sid)).status, 200);
    assert.deepEqual(await (await req('/api/player/api-search?section=adult&q=red', 10, sid)).json().then(x => x.status), 'confirm_required');
    assert.equal((await req('/api/player/adult/access', 10, sid, { enabled: true })).status, 400);
    const consent = await req('/api/player/adult/access', 10, sid, { enabled: true, confirmed: true });
    assert.equal(consent.status, 200);
    assert.match(consent.headers.get('set-cookie') ?? '', /vynox_api_media=.*Path=\/api\/stream;/);
    const adult = await (await req('/api/player/api-search?section=adult&q=red', 10, sid)).json();
    assert.equal(adult.status, 'ok'); assert.equal(adult.results.length, 1);
    assert.deepEqual(adult.results[0].modes, ['video']);
    assert.equal((await req('/api/player/api-link', 10, sid, { id: adult.results[0].id, mode: 'audio' })).status, 400);
    const adultStream = await (await req('/api/player/api-link', 10, sid, { id: adult.results[0].id, mode: 'video' })).json();
    assert.equal(adultStream.section, 'adult');
    assert.match(adultStream.permalink, /^\/stream\/[A-Za-z0-9_-]{6,32}$/);
    assert.equal(adultStream.share, '/?api=' + adultStream.permalink.slice('/stream/'.length));
    assert.equal((await fetch(root + adultStream.stream, { headers: { cookie } })).status, 200);

    const guestSid = (await (await req('/api/player/bootstrap', 11)).json()).session;
    const guestCookie = 'vynox_api_media=' + guestSid;
    const guestYt = await (await req('/api/player/api-permalink', 11, guestSid, { permalink: audio.permalink, mode: 'audio' })).json();
    assert.ok(guestYt.stream, JSON.stringify(guestYt));
    assert.equal((await fetch(root + guestYt.stream, { headers: { cookie: guestCookie } })).status, 200);
    assert.equal((await req('/api/player/api-permalink', 11, guestSid, { permalink: adultStream.permalink, mode: 'video' })).status, 400);
    assert.equal((await req('/api/player/adult/access', 11, guestSid, { enabled: true, confirmed: true })).status, 200);
    const guestAdult = await (await req('/api/player/api-permalink', 11, guestSid, { permalink: adultStream.permalink, mode: 'video' })).json();
    assert.equal(guestAdult.section, 'adult');
    assert.equal((await fetch(root + guestAdult.stream, { headers: { cookie: guestCookie } })).status, 200);

    assert.equal((await req('/api/player/adult/access', 10, sid, { enabled: false })).status, 200);
    assert.equal((await fetch(root + adultStream.stream, { headers: { cookie } })).status, 403);

    assert.equal((await req('/api/player/api-lyrics?title=Song', 10, sid)).status, 200);
    assert.deepEqual(await (await req('/api/player/api-lyrics?title=Song', 10, sid)).json(), { lyrics: 'la la' });
    assert.doesNotMatch(root, /key/);
    assert.equal((await req('/api/player/api-search?section=youtube&q=big+buck', 10)).status, 409);
    assert.equal(auth['x-vynox-session'].length, 48);
    let limited = false;
    for (let i = 0; i < 30; i++) {
      const status = (await req('/api/player/api-link', 10, sid, { id: yt.results[0].id, mode: 'audio' })).status;
      if (status === 400) { limited = true; break; }
      assert.equal(status, 200);
    }
    assert.ok(limited, 'api-link must obey the upstream quota');
  } finally {
    server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r));
    if (restarted) { restarted.closeAllConnections(); if (restarted.listening) await new Promise(r => restarted.close(r)); }
    upstream.closeAllConnections(); if (upstream.listening) await new Promise(r => upstream.close(r));
    if (restartedRooms) restartedRooms.close();
    rooms.close(); apiPlayer.close(); await jobs.close(); player.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('API player accepts relative and CDN redirect stream URLs, normalizes YouTube shapes and never leaks media key', async () => {
  const key = 'secret-media-key';
  let linkCalls = 0, mediaCalls = 0;
  const upstream = createServer((req, res) => {
    if (req.url?.startsWith('/img')) { res.writeHead(200, { 'content-type': 'image/jpeg' }); res.end('JPEGDATA'); return; }
    if (req.headers['x-api-key'] !== key) { res.writeHead(401); res.end(); return; }
    if (req.url === '/v1/search') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ results: [
        { videoId: 'dQw4w9WgXcQ', title: 'Tolerant Result', channel: 'Channel', lengthSeconds: 212, thumbnail: 'https://img.example.com/t.jpg', url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
        { videoId: 'short', title: 'Bad ID' },
      ] }));
      return;
    }
    if (req.url?.startsWith('/v1/link')) {
      linkCalls++;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ stream_url: linkCalls === 1 ? '/media/relative' : 'https://cdn.example.com/voice/redirect' }));
      return;
    }
    if (req.url === '/media/relative') {
      if (++mediaCalls === 1) { res.writeHead(502); res.end(); return; }
      res.writeHead(200, { 'content-type': 'audio/mpeg', 'content-length': '8' });
      res.end('RELATIVE');
      return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => upstream.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${upstream.address().port}`;
  const cdn = createServer((req, res) => {
    if (req.headers['x-api-key']) { res.writeHead(403); res.end(); return; }
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'final' }); res.end(); return;
    }
    if (req.url === '/final') {
      if (req.headers.range === 'bytes=0-3') {
        res.writeHead(206, { 'content-type': 'video/mp4', 'content-range': 'bytes 0-3/8', 'content-length': '4', 'accept-ranges': 'bytes' });
        res.end('CDNN'); return;
      }
      res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': '8' });
      res.end('CDNVIDEO'); return;
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => cdn.listen(0, '127.0.0.1', r));
  const cdnPort = cdn.address().port;
  const dir = await mkdtemp(join(tmpdir(), 'vynox-api-cdn-'));
  const token = '42:fixture-cdn', now = Date.now();
  const lib = new PlayerLibrary(join(dir, 'media'), join(dir, 'db'));
  const jobs = new LabJobs(join(dir, 'work'), 1, 8, 0);
  const player = new PlayerApi(lib, () => now);
  const rooms = new ListeningRooms(join(dir, 'rooms'), () => now);
  const apiPlayer = new ApiPlayer({ base, key, adultEnabled: true, fetcher: (input, init) => {
    const raw = String(input);
    const url = raw.startsWith('https://img.example.com/') ? base + '/img'
      : raw.startsWith('https://cdn.example.com/') ? `http://127.0.0.1:${cdnPort}${new URL(raw).pathname.replace('/voice', '')}`
      : raw;
    return fetch(url, init);
  } });
  const server = makeRoomServer({ rooms, player, apiPlayer, botToken: token, origin: 'https://music.example.com', member: async () => false, now: () => now });
  function signed(user) {
    const p = new URLSearchParams({ auth_date: String(Math.floor(now / 1000)), user: JSON.stringify({ id: user, first_name: 'CDN USER' }) });
    const d = [...p].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => k + '=' + v).join('\n');
    p.set('hash', createHmac('sha256', createHmac('sha256', 'WebAppData').update(token).digest()).update(d).digest('hex'));
    return p.toString();
  }
  try {
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const root = 'http://127.0.0.1:' + server.address().port;
    const req = (path, user, sid, data) => fetch(root + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { authorization: 'TMA ' + signed(user), ...(sid ? { 'x-vynox-session': sid } : {}), ...(data === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    });
    const sid = (await (await req('/api/player/bootstrap', 11)).json()).session;
    const yt = await (await req('/api/player/api-search?section=youtube&q=tolerant', 11, sid)).json();
    assert.equal(yt.status, 'ok'); assert.equal(yt.results.length, 1);
    assert.equal(yt.results[0].videoId, 'dQw4w9WgXcQ');
    assert.equal(yt.results[0].seconds, 212);
    assert.equal((await fetch(root + yt.results[0].thumbnail)).status, 200);

    const relative = await (await req('/api/player/api-link', 11, sid, { id: yt.results[0].id, mode: 'audio' })).json();
    const relativeStream = await fetch(root + relative.stream);
    assert.equal(relativeStream.status, 200); assert.equal(await relativeStream.text(), 'RELATIVE');

    const cdnLink = await (await req('/api/player/api-link', 11, sid, { id: yt.results[0].id, mode: 'video', height: 360 })).json();
    const cdnStream = await fetch(root + cdnLink.stream, { headers: { range: 'bytes=0-3' } });
    assert.equal(cdnStream.status, 206); assert.equal(cdnStream.headers.get('content-range'), 'bytes 0-3/8');
    assert.equal(await cdnStream.text(), 'CDNN');
    assert.doesNotMatch(root + cdnLink.stream, /key/);
  } finally {
    server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r));
    cdn.closeAllConnections(); if (cdn.listening) await new Promise(r => cdn.close(r));
    upstream.closeAllConnections(); if (upstream.listening) await new Promise(r => upstream.close(r));
    rooms.close(); apiPlayer.close(); await jobs.close(); player.close(); await rm(dir, { recursive: true, force: true });
  }
});

test('API stream proxy destroys a truncated upstream response instead of letting video stop silently', async () => {
  const base = 'http://127.0.0.1:9';
  const user = 42, session = 'a'.repeat(48);
  const fetcher = async (input) => {
    const url = new URL(String(input));
    if (url.pathname === '/v1/search') return new Response(JSON.stringify({ results: [
      { id: 'aqz-KE-bpKQ', title: 'Truncated Clip', channel: 'Fixture', duration: 120, thumbnail: 'https://img.example.com/clip.jpg' },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/v1/link') return new Response(JSON.stringify({ stream_url: '/short' }), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.pathname === '/short') return new Response('ABCD', { status: 200, headers: { 'content-type': 'video/mp4', 'content-length': '100' } });
    return new Response('', { status: 404 });
  };
  const apiPlayer = new ApiPlayer({ base, adultEnabled: false, active: () => true, fetcher });
  const found = await apiPlayer.search(user, session, 'youtube', 'truncated');
  const link = await apiPlayer.link(user, session, found.results[0].id, 'video', undefined, found.results[0]);
  const token = link.stream.split('/').pop();
  const server = createServer((req, res) => void apiPlayer.stream(req, res, token, session, () => true));
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(() => fetch('http://127.0.0.1:' + server.address().port + link.stream));
  } finally {
    server.closeAllConnections(); if (server.listening) await new Promise(r => server.close(r));
    apiPlayer.close();
  }
});
