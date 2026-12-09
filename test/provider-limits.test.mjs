import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedJson } from '../dist/media/json-response.js';
import { animeCommand } from '../dist/modules/pampa/media/anime.js';
import { pokedexCommand } from '../dist/modules/pampa/media/pokedex.js';

test('provider JSON limits decoded bodies and cancels oversized or rejected responses', async () => {
  let canceled = false;
  const response = new Response(new ReadableStream({
    start(c) { c.enqueue(Buffer.alloc(65)); },
    cancel() { canceled = true; },
  }));
  await assert.rejects(boundedJson(response, 64), /exceeds size limit/);
  assert.equal(canceled, true);
  assert.deepEqual(await boundedJson(new Response('{"ok":true}')), { ok: true });
  await assert.rejects(boundedJson(new Response('error', {status: 503})), /unavailable/);
});

test('AniList and PokéAPI have deadlines and handle malformed provider data', async () => {
  const broken = async (_url, init) => {
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal);
    return new Response('null');
  };
  assert.match((await animeCommand('anime', 'show', broken)).title, /unreachable/);
  assert.match((await pokedexCommand('pikachu', broken)).lines[0], /usable data/);
});
