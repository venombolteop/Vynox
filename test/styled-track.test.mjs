import test from 'node:test';
import assert from 'node:assert/strict';
import { formatIst } from '../dist/ui/clock.js';
import { smallCapsText, styleRichUi } from '../dist/ui/small-caps.js';
import { linkedTrack } from '../dist/ui/track-link.js';
import { currentPanel } from '../dist/ui/player-panel.js';
import { renderUi } from '../dist/ui/telegram-rich.js';
import { lyricsCard, browseCard, searchCard, playerCard, playerTiming } from '../dist/ui/cards.js';
import { actionReceipt, voteReceipt } from '../dist/ui/replies.js';

const track = {source:'api',id:'7lCDEYXw3mM',title:'Dil: Shreya Version & Remix',artist:'T-Series',requestedBy:3,label:'TestUser',seconds:90};
const view ={current:track,paused:false,pending:[track],run:'0123456789abcdef',elapsed:24,loop:'off',votes:0};
const card = text => styleRichUi(text);
const link = 'href="https://www.youtube.com/watch?v=7lCDEYXw3mM">Dil: Shreya Version &amp; Remix</a>';

test('small-cap UI preserves Telegram usernames, URL attributes, commands and authored text', async () => {
  const raw = '<h4>Music Help @SomeUser</h4><aside><i>Try /queue · https://example.org/Go</i></aside><table><tr><th>Detail</th><th>Value</th></tr><tr><td><b>Username</b></td><td><a href="https://t.me/SomeUser">@SomeUser</a></td></tr><tr><td><b>Status</b></td><td>Online</td></tr></table><p>Some Lyrics</p><tg-button data="Value_CASE">Music Menu</tg-button>';
  let styled;
  await renderUi(raw, async rich => { styled = rich.content; });
  assert.ok(styled.includes(smallCapsText('Music Help') + ' @SomeUser'));
  assert.ok(styled.includes(smallCapsText('Online')));
  assert.match(styled, /data="Value_CASE"/);
  assert.match(styled, /https:\/\/example.org\/Go/);
  assert.match(styled, /\/queue/);
  assert.match(styled, /<p>Some Lyrics<\/p>/);
  assert.match(styled, /href="https:\/\/t.me\/SomeUser">@SomeUser<\/a>/);
  const nick = '<h3>Actual Group Title</h3><h4>Chat settings</h4>';
  assert.match(styleRichUi(nick,{firstHeadingIsData:true}), /<h3>Actual Group Title<\/h3>/);
  assert.doesNotMatch(styleRichUi(nick,{firstHeadingIsData:true}), /Chat settings/);
});

test('all track-bearing music cards keep the original title and link validated video IDs', () => {
  for (const rendered of [playerCard(view,{}),playerCard(view,{},true),lyricsCard(track,'Line By Line',{}),
    searchCard([track],'key',{},'Spotify · Some Exact Title'),browseCard([track],{}),
    actionReceipt({},'pause',view),voteReceipt({},track,2,false)]) {
    assert.ok(card(rendered).includes(link), rendered);
  }
  assert.ok(card(searchCard([track],'key',{},'Spotify · Some Exact Title')).includes('Some Exact Title'));
  assert.equal(linkedTrack({...track,source:'telegram'}),'Dil: Shreya Version &amp; Remix');
  assert.equal(linkedTrack({...track,id:'../unsafe'}),'Dil: Shreya Version &amp; Remix');
});

test('player buttons prefer catalog emoji without adding a separate video link button', () => {
  const card = playerCard(view, { PAUSE: '10', SKIP: '20', STOP: '30', QUEUE: '40' });
  for (const id of ['10', '20', '30', '40']) assert.match(card, new RegExp('<tg-button[^>]*><tg-emoji emoji-id="' + id + '"'));
  assert.ok(card.includes(link));
  assert.doesNotMatch(card, /Open video|type="url"/);
  assert.match(playerCard(view, {}), />Ⅱ Pause<\/tg-button>/);
});

test('displayed wall-clock timestamps use IST across midnight, not the server timezone', () => {
  assert.equal(formatIst(Date.UTC(2026, 11, 9, 20, 59, 2)), '2026-12-10 02:29:02 IST');
  assert.equal(formatIst(Date.UTC(2026, 11, 9, 20, 59, 2), 'date'), '2026-12-10 IST');
  assert.equal(formatIst(Infinity), 'Not available');
});

test('Now Playing puts the linked title in the table and progress in its own rich row', () => {
  const output = playerCard(view, { CLOCK: '10' });
  const body = output.slice(0, output.indexOf('<tg-button-row'));
  assert.match(body, /<table[^>]*>[\s\S]*<b>Title<\/b><\/td><td><a href="https:\/\/www.youtube.com/);
  assert.doesNotMatch(body, /[▰▱]|0:24/);
  assert.match(output, /<tg-button-row align="center"><tg-button[^>]+data="vm:0123456789abcdef:progress"><tg-emoji emoji-id="10">[^<]+<\/tg-emoji> 0:24 ▰▰▱▱▱▱▱▱▱▱ 1:30<\/tg-button><\/tg-button-row>/);
  assert.doesNotMatch(playerCard(view, {}, true), /:progress/);
  assert.match(playerCard({ ...view, current: { ...track, seconds: undefined } }), /:progress"[^>]*>[^<]*0:24 elapsed/);
  assert.deepEqual(playerTiming({ ...view, paused: true, elapsed: 150 }), {
    label: '1:30 ▰▰▰▰▰▰▰▰▰▰ 1:30', notice: 'Paused · 1:30 / 1:30',
  });
});

test('older player controls reuse the spoiler cover without applying stale edits', async () => {
  const photo = { _: 'inputPhoto', id: 12n, accessHash: 20n, fileReference: Buffer.from([1]) };
  const before = { ...view, paused: true };
  const stable = await currentPanel(before, () => ({ ...before, elapsed: 25 }), async source => {
    assert.equal(source.id, track.id);
    return photo;
  });
  await renderUi(playerCard(stable.view), async rich => {
    assert.match(rich.content, /tg:\/\/photo\?id=track-cover" tg-spoiler/);
    assert.match(rich.content, /:progress/);
    assert.equal(rich.attachments['track-cover'], photo);
  }, undefined, stable.photo);
  assert.equal(await currentPanel(before, () => ({ ...before, run: 'new' }), async () => photo), undefined);
  assert.equal(await currentPanel(before, () => ({ ...before, paused: false }), async () => photo), undefined);
  assert.equal((await currentPanel(before, () => before, async () => { throw new Error('no art'); })).photo, undefined);
  assert.equal((await currentPanel(before, () => before, async () => assert.fail('queue is text only'), true)).photo, undefined);
});
