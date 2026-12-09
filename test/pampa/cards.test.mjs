// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverView, renderView, rulesView } from '../../dist/modules/pampa/ui/cards.js';
import { helpMenuView, helpModuleView, helpQueryView, helpModules, startView, pingView, statsView, formatUptime, smallCaps } from '../../dist/modules/pampa/ui/help.js';
import { pemoji, setSmartEmojiEntries } from '../../dist/modules/pampa/ui/emoji-db.js';
import { collectSystemInfo } from '../../dist/modules/pampa/diagnostics/sysinfo.js';
import { loadConfig, loadEmojiFile, parseEmojiJson, resolveEmblems } from '../../dist/modules/pampa/ui/config.js';
import { join } from 'node:path';


const cfg = {
  PAMPA_API_ID: '12345',
  PAMPA_API_HASH: 'a'.repeat(32),
  PAMPA_BOT_TOKEN: '12345:example-only',
  PAMPA_ALLOWED_CHAT_IDS: '-1001234567890, 456789',
};
const marks = { core: '9007199254740993', guide: '9007199254740997', signal: '9007199254740999' };

test('requires isolated test chats unless all chats is explicitly enabled', () => {
  assert.throws(() => loadConfig({ ...cfg, PAMPA_ALLOWED_CHAT_IDS: '' }), /test chat IDs/);
  assert.throws(() => loadConfig({ ...cfg, PAMPA_ALLOW_ALL_CHATS: 'yes' }), /true or false/);
  assert.throws(() => loadConfig({ ...cfg, PAMPA_ALLOWED_CHAT_IDS: '-1001,bad' }), /Invalid ID/);
  const config = loadConfig(cfg);
  assert.ok(config.permits(-1001234567890));
  assert.ok(config.permits(456789));
  assert.ok(!config.permits(123));
  assert.ok(loadConfig({ ...cfg, PAMPA_ALLOW_ALL_CHATS: 'true' }).permits(123));
});

test('link and media settings validate strictly but stay optional', () => {
  const base = loadConfig(cfg);
  assert.equal(base.supportUrl, undefined);
  assert.equal(base.repoUrl, 'https://github.com/venombolteop/PampaRobot');
  const full = loadConfig({
    ...cfg,
    PAMPA_SUPPORT_URL: 'https://t.me/pampasupport',
    PAMPA_CHANNEL_URL: 'https://t.me/pampachannel',
    PAMPA_OWNER_URL: 'https://t.me/venombolte',
    PAMPA_START_IMG_URL: 'https://example.com/start.png',
  });
  assert.equal(full.supportUrl, 'https://t.me/pampasupport');
  assert.equal(full.startImgUrl, 'https://example.com/start.png');
  assert.equal(loadConfig({ ...cfg, PAMPA_AGE_VERIFY: 'on' }).ageVerify, true);
  assert.equal(loadConfig({ ...cfg, PAMPA_AGE_VERIFY: 'off' }).ageVerify, false);
  assert.equal(base.ageVerify, undefined);
  assert.throws(() => loadConfig({ ...cfg, PAMPA_AGE_VERIFY: 'maybe' }), /PAMPA_AGE_VERIFY/);
  assert.throws(() => loadConfig({ ...cfg, PAMPA_SUPPORT_URL: 't.me/nope' }), /PAMPA_SUPPORT_URL/);
});

test('invalid optional start image falls back without crashing or leaking its value', () => {
  for (const key of ['PAMPA_START_IMG_URL', 'PAMPA_START_MEDIA']) {
    for (const value of [
      'http://example.com/card.jpg',
      'https://example.com:wrong/card.jpg',
      'https://example.com/card image.jpg',
      'https://alice:secret@example.com/card.jpg',
    ]) {
      const result = loadConfig({ ...cfg, [key]: value });
      assert.equal(result.startImgUrl, undefined);
      assert.match(result.startImgWarning, new RegExp(key));
      assert.match(result.startImgWarning, /using the shared image API/);
      assert.doesNotMatch(result.startImgWarning, /alice|secret|example.com/);
    }
    const valid = loadConfig({ ...cfg, [key]: 'https://example.com/card.jpg?a=1&b=2' });
    assert.equal(valid.startImgUrl, 'https://example.com/card.jpg?a=1&b=2');
    assert.equal(valid.startImgWarning, undefined);
  }
  assert.equal(loadConfig({
    ...cfg, PAMPA_START_IMG_URL: 'https://example.org/main.jpg',
    PAMPA_START_MEDIA: 'https://example.org/legacy.jpg',
    PAMPA_SUPPORT_URL: 'http://example.com/support',
  }).startImgUrl, 'https://example.org/main.jpg');
  assert.equal(loadConfig({ ...cfg, PAMPA_SUPPORT_URL: 'http://example.com/support' }).supportUrl,
    'http://example.com/support');
});

test('validates credentials without revealing their contents', () => {
  assert.throws(() => loadConfig({ ...cfg, PAMPA_BOT_TOKEN: 'bad secret' }), error => {
    assert.match(error.message, /PAMPA_BOT_TOKEN/);
    assert.doesNotMatch(error.message, /bad secret/);
    return true;
  });
});

test('keeps emoji document IDs as strings without precision loss', () => {
  assert.equal(loadConfig({ ...cfg, PAMPA_EMOJI_CORE: marks.core }).emblems.core, marks.core);
  assert.throws(() => loadConfig({ ...cfg, PAMPA_EMOJI_CORE: '9223372036854775808' }), /custom emoji/);
});

const helpButtons = (view) => view.buttons.flat();
const helpTarget = (view, label) => helpButtons(view).find(button => button.label === label)?.callback;
const openHelpTarget = (target) => {
  assert.ok(target?.startsWith('pampa:help:'));
  const [route, arg] = target.slice('pampa:help:'.length).split(':');
  assert.ok(['menu', 'page', 'module'].includes(route), target);
  return route === 'module' ? helpModuleView(arg) : helpMenuView(route === 'menu' ? 0 : Number(arg));
};

test('help directory reaches every topic exactly once across clearly named pages', () => {
  const home = helpMenuView();
  let page = home;
  const ids = [];
  for (const title of ['Moderation & safety', 'Group tools & community', 'Media, fun & bot tools']) {
    assert.ok(page.quote.startsWith(title));
    const { content } = renderView(page, marks);
    assert.doesNotMatch(content, /<table/);
    assert.match(content, /<aside><i>.+<\/i><\/aside>/);
    assert.match(content, /style="danger" data="pampa:help:close"/);
    assert.ok(page.buttons.every(row => row.length <= 3));
    const current = helpButtons(page).filter(button => button.callback.startsWith('pampa:help:module:'));
    assert.ok(current.length < 11, 'do not cram every topic onto one screen');
    for (const button of current) {
      const view = openHelpTarget(button.callback);
      assert.equal(openHelpTarget(helpTarget(view, 'Back')).quote, page.quote);
      ids.push(button.callback.split(':').at(-1));
    }
    assert.equal(openHelpTarget(helpTarget(page, 'Home')).quote, home.quote);
    const next = openHelpTarget(helpTarget(page, 'Next'));
    assert.equal(openHelpTarget(helpTarget(next, 'Prev')).quote, page.quote);
    page = next;
  }
  assert.equal(page.quote, home.quote);
  assert.deepEqual(ids, helpModules.map(module => module.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(helpMenuView(Infinity).quote, home.quote);
});

test('usage alternates centered italic quotes and tables, with Prev Next Back Home', () => {
  for (const [index, module] of helpModules.entries()) {
    const view = helpModuleView(module.id);
    const { content, attachments } = renderView(view, marks);
    assert.ok(module.sections.length >= 2);
    const chunks = [...content.matchAll(/<aside><i>.*?<\/i><\/aside><table bordered striped compact>[\s\S]*?<\/table>/g)];
    assert.equal(chunks.length, module.sections.length, module.id);
    assert.equal((content.match(/<aside>/g) ?? []).length, chunks.length, 'no unpaired quote');
    assert.equal((content.match(/<table/g) ?? []).length, chunks.length, 'no unpaired table');
    assert.ok(chunks.every(chunk => chunk[0].includes('<th>COMMAND</th><th>USAGE</th>')));
    assert.equal(attachments, undefined);
    assert.equal(helpTarget(view, 'Prev'), 'pampa:help:module:' + helpModules.at(index - 1).id);
    assert.equal(helpTarget(view, 'Next'), 'pampa:help:module:' + helpModules[(index + 1) % helpModules.length].id);
    assert.equal(helpTarget(view, 'Home'), 'pampa:help:menu');
    assert.ok(helpButtons(view).every(button => Buffer.byteLength(button.callback) <= 64));
  }
  assert.match(renderView(helpModuleView('stickers'), marks).content, /\/kang/);
  assert.match(renderView(helpModuleView('warnings'), marks).content, /&lt;reply&gt;/);
  assert.equal(helpModuleView('nonsense').quote, helpMenuView().quote);
  assert.equal(helpModuleView('community').titleHtml, helpModuleView('karma').titleHtml);
});

test('direct help focuses the exact command and preserves a link to its full topic', () => {
  const view = helpQueryView('  /PACKKANG ');
  const card = renderView(view, marks).content;
  assert.match(card, /Usage for \/packkang/);
  assert.match(card, /Copy whole packs/);
  assert.match(card, /<code>\/packkang My Reactions<\/code>/);
  assert.match(card, /Reply to a sticker in the pack you want to copy, then confirm/);
  assert.doesNotMatch(card, /\/emojipackkang|Inspect, export/);
  assert.equal(helpTarget(view, 'Full topic'), 'pampa:help:module:stickers');
  assert.equal(helpQueryView('/getstickerid').lines?.[0], 'Usage for /getstickerid');
});

test('keyword results link to real modules, and unmatched text is not reflected', () => {
  const view = helpQueryView('sticker');
  const hits = helpButtons(view).filter(button => button.callback.includes(':module:'));
  assert.equal(hits[0].callback, 'pampa:help:module:stickers');
  assert.ok(hits.every(hit => openHelpTarget(hit.callback).detailSections?.length));
  assert.equal(helpTarget(view, 'Home'), 'pampa:help:menu');
  const unmatched = renderView(helpQueryView('<b>bogus</b>'), marks).content;
  assert.match(unmatched, /No matching topics/);
  assert.doesNotMatch(unmatched, /bogus/);
  assert.equal(helpQueryView('   ').quote, helpMenuView().quote);
});

test('every topic has a ready-to-copy example without repeating it under another subcommand', () => {
  for (const topic of helpModules) {
    assert.match(renderView(helpModuleView(topic.id), marks).content, /<code>\//, topic.id);
  }
  assert.match(renderView(helpQueryView('tmute'), marks).content, /<code>\/tmute 30m<\/code> · Reply/);
  const exportHelp = renderView(helpQueryView('faqpack'), marks).content;
  assert.equal((exportHelp.match(/<code>\/faqpack export/g) ?? []).length, 1);
  const escaped = renderView({ rows: [['Example', { type: 'code', text: '/help <b>', context: 'A & B' }]] });
  assert.match(escaped.content, /<code>\/help &lt;b&gt;<\/code> · A &amp; B/);
});

test('usage documents all registered commands including aliases', async () => {
  const groups = [
    ['moderation', 'modCommands'], ['community', 'noteCommands'], ['community', 'greetingCommands'],
    ['protection', 'protectionCommands'], ['fun', 'funCommands'], ['karma', 'karmaCommands'],
    ['couple', 'coupleCommands'], ['anime', 'animeCommands'], ['pokedex', 'pokedexCommands'],
    ['waifu', 'waifuCommands'], ['sticker-toolkit', 'stickerCommands'],
  ];
  const files = {"anchored-card": "../../dist/modules/pampa/ui/anchored-card.js", "banner": "../../dist/modules/pampa/ui/banner.js", "cards": "../../dist/modules/pampa/ui/cards.js", "delivery": "../../dist/modules/pampa/ui/delivery.js", "emoji-db": "../../dist/modules/pampa/ui/emoji-db.js", "help": "../../dist/modules/pampa/ui/help.js", "help-examples": "../../dist/modules/pampa/ui/help-examples.js", "image-deadline": "../../dist/modules/pampa/ui/image-deadline.js", "community": "../../dist/modules/pampa/community/community.js", "filter-delivery": "../../dist/modules/pampa/community/filter-delivery.js", "filter-media": "../../dist/modules/pampa/community/filter-media.js", "greetings": "../../dist/modules/pampa/community/greetings.js", "group-state": "../../dist/modules/pampa/community/group-state.js", "faqpack": "../../dist/modules/pampa/community/faqpack.js", "karma": "../../dist/modules/pampa/community/karma.js", "rewind": "../../dist/modules/pampa/community/rewind.js", "rules": "../../dist/modules/pampa/community/rules.js", "setup": "../../dist/modules/pampa/community/setup.js", "fixgroup": "../../dist/modules/pampa/moderation/fixgroup.js", "moderation": "../../dist/modules/pampa/moderation/moderation.js", "moderation-undo": "../../dist/modules/pampa/moderation/moderation-undo.js", "protection": "../../dist/modules/pampa/moderation/protection.js", "age": "../../dist/modules/pampa/media/age.js", "anime": "../../dist/modules/pampa/media/anime.js", "couple": "../../dist/modules/pampa/media/couple.js", "fun": "../../dist/modules/pampa/media/fun.js", "pokedex": "../../dist/modules/pampa/media/pokedex.js", "waifu": "../../dist/modules/pampa/media/waifu.js", "moment": "../../dist/modules/pampa/moment/moment.js", "moment-poster": "../../dist/modules/pampa/moment/moment-poster.js", "moment-remix-poster": "../../dist/modules/pampa/moment/moment-remix-poster.js", "moment-sticker": "../../dist/modules/pampa/moment/moment-sticker.js", "moment-themes": "../../dist/modules/pampa/moment/moment-themes.js", "pack-logs": "../../dist/modules/pampa/stickers/pack-logs.js", "pack-progress": "../../dist/modules/pampa/stickers/pack-progress.js", "sticker-pack-rpc": "../../dist/modules/pampa/stickers/sticker-pack-rpc.js", "sticker-source": "../../dist/modules/pampa/stickers/sticker-source.js", "sticker-toolkit": "../../dist/modules/pampa/stickers/sticker-toolkit.js", "sticker-transcode": "../../dist/modules/pampa/stickers/sticker-transcode.js", "chat-profile": "../../dist/modules/pampa/profiles/chat-profile.js", "profile": "../../dist/modules/pampa/profiles/profile.js", "profile-extras": "../../dist/modules/pampa/profiles/profile-extras.js", "runtime-logs": "../../dist/modules/pampa/diagnostics/runtime-logs.js", "sysinfo": "../../dist/modules/pampa/diagnostics/sysinfo.js", "index": "../../dist/modules/pampa/install.js", "commands": "../../dist/modules/pampa/commands.js"};
  const standalone = 'start grouphelp groupsettings rewind setup moment faqpack signal alive ping stats rules setrules clearrules id info chatinfo adminlist update updatestatus logs age'.split(' ');
  const registered = [...standalone, ...(await Promise.all(groups.map(async ([file, key]) =>
    (await import(files[file]))[key]))).flat()];
  const documented = new Set(helpModules.flatMap(module => module.sections.flatMap(section =>
    section.rows.flatMap(([syntax]) => [...syntax.matchAll(/(?:^|\s)\/([a-z]+)\b/g)].map(match => match[1])))));
  assert.deepEqual(registered.filter(name => !documented.has(name)), []);
});

test('button labels carry premium emoji tags raw, user text stays escaped', () => {
  setSmartEmojiEntries({ '✨': { ids: ['6321228382583397177'] } });
  const card = renderView({
    title: 'T', quote: 'q',
    buttons: [[{ label: `${pemoji('✨')} ${smallCaps('Go')}`, callback: 'x' }]],
  }, {});
  assert.match(card.content, /<tg-button[^>]*><tg-emoji emoji-id="\d+">✨<\/tg-emoji> ɢᴏ<\/tg-button>/);
  assert.doesNotMatch(card.content, /&lt;tg-emoji/, 'the tag must never leak as escaped text');
  const evil = renderView({
    title: 'T', quote: 'q',
    buttons: [[{ label: '<img src=x onerror=1>', callback: 'x' }]],
  }, {});
  assert.match(evil.content, /&lt;img src=x onerror=1&gt;/, 'user-derived labels stay escaped');
  setSmartEmojiEntries({});
});

test('start view embeds the image, introduces the bot and wires url buttons', () => {
  const links = {
    support: 'https://t.me/s', channel: 'https://t.me/c',
    repo: 'https://github.com/x/y', owner: 'https://t.me/o',
    botUsername: 'pampabot',
  };
  const view = startView('PampaRobot', links, 'https://example.com/start.png');
  assert.deepEqual(view.rows?.map(([label]) => label), ['Live stats', 'Media drops']);
  assert.ok(view.buttons?.flat().some(button => button.callback === 'pampa:help:stats'));
  const content = renderView(view, marks).content;
  assert.match(content, /^<figure><img src="https:\/\/example\.com\/start\.png" tg-spoiler\/><\/figure>/, 'remote image sits on top behind a spoiler');
  assert.match(content, /<h3>/, 'big brand heading');
  assert.match(content, /<a href="https:\/\/t.me\/pampabot">/, 'linked bot name');
  assert.match(content, /<tg-button type="url" style="primary" url="https:\/\/t.me\/c">/, 'channel url button');
  assert.match(content, /<tg-button type="url"[^>]*url="https:\/\/t.me\/pampabot\?startgroup=true">/, 'add-to-group button');
  assert.match(content, /<tg-button type="url"[^>]*url="https:\/\/t.me\/o">/, 'owner button');
  assert.match(content, /<tg-button type="url"[^>]*url="https:\/\/github.com\/x\/y">/, 'repo button');
  assert.match(content, /data="pampa:help:menu"/, 'help callback');
  const bare = renderView(startView('PampaRobot', {}), {}).content;
  assert.doesNotMatch(bare, /<figure>/);
  assert.doesNotMatch(bare, /18\+/, 'no age text is printed around the artwork');
  assert.doesNotMatch(bare, /type="url"/, 'no url buttons without links');
  assert.match(bare, /data="pampa:help:menu"/);
});

test('ping and stats cards report the real server', () => {
  const ping = pingView(0.4, 90 * 60_000, 74);
  assert.match(renderView(ping).content, /1 ms/);
  assert.doesNotMatch(renderView(ping).content, /<figure>/);
  assert.match(renderView(ping).content, /1ʜ 30ᴍ|1h 30m/);
  assert.equal(formatUptime(86_400_000 + 3_600_000), '1d 1h');
  const info = {
    platform: 'Ubuntu 24.04.1 LTS', kernel: 'Linux 6.8.0-1071-oracle', arch: 'x86_64',
    ramUsedGiB: 6.5, ramTotalGiB: 114.9, coresPhysical: 35, coresLogical: 70, cpuGhz: 2.7,
    diskUsedGiB: 1068, diskTotalGiB: 9691.6, nodeVersion: 'v24.23.0', mtCuteVersion: '0.32.9',
  };
  const stats = statsView(info, {
    chats: 2, notes: 5, warnings: 1, filters: 3, approvals: 4, karma: 6, afk: 0,
    username: 'pampabot', uptimeMs: 61_000, rssMb: 70,
  });
  const content = renderView(stats, {}).content;
  assert.doesNotMatch(content, /<figure>/);
  assert.match(content, /ꜱᴇʀᴠᴇʀ/, 'server section');
  assert.match(content, /Ubuntu 24\.04\.1 LTS/);
  assert.match(content, /Linux 6\.8\.0-1071-oracle/);
  assert.match(content, /x86_64/);
  assert.match(content, /6\.5 \/ 114\.9 GiB/);
  assert.match(content, /35 \/ 70/);
  assert.match(content, /2\.7 GHz/);
  assert.match(content, /1068 \/ 9691\.6 GiB/);
  assert.match(content, /<h4>/, 'section headings');
  assert.ok((content.match(/<h4>/g) ?? []).length >= 4, 'server, versions, bot overview');
  assert.match(content, /ᴍᴛᴄᴜᴛᴇ<\/b><\/td><td>0\.32\.9/, 'version names the mtcute library');
  assert.ok(content.includes('<a href="https://t.me/pampabot">@pampabot</a>'));
  assert.ok(content.includes('ᴜᴘᴛɪᴍᴇ') || content.includes('Uptime'));

  // VM case: no physical topology and no detectable clock → honest rows only.
  const vm = statsView({ ...info, coresPhysical: null, cpuGhz: null }, {
    chats: 1, notes: 0, warnings: 0, filters: 0, approvals: 0, karma: 0, afk: 0,
    uptimeMs: 1000, rssMb: 60,
  });
  const vmContent = renderView(vm, {}).content;
  assert.match(vmContent, /vCPU/, 'logical cores shown when physical is unknown');
  assert.doesNotMatch(vmContent, /0 GHz/, 'never show a zero clock');
  assert.ok(!vmContent.includes('null'), 'no raw nulls leak into cards');
});

test('system info collector reads this machine', async () => {
  const info = await collectSystemInfo('.');
  assert.ok(info.coresLogical >= (info.coresPhysical ?? 1) && (info.coresPhysical === null || info.coresPhysical >= 1));
  assert.ok(info.ramTotalGiB > 0);
  assert.ok(info.diskTotalGiB >= info.diskUsedGiB);
  assert.match(info.nodeVersion, /^v\d+/);
  assert.match(info.mtCuteVersion, /^\d+\.\d+/);
  assert.ok(info.platform.length > 0);
  assert.ok(info.kernel.length > 0);
  assert.ok(['x86_64', 'aarch64', 'armv7l', info.arch].includes(info.arch));
  if (info.cpuGhz !== null) assert.ok(info.cpuGhz > 0.5 && info.cpuGhz < 6, 'detected clock is plausible');
});

test('smallCaps and pemoji build the Venom lettering', () => {
  setSmartEmojiEntries({});
  assert.equal(smallCaps('Help'), 'ʜᴇʟᴘ');
  assert.equal(smallCaps('Admin'), 'ᴀᴅᴍɪɴ');
  assert.equal(pemoji('✨'), '✨', 'without a loaded db, plain char');
  setSmartEmojiEntries({ '✨': { ids: ['42'] } });
  assert.equal(pemoji('✨'), '<tg-emoji emoji-id="42">✨</tg-emoji>');
  setSmartEmojiEntries({});
});

test('rules render literally and stay per-group', () => {
  const group = rulesView(true, ' First line\r\n<tg-button> & no spam ');
  assert.match(renderView(group).content, /&lt;tg-button&gt; &amp; no spam/);
  assert.doesNotMatch(renderView(rulesView(false, 'other group rules')).content, /other group rules/);
});

test('one Unicode fallback on explicit emoji rejection, preserving rich layout', async () => {
  const attempts = [];
  const result = await deliverView(startView('PampaRobot', {}), marks, async card => {
    attempts.push(card.content);
    if (attempts.length === 1) throw new Error('400: CUSTOM_EMOJI_INVALID');
    return 'sent';
  });
  assert.equal(result, 'sent');
  assert.equal(attempts.length, 2);
  assert.match(attempts[0], /tg:\/\/emoji/);
  assert.doesNotMatch(attempts[1], /tg:\/\/emoji/);
  assert.match(attempts[1], /<tg-button-row/);
});

test('does not retry an ambiguous send or an unrelated transport failure', async () => {
  let attempts = 0;
  await assert.rejects(deliverView(helpMenuView(), marks, async () => {
    attempts++;
    throw new Error('timeout');
  }), /timeout/);
  assert.equal(attempts, 1);
});

test('emoji JSON supports partial maps and env overrides without coercing document IDs', () => {
  const file = parseEmojiJson(JSON.stringify({ core: marks.core, guide: marks.guide }));
  assert.deepEqual(file, { core: marks.core, guide: marks.guide });
  assert.deepEqual(resolveEmblems({ core: marks.signal, guide: undefined }, file), {
    core: marks.signal, guide: marks.guide, signal: undefined,
  });
  assert.throws(() => parseEmojiJson('{"core":9007199254740993}'), /in quotes/);
  assert.throws(() => parseEmojiJson('{"core":"9223372036854775808"}'), /in quotes/);
  assert.throws(() => parseEmojiJson('{"tokens":[]}'), /at least one/);
});
test('accepts an on-disk emoji file and rejects a missing explicit path', async () => {
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = await mkdtemp(join(tmpdir(), 'pampa-emoji-test-'));
  try {
    const file = join(dir, 'marks.json');
    await assert.rejects(loadEmojiFile(file), /Could not open/);
    await writeFile(file, JSON.stringify({ signal: marks.signal }));
    assert.deepEqual(await loadEmojiFile(file), { signal: marks.signal });
    await writeFile(file, 'x'.repeat(16385));
    await assert.rejects(loadEmojiFile(file), /16 KiB/);
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

test('structured cards default to compact tables while simple replies stay short', () => {
  const summary = renderView({ title: 'Protection', rows: [['Action', '<on>']] });
  assert.match(summary.content, /<table bordered striped compact><tr><th>DETAIL<\/th><th>VALUE<\/th>/);
  assert.match(summary.content, /&lt;on&gt;/);
  assert.doesNotMatch(renderView({ title: 'OK', lines: ['One short line.'] }).content, /<table/);
  const list = renderView({ title: 'List', rows: Array.from({ length: 40 }, (_, i) => [String(i), 'On']) });
  assert.equal(list.content.match(/<table/g).length, 2);
  assert.match(list.content, /<b>39<\/b>/);
});

test('default, raw and safe-section table rows pick catalog-backed icons without touching data cells', () => {
  setSmartEmojiEntries({ '👤': { ids: ['123'] }, '🔹️': { ids: ['456'] }, '<b>⚡</b>': { ids: ['999'] } });
  try {
    const view = {
      rows: [['Member', '<plain>'], ['Other', '⚡ unchanged']],
      sections: [{ titleHtml: 'Stats', rows: [['⚙ CPU', '8'], ['<tg-emoji emoji-id="789">🛡</tg-emoji> Platform', 'Linux']] }],
      detailSections: [{ title: 'Extra', iconEmoji: '🧩', rows: [['Profile', 'A user']] }],
    };
    const { content } = renderView(view);
    assert.match(content, /<tg-emoji emoji-id="123">👤<\/tg-emoji> Member/);
    assert.match(content, /<tg-emoji emoji-id="456">[^<]+<\/tg-emoji> Other/);
    assert.match(content, /<tg-emoji emoji-id="456">[^<]+<\/tg-emoji> CPU/);
    assert.match(content, /<td>⚡ unchanged<\/td>/);
    assert.match(content, /<td>&lt;plain&gt;<\/td>/);
    assert.equal((content.match(/emoji-id="789"/g) ?? []).length, 1);
    assert.doesNotMatch(content, /emoji-id="999"/);
    assert.match(pemoji('⚡'), /<tg-emoji emoji-id="456">/);
  } finally {
    setSmartEmojiEntries({});
  }
});

test('native Telegram profile images render as reusable attachments and fail back to the rich card', async () => {
  const nativePhoto = { _: 'inputPhoto', id: {}, accessHash: {}, fileReference: new Uint8Array() };
  const view = { title: 'Telegram profile', nativePhoto, rows: [['User ID', '51']] };
  const attempts = [];
  const card = await deliverView(view, {}, async item => {
    attempts.push(item);
    if (attempts.length === 1) throw new Error('FILE_REFERENCE_EXPIRED');
    return item;
  });
  assert.equal(attempts[0].attachments.profile, nativePhoto);
  assert.match(attempts[0].content, /tg:\/\/photo\?id=profile/);
  assert.equal(card.attachments, undefined);
  assert.match(card.content, /User ID/);
});
