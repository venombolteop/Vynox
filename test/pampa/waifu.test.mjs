// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWaifu, parseBooru, parseWaifu, parseWaifuImList, randomMediaUrl, WaifuImArt, waifuCommand, waifuView, withApiArt } from '../../dist/modules/pampa/media/waifu.js';
import { AgeVerifier, ageSourceLabel, ageStatusFrom } from '../../dist/modules/pampa/media/age.js';
import { ageView, startupView } from '../../dist/modules/pampa/ui/help.js';
import { renderView } from '../../dist/modules/pampa/ui/cards.js';


const nekos = {
  results: [{
    artist_name: 'Aoi',
    artist_href: 'https://example.com/aoi',
    source_url: 'https://example.com/art/1',
    url: 'https://cdn.example.com/one.png',
    dimensions: { width: 1080, height: 1920 },
  }],
};

test('parseWaifu accepts nekos.best and waifu.pics shapes, rejects unsafe URLs', () => {
  assert.deepEqual(parseWaifu(nekos), {
    url: 'https://cdn.example.com/one.png',
    artist: 'Aoi',
    artistUrl: 'https://example.com/aoi',
    sourceUrl: 'https://example.com/art/1',
    width: 1080,
    height: 1920,
  });
  assert.deepEqual(parseWaifu({ url: 'https://cdn.example.com/plain.webp' }),
    { url: 'https://cdn.example.com/plain.webp' });
  assert.equal(parseWaifu({ url: 'http://cdn.example.com/one.png' }), null);
  assert.equal(parseWaifu({ url: 'https://user:pass@example.com/one.png' }), null);
  assert.equal(parseWaifu({ url: 'javascript:alert(1)' }), null);
  assert.equal(parseWaifu(null), null);
  assert.equal(parseWaifu({ results: [] }), null);
});

test('parseBooru keeps only SFW mature posts and credits the artist', () => {
  const booru = [{
    id: 7,
    rating: 'g',
    tag_string: '1girl mature_female',
    tag_string_artist: 'Aoi',
    large_file_url: 'https://cdn.donmai.us/sample/a.jpg',
    image_width: 800,
    image_height: 1200,
    source: 'https://example.com/post',
  }];
  assert.deepEqual(parseBooru(booru, () => 0), {
    url: 'https://cdn.donmai.us/sample/a.jpg',
    artist: 'Aoi',
    artistUrl: 'https://danbooru.donmai.us/posts?tags=Aoi',
    sourceUrl: 'https://example.com/post',
    width: 800,
    height: 1200,
  });
  assert.equal(parseBooru([{ ...booru[0], rating: 'e' }]), null);
  assert.equal(parseBooru([{ ...booru[0], tag_string: 'loli mature_female' }]), null);
  assert.equal(parseBooru([{ ...booru[0], large_file_url: 'http://cdn.donmai.us/a.jpg' }]), null);
  assert.deepEqual(parseBooru([{
    id: 9,
    rating: 'safe',
    tags: '1girl mature_female large_breasts',
    file_url: 'https://safebooru.org/images/b.jpg',
    sample_url: 'https://safebooru.org/sample/b.jpg',
    width: 900,
    height: 1300,
    source: '',
  }], () => 0), {
    url: 'https://safebooru.org/images/b.jpg',
    sourceUrl: 'https://safebooru.org/index.php?page=post&s=view&id=9',
    width: 900,
    height: 1300,
  });
});

test('parseWaifuImList keeps only SFW items and WaifuImArt caches them', async () => {
  const payload = {
    items: [
      { id: 1, isNsfw: false, url: 'https://cdn.marek-server.com/1.jpg', width: 1000, height: 1500,
        artists: [{ name: 'Aoi', pixiv: 'https://www.pixiv.net/users/1' }], tags: [{ slug: 'oppai' }] },
      { id: 2, isNsfw: true, url: 'https://cdn.marek-server.com/2.jpg' },
      { id: 3, isNsfw: false, url: 'https://cdn.marek-server.com/3.jpg', tags: [{ slug: 'loli' }] },
    ],
  };
  const images = parseWaifuImList(payload);
  assert.equal(images.length, 1);
  assert.equal(images[0].url, 'https://cdn.marek-server.com/1.jpg');
  assert.equal(images[0].artist, 'Aoi');
  assert.equal(images[0].artistUrl, 'https://www.pixiv.net/users/1');

  let calls = 0;
  const art = new WaifuImArt(async () => {
    calls += 1;
    return { ok: true, status: 200, json: async () => payload };
  }, 60_000);
  await art.ensure();
  await art.ensure();
  assert.equal(calls, 1, 'the gallery is cached');
  assert.equal(art.pick()?.url, 'https://cdn.marek-server.com/1.jpg');
});

test('waifuView keeps the artwork behind a native spoiler and credits the artist', () => {
  const image = parseWaifu(nekos);
  assert.ok(image);
  const view = waifuView('neko', image);
  const card = renderView(view, {});
  assert.match(card.content, /<figure><img src="https:\/\/cdn\.example\.com\/one\.png" tg-spoiler\/><\/figure>/);
  assert.match(card.content, /<a href="https:\/\/example\.com\/aoi">Aoi<\/a>/);
  assert.match(card.content, /1080×1920/);
  assert.match(card.content, /data="pampa:waifu:neko"/);
  assert.match(card.content, /https:\/\/example\.com\/art\/1/);
  assert.doesNotMatch(card.content, /18\+/, 'no age text is printed around the artwork');
  assert.equal(card.attachments, undefined);
});

test('a failed provider returns a retry card instead of a broken send', async () => {
  const fetch = async () => { throw new Error('offline'); };
  const view = await waifuCommand('waifu', { fetch, timeoutMs: 250 });
  const card = renderView(view, {});
  assert.match(card.content, /Image API is napping/);
  assert.match(card.content, /data="pampa:waifu:waifu"/);
  assert.doesNotMatch(card.content, /<img/);
  assert.equal(await randomMediaUrl('neko', fetch, 250), undefined);
});

test('fetchWaifu tries the mature Waifu.marek gallery first, then safebooru', async () => {
  const calls = [];
  const fetch = async (url) => {
    calls.push(url);
    if (calls.length <= 3) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => nekos };
  };
  const image = await fetchWaifu('waifu', fetch, 250);
  assert.equal(image?.url, 'https://cdn.example.com/one.png');
  assert.equal(calls.length, 4);
  assert.match(calls[0], /marek-server\.com/);
  assert.match(calls[1], /safebooru\.org/);
  assert.match(calls[2], /danbooru\.donmai\.us/);
  assert.match(calls[3], /nekos\.best/);
});

test('ageStatusFrom reads tolerant Telegram fields and operator overrides', () => {
  const telegram = ageStatusFrom({
    need_age_video_verification: true,
    verify_age_min: 18,
    verify_age_country: 'DE',
    verify_age_bot_username: '@agebot',
  });
  assert.deepEqual(
    { required: telegram.required, source: telegram.source, minAge: telegram.minAge,
      country: telegram.country, botUsername: telegram.botUsername },
    { required: true, source: 'telegram', minAge: 18, country: 'DE', botUsername: 'agebot' });
  const forced = ageStatusFrom({ need_age_video_verification: false }, { override: true });
  assert.equal(forced.required, true);
  assert.equal(forced.source, 'operator');
  const garbage = ageStatusFrom({
    need_age_video_verification: 'yes', verify_age_min: 999, verify_age_bot_username: 'bad name',
  });
  assert.equal(garbage.required, false);
  assert.equal(garbage.minAge, undefined);
  assert.equal(garbage.botUsername, undefined);
  assert.equal(ageSourceLabel(garbage), 'Unknown');
});

test('AgeVerifier reports unknown, distinguishes spoilers, and caches the result', async () => {
  let calls = 0;
  const verifier = new AgeVerifier(async () => {
    calls += 1;
    throw new Error('BOT_METHOD_INVALID');
  }, {}, () => 1_000, 10_000);
  const status = await verifier.status();
  assert.equal(status.required, false);
  assert.equal(status.source, 'unknown');
  assert.match(status.detail, /BOT_METHOD_INVALID/);
  await verifier.status();
  assert.equal(calls, 1);
  verifier.invalidate();
  await verifier.status();
  assert.equal(calls, 2);
  const card = renderView(ageView(status), {});
  assert.match(card.content, /ᴀɢᴇ ᴠᴇʀɪꜰɪᴄᴀᴛɪᴏɴ/);
  assert.match(card.content, /Unknown/);
  assert.match(card.content, /status is unavailable to this bot/);
  assert.match(card.content, /tap-to-reveal spoiler/);
  assert.match(card.content, /does not verify your age/);
  assert.doesNotMatch(card.content, /18\+ spoiler|Not required/);
});

test('operator age config changes only the notice and does not probe Telegram', async () => {
  let calls = 0;
  const verifier = new AgeVerifier(async () => { calls++; return {}; }, { override: true });
  const status = await verifier.status();
  assert.equal(calls, 0);
  assert.equal(status.source, 'operator');
  const card = renderView(ageView(status), {});
  assert.match(card.content, /Operator setting: required \(display only\)/);
  assert.match(card.content, /does not enforce age verification/);
});

test('startupView is a detailed boot report with a stable boot id', () => {
  const startedAt = new Date('2026-12-08T02:30:00Z');
  const view = startupView({
    username: 'pampabot',
    startedAt,
    bootMs: 812,
    pingMs: 41,
    info: {
      platform: 'Ubuntu 24.04', kernel: '6.8.0', arch: 'x64',
      ramUsedGiB: 1.2, ramTotalGiB: 4,
      coresPhysical: 2, coresLogical: 4, cpuGhz: 3.1,
      diskUsedGiB: 9, diskTotalGiB: 40,
      nodeVersion: 'v24.9.0', mtCuteVersion: '0.32.9',
    },
  });
  const card = renderView(view, {});
  assert.match(card.content, /ᴘᴀᴍᴘᴀʀᴏʙᴏᴛ ᴏɴʟɪɴᴇ/);
  assert.match(card.content, /PMP-[A-Z0-9]{6}/);
  assert.match(card.content, /2026-12-08 02:30 UTC/);
  assert.match(card.content, /Telegram ping/);
  assert.match(card.content, /2 \/ 4 cores/);
  assert.ok(view.sections[1].rows.some(([label, version]) => label === 'mtcute' && version === '0.32.9'));
  assert.match(card.content, /Modules/);
  assert.match(card.content, /ʙᴏᴛ ᴅᴇᴛᴀɪʟꜱ/);
  assert.match(card.content, /\/help lists commands/);
  assert.equal(view.noteLines?.length, 1);
  assert.deepEqual(view.sections?.map(section => section.titleHtml.split(' ').at(-1)), ['ʀᴇᴘᴏʀᴛ', 'ʜᴏꜱᴛ', 'ᴅᴇᴛᴀɪʟꜱ']);
  assert.deepEqual(view.sections?.at(-1)?.rows.map(([label]) => label), ['Modules', 'Commands', 'Media drops', 'Storage']);
  assert.doesNotMatch(card.content, /18\+ spoiler|client-enforced/i);
  assert.equal(view.buttons, undefined);
  assert.doesNotMatch(card.content, /<tg-button|pampabot\?startgroup=true/);
  assert.doesNotMatch(card.content, /<figure>/);
  assert.equal(card.attachments, undefined);
});

test('regular sends and menu edits use the cached gallery without bundled art', async () => {
  const img = 'https://example.com/from-gallery.jpg';
  let loads = 0;
  const api = { ensure: async () => { loads++; }, pick: () => ({ url: img }) };
  for (const title of ['Stats', 'Settings', 'Help', 'Ping', 'Goodbye', 'Startup']) {
    const card = renderView(await withApiArt({ title }, api));
    assert.match(card.content, /tg:\/\/photo\?id=art" tg-spoiler/);
    assert.deepEqual(card.attachments, { art: img });
  }
  assert.equal(loads, 6);
  const actualPick = 'https://example.com/another.jpg';
  const media = renderView(await withApiArt({ title: 'Another one', img: actualPick }, api, false));
  assert.deepEqual(media.attachments, { art: actualPick });
  assert.equal(loads, 6, 'existing command art is not replaced or fetched again');
  const gif = renderView(await withApiArt({ title: 'GIF', img: 'https://example.com/example.gif?v=1' }, api));
  assert.equal(gif.attachments, undefined);
  assert.match(gif.content, /example\.gif\?v=1/);
});

test('empty gallery and failed media retry produce text-only cards', async () => {
  const view = { title: 'Image API unavailable' };
  const offline = { ensure: async () => { throw new Error('offline'); }, pick: () => undefined };
  const result = renderView(await withApiArt(view, offline));
  assert.match(result.content, /Image API unavailable/);
  assert.doesNotMatch(result.content, /<figure>/);
  const available = { ensure: async () => {}, pick: () => ({ url: 'https://example.com/image.png' }) };
  assert.deepEqual(await withApiArt(view, available, false), view);
});

test('failed empty gallery refresh is rate-limited', async () => {
  let calls = 0;
  const gallery = new WaifuImArt(async () => {
    calls++;
    return { ok: false, json: async () => ({}) };
  });
  await gallery.ensure();
  await gallery.ensure();
  assert.equal(calls, 1);
  assert.equal(gallery.pick(), undefined);
});
