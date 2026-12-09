// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { pickCouple } from '../../dist/modules/pampa/media/couple.js';
import { mediaView, characterView, animeCommand } from '../../dist/modules/pampa/media/anime.js';
import { pokedexView, pokedexCommand } from '../../dist/modules/pampa/media/pokedex.js';

const bob = { id: 51, isBot: false, isDeleted: false, displayName: 'Bob' };
const alice = { id: 42, isBot: false, isDeleted: false, displayName: 'Alice' };
const bot = { id: 99, isBot: true, isDeleted: false, displayName: 'Bot' };

test('couple picker chooses two distinct humans', () => {
  const people = [bob, alice, bot];
  assert.deepEqual(pickCouple(people, () => 0), ['Bob', 'Alice']);
  assert.deepEqual(pickCouple([alice, bob], () => 0.2), ['Alice', 'Bob']);
  assert.deepEqual(pickCouple([alice, bob], () => 0.999), ['Bob', 'Alice']);
  assert.equal(pickCouple([alice], () => 0), null, 'needs two humans');
  assert.equal(pickCouple([alice, bot], () => 0), null, 'bots do not count');
});

test('anime media cards map AniList fields', () => {
  const view = mediaView('Anime', {
    title: { romaji: 'Steins;Gate', english: null, native: 'シュタインズ・ゲート' },
    format: 'TV', status: 'FINISHED', averageScore: 91, episodes: 24, duration: 24,
    genres: ['Sci-Fi', 'Thriller'], siteUrl: 'https://anilist.co/anime/9253',
    description: '<b>Mad scientist.</b> Rintaro builds a &quot;time machine&quot;.<br>Chaos follows.',
  });
  assert.equal(view.title, 'Steins;Gate');
  assert.deepEqual(view.rows?.slice(0, 3), [['Format', 'TV'], ['Status', 'FINISHED'], ['Score', '91/100']]);
  assert.deepEqual(view.rows?.at(-1), ['Genres', 'Sci-Fi, Thriller']);
  assert.deepEqual(view.linkRows, [['Open on AniList', 'https://anilist.co/anime/9253']]);
  assert.ok(view.lines?.every(line => !line.includes('<b>')));
  assert.ok(view.lines?.join(' ').includes('time machine'));
});

test('character cards map names, favourites and shows', () => {
  const view = characterView({
    name: { full: 'Kurisu Makise', native: '牧瀬紅莉栖' },
    favourites: 51234,
    description: null,
    media: { nodes: [{ title: { romaji: 'Steins;Gate' } }] },
  });
  assert.equal(view.title, 'Kurisu Makise');
  assert.deepEqual(view.rows, [['Native', '牧瀬紅莉栖'], ['Favourites', '51234'], ['Known from', 'Steins;Gate']]);
});

test('anime command handles found, missing and network failure', async () => {
  const json = { data: { Media: { title: { english: 'Dropped?' }, status: 'RELEASING', genres: [] } } };
  const found = await animeCommand('anime', 'dropped', async () => ({ ok: true, json: async () => json }));
  assert.equal(found.title, 'Dropped?');
  const missing = await animeCommand('manga', 'zzz-not-real', async () => ({ ok: true, json: async () => ({ data: {} }) }));
  assert.equal(missing.title, 'Not found');
  const dead = await animeCommand('character', 'x', async () => { throw new Error('offline'); });
  assert.equal(dead.title, 'AniList unreachable');
  const usage = await animeCommand('anime', '');
  assert.match(usage.lines[0], /\/anime/);
});

test('pokedex cards map stats and the command handles misses', async () => {
  const view = pokedexView({
    id: 25, name: 'pikachu',
    types: [{ type: { name: 'electric' } }],
    abilities: [{ ability: { name: 'static' } }, { ability: { name: 'lightning-rod' } }],
    height: 4, weight: 60,
    stats: [{ base_stat: 35, stat: { name: 'hp' } }, { base_stat: 90, stat: { name: 'speed' } }],
  });
  assert.equal(view.title, 'Pikachu');
  assert.deepEqual(view.rows?.[0], ['Type', 'electric']);
  assert.deepEqual(view.rows?.[2], ['Height / weight', '0.4 m · 6 kg']);
  assert.equal(view.rows?.[3][1], '125');
  assert.match(view.lines[0], /hp: 35 · speed: 90/);

  const miss = await pokedexCommand('notapokemon123', async () => ({ ok: false, status: 404, json: async () => ({}) }));
  assert.match(miss.lines[0], /Nothing matched/);
  const ok = await pokedexCommand('Pika Chu', async () => ({ ok: true, status: 200, json: async () => ({ id: 25, name: 'pikachu' }) }));
  assert.equal(ok.title, 'Pikachu');
  const usage = await pokedexCommand('');
  assert.match(usage.lines[0], /\/pokedex/);
});
