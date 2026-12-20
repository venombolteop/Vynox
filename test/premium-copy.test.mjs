import test from 'node:test';
import assert from 'node:assert/strict';
import { makePalette, premiumIcon } from '../dist/ui/emoji.js';
import { smallCapsText, styleRichUi } from '../dist/ui/small-caps.js';
import { renderUi } from '../dist/ui/telegram-rich.js';
import { info, lyricsCard, playerCard } from '../dist/ui/cards.js';
import { renderView, rulesView } from '../dist/modules/pampa/ui/cards.js';
import { setSmartEmojiEntries, pemoji } from '../dist/modules/pampa/ui/emoji-db.js';
import { themedGroupReply } from '../dist/modules/pampa/ui/replies.js';
import { funCommand } from '../dist/modules/pampa/media/fun.js';
import { _normalizeInputRichMessage } from '../node_modules/@mtcute/core/highlevel/methods/messages/normalize-rich-message.js';

const catalogue = { '🔹': { ids: ['5420000000000000042'] }, '📖': { ids: ['5420000000000000123'] } };
const id = '5420000000000000042';
const { palette } = makePalette(catalogue);
const finish = markup => renderUi(markup, async card => card.content, undefined, undefined, palette);
const group = view => styleRichUi(renderView(view, {}, true).content, { styleButtons: false, icon: role => pemoji(role === 'QUEUE' ? '📋' : 'ℹ️') });

test('UI prose is styled without altering commands, placeholders, runtimes or links', () => {
  const sample = smallCapsText('Try (/play), /loop off, /save <Note Name> and /logger disable. MTProto · Node.js · https://example.org/MyCase · @Some_User');
  assert.match(sample, /^ᴛʀʏ \(\/play\), \/loop off, \/save <Note Name>/);
  assert.match(sample, /\/logger disable\. MTProto · Node\.js · https:\/\/example.org\/MyCase · @Some_User$/);
});

test('music receipt labels, bot-authored results, spoiler-safe header and footer use the catalogue', async () => {
  const rendered = await finish(info('Playback unavailable', 'Try /play with a track link.', palette));
  assert.match(rendered, new RegExp('<aside><i><tg-emoji emoji-id="' + id));
  assert.match(rendered, /<th><tg-emoji[^>]+>[^<]+<\/tg-emoji> ᴅᴇᴛᴀɪʟ/);
  assert.match(rendered, /<td>ᴛʀʏ \/play ᴡɪᴛʜ ᴀ ᴛʀᴀᴄᴋ ʟɪɴᴋ\.<\/td>/);
  const track = { source: 'sample', title: 'A Real Song', artist: 'Actual Artist', requestedBy: 12, label: 'Pascal Name' };
  const player = await finish(playerCard({ current: track, paused:false, pending:[], elapsed:2, loop:'off', run:'1234567890abcdef', votes:0 }, palette));
  assert.match(player, /A Real Song[\s\S]+Actual Artist[\s\S]+Pascal Name/);
  assert.match(player, /emoji-id="5420000000000000042"[^]*ᴘᴀᴜꜱᴇ/);
  const lyric = await finish(lyricsCard('Song Name', 'Line One\nAnd Line Two', palette));
  assert.match(lyric, /<p>Line One<br\/>And Line Two<\/p>/);
});

test('Pampa runtime paragraphs and buttons get premium styling while authored rules and button names do not', async (t) => {
  setSmartEmojiEntries(catalogue);
  t.after(() => setSmartEmojiEntries({}));
  const styled = group({ title: 'Group Help', quote: 'Choose a topic', featured: 'Use /grouphelp to browse.',
    lines: ['Pick a topic below.'], buttons: [[{ label: 'Next', symbol: '›', callback: 'pampa:TEST' }]] });
  assert.match(styled, /<p><b><tg-emoji[^>]*>[^<]*<\/tg-emoji> ᴜꜱᴇ \/grouphelp/);
  assert.match(styled, /<p><tg-emoji[^>]*>[^<]*<\/tg-emoji> ᴘɪᴄᴋ/);
  assert.match(styled, /data="pampa:TEST"><tg-emoji[^>]*>[^<]*<\/tg-emoji> ɴᴇxᴛ/);
  assert.equal((await _normalizeInputRichMessage({}, { _: 'inputPeerChat', chatId: 9 }, { type: 'html', content: styled }, {}))._, 'inputRichMessageHTML');
  const rules = group(themedGroupReply(rulesView(true, 'Use Real Name & Respect Others.')));
  assert.match(rules, /<p>Use Real Name &amp; Respect Others\.<\/p>/);
  const authored = group(funCommand('hyperlink', 'My Label https://example.org/Path'));
  assert.match(authored, /url="https:\/\/example.org\/Path">🔗 My Label<\/tg-button>/);
  assert.match(premiumIcon('SEARCH', palette), new RegExp(id));
});
