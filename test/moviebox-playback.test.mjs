import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MovieBox } from '../dist/modules/lab/moviebox.js';

const MPD_URL = 'https://sbcdn5.hakunaymatata.com/preview/123/v1/456/index.mpd';
const COOKIE = 'Edge-Cache-Cookie=urlprefix=cHJlZml4:sign=abc';
const MPD = `<?xml version="1.0" encoding="utf-8"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" mediaPresentationDuration="PT15M">
  <Period id="0">
    <AdaptationSet contentType="video">
      <Representation id="0" mimeType="video/mp4" codecs="hev1.1.6.L120.90">
        <SegmentTemplate timescale="12288" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
      </Representation>
    </AdaptationSet>
    <AdaptationSet contentType="audio">
      <Representation id="3" mimeType="audio/mp4" codecs="mp4a.40.2">
        <SegmentTemplate timescale="48000" initialization="init-stream$RepresentationID$.m4s" media="chunk-stream$RepresentationID$-$Number%05d$.m4s" startNumber="1"/>
      </Representation>
    </AdaptationSet>
  </Period>
</MPD>`;

function mockResponse(body, init = {}) {
  return {
    ok: (init.status ?? 200) < 400,
    status: init.status ?? 200,
    headers: new Map(Object.entries({ 'content-type': 'application/octet-stream', ...(init.headers ?? {}) })),
    text: async () => body,
    body: {
      getReader() {
        let done = false;
        return {
          read: async () => done ? { done: true } : (done = true, { done: false, value: Buffer.from(body) }),
          cancel: async () => {},
          releaseLock() {},
        };
      },
      cancel: async () => {},
    },
  };
}

function sink() {
  const state = { status: 0, headers: {}, body: Buffer.alloc(0), destroyed: false };
  const res = {
    get headersSent() { return !!state.status; },
    get destroyed() { return state.destroyed; },
    writeHead(status, headers) { state.status = status; state.headers = headers ?? {}; },
    write(chunk) { state.body = Buffer.concat([state.body, Buffer.from(chunk)]); return true; },
    end(chunk) { if (chunk) state.body = Buffer.concat([state.body, Buffer.from(chunk)]); },
    destroy() { state.destroyed = true; },
    once() {},
    off() {},
  };
  return { res, state };
}

function fixture(cookieCheck) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const href = String(url);
    calls.push({ href, headers: init.headers ?? {} });
    if (href === MPD_URL) return mockResponse(MPD, { headers: { 'content-type': 'application/dash+xml' } });
    if (href.startsWith('https://sbcdn5.hakunaymatata.com/preview/123/v1/456/')) {
      assert.equal(init.headers?.Cookie, COOKIE);
      return mockResponse('SEGMENT:' + href.split('/').pop(), {
        headers: { 'content-type': 'video/iso.segment', 'content-length': '32' },
      });
    }
    return mockResponse('', { status: 403 });
  };
  const mb = new MovieBox({ secret: Buffer.from('fixture-secret'), fetcher });
  const token = mb.issue(77, { url: MPD_URL, cookie: COOKIE, format: 'DASH', title: 'Fixture', subjectId: '123456', se: 0, ep: 1 }, false);
  return { mb, token, calls };
}

test('MovieBox manifest keeps dash.js segment templates and emits XML-safe proxy paths', async () => {
  const { mb, token, calls } = fixture();
  const { res, state } = sink();
  await mb.manifest({ method: 'GET', headers: {} }, res, 77, token);
  assert.equal(state.status, 200);
  assert.equal(state.headers['Content-Type'], 'application/dash+xml');
  const mpd = state.body.toString();
  const prefix = `/api/moviebox/s/${token}/`;
  assert.ok(mpd.includes(`initialization="${prefix}init-stream$RepresentationID$.m4s"`));
  assert.ok(mpd.includes(`media="${prefix}chunk-stream$RepresentationID$-$Number%05d$.m4s"`));
  assert.ok(!/(?:initialization|media)="[^"]*&[^a]/.test(mpd), 'no raw ampersands in rewritten attributes');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].headers.Cookie, COOKIE);
});

test('MovieBox segment proxy resolves dash.js-substituted file names and forwards Range', async () => {
  const { mb, token, calls } = fixture();
  const { res, state } = sink();
  await mb.segment({ method: 'GET', headers: { range: 'bytes=0-15' } }, res, 77, token, 'chunk-stream0-00001.m4s');
  assert.equal(state.status, 200);
  assert.equal(state.body.toString(), 'SEGMENT:chunk-stream0-00001.m4s');
  assert.equal(calls.at(-1).href, 'https://sbcdn5.hakunaymatata.com/preview/123/v1/456/chunk-stream0-00001.m4s');
  assert.equal(calls.at(-1).headers.Range, 'bytes=0-15');
  assert.equal(calls.at(-1).headers.Cookie, COOKIE);
});

test('MovieBox room segments use public session prefix and reject traversal or private sessions', async () => {
  const { mb, token } = fixture();
  const publicToken = mb.issue(77, { url: MPD_URL, cookie: COOKIE, format: 'DASH', title: 'Fixture', subjectId: '123456', se: 0, ep: 1 }, true);
  const { res: manifestRes, state: manifestState } = sink();
  await mb.manifest({ method: 'GET', headers: {} }, manifestRes, 88, publicToken, true);
  assert.equal(manifestState.status, 200);
  assert.ok(manifestState.body.toString().includes(`/api/moviebox/p/${publicToken}/chunk-stream$RepresentationID$-$Number%05d$.m4s`));

  const { res: ok, state: okState } = sink();
  await mb.segment({ method: 'GET', headers: {} }, ok, 88, publicToken, 'init-stream3.m4s', true);
  assert.equal(okState.status, 200);
  assert.equal(okState.body.toString(), 'SEGMENT:init-stream3.m4s');

  for (const [user, segToken, file, allowPublic] of [
    [88, token, 'init-stream3.m4s', true],
    [88, publicToken, 'init-stream3.m4s', false],
    [77, token, '../secret.m4s', false],
    [77, token, 'https://evil.example/x.m4s', false],
  ]) {
    const { res, state } = sink();
    await mb.segment({ method: 'GET', headers: {} }, res, user, segToken, file, allowPublic);
    assert.equal(state.status, 403);
  }
});

test('MovieBox resolves real MPD duration for DASH streams instead of the fallback 10-minute timer', async () => {
  const policy = Buffer.from(JSON.stringify({ Statement: [{ Resource: 'https://sbcdn5.hakunaymatata.com/preview/123/v1/456/*' }] }))
    .toString('base64url').replace(/=+$/, '');
  const signCookie = `CloudFront-Policy=${policy}; CloudFront-Signature=sig; CloudFront-Key-Pair-Id=key`;
  const fetcher = async (url, init = {}) => {
    const href = String(url);
    if (href.includes('visitor-login')) return mockResponse(JSON.stringify({ code: 0, data: { token: 'visitor' } }));
    if (href.includes('play-info/v2')) return mockResponse(JSON.stringify({ code: 0, data: { cdnThrottleLevel: 0, streams: [{ signCookie }] } }));
    if (href.includes('resource/v2')) return mockResponse(JSON.stringify({ code: 0, data: { cdnThrottleLevel: 0, list: [] } }));
    if (href === MPD_URL) return mockResponse(MPD);
    return mockResponse('', { status: 404 });
  };
  const mb = new MovieBox({ secret: Buffer.from('fixture-secret'), fetcher });
  const stream = await mb.resolveMobile('123456789', 1, 0, 1);
  assert.equal(stream.format, 'DASH');
  assert.equal(stream.duration, 900);
  assert.equal(stream.url, MPD_URL);
  assert.equal(stream.cookie, signCookie);
});
