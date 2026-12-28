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
      res.end(JSON.stringify({ stream_url: `http://127.0.0.1:${upstream.address().port}/media`, title: 'Stream', quality: '360p' }));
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
  const token = '42:fixture-api', now = Date.now();
  const lib = new PlayerLibrary(join(dir, 'media'), join(dir, 'db'));
  const jobs = new LabJobs(join(dir, 'work'), 1, 8, 0);
  const player = new PlayerApi(lib, () => now);
  const rooms = new ListeningRooms(join(dir, 'rooms'), () => now);
  const apiPlayer = new ApiPlayer({ base, key, adultEnabled: true, fetcher: (input, init) => {
    const url = String(input).replace('https://img.example.com/', base + '/img?name=');
    return fetch(url, init);
  } });
  const server = makeRoomServer({ rooms, player, apiPlayer, botToken: token, origin: 'https://music.example.com', member: async () => false, now: () => now });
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
    assert.equal((await fetch(root + yt.results[0].thumbnail)).status, 401);
    const thumb = await fetch(root + yt.results[0].thumbnail, { headers: { cookie } });
    assert.equal(thumb.status, 200); assert.equal(await thumb.text(), 'JPEGDATA');

    const audio = await (await req('/api/player/api-link', 10, sid, { id: yt.results[0].id, mode: 'audio' })).json();
    assert.match(audio.stream, /^\/api\/stream\/t\/[a-f0-9]{32}$/);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie } })).status, 200);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie }, method: 'HEAD' })).status, 200);
    const range = await fetch(root + audio.stream, { headers: { cookie, range: 'bytes=0-3' } });
    assert.equal(range.status, 206); assert.equal(range.headers.get('content-range'), 'bytes 0-3/15');
    assert.equal(await range.text(), 'AUDI');
    assert.equal((await fetch(root + audio.stream)).status, 403);
    assert.equal((await fetch(root + audio.stream, { headers: { cookie: 'vynox_api_media=' + 'a'.repeat(48) } })).status, 403);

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
    assert.equal((await fetch(root + adultStream.stream, { headers: { cookie } })).status, 200);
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
    upstream.closeAllConnections(); if (upstream.listening) await new Promise(r => upstream.close(r));
    rooms.close(); apiPlayer.close(); await jobs.close(); player.close(); await rm(dir, { recursive: true, force: true });
  }
});
