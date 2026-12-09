import test from 'node:test';
import assert from 'node:assert/strict';
import { smallCapsText, styleRichUi } from '../dist/ui/small-caps.js';
import { linkedTrack } from '../dist/ui/track-link.js';
import { renderUi } from '../dist/ui/telegram-rich.js';
import { lyricsCard, browseCard, searchCard, playerCard } from '../dist/ui/cards.js';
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
