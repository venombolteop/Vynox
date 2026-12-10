import test from 'node:test';
import assert from 'node:assert/strict';
import { maintainPlayerReply } from '../dist/bot/player-reply.js';
import { renderPlayerUi } from '../dist/ui/telegram-rich.js';
import { ReplyAnchors } from '../dist/bot/reply-anchors.js';
import { cleanHandledCommand } from '../dist/bot/command-cleanup.js';
import { playerCard } from '../dist/ui/cards.js';

test('an explicitly missing card gets a verified anchored replacement', async () => {
  const events = [];
  await maintainPlayerReply({
    canRecoverRich: true, stillCurrent: () => true,
    edit: async () => { throw { text: 'MESSAGE_ID_INVALID' }; }, needsRichRepair: () => false,
    findTargets: async () => [12, 15, 16],
    sendReply: async id => {
      events.push(id);
      if (id === 12) throw { text: 'REPLY_MESSAGE_ID_INVALID' };
      return 99;
    },
    uncertainty: () => assert.fail('not uncertain'),
    replace: (id, rich, anchor) => events.push([id, rich, anchor]),
  });
  assert.deepEqual(events, [12, 15, [99, false, 15]]);
});

test('an unconfirmed send never tries a second message', async () => {
  const events = [];
  await maintainPlayerReply({
    canRecoverRich: true, stillCurrent: () => true,
    edit: async () => { throw { text: 'MESSAGE_ID_INVALID' }; }, needsRichRepair: () => false,
    findTargets: async () => [12, 15],
    sendReply: async id => { events.push(id); throw new Error('transport timeout'); },
    uncertainty: () => events.push('stop'), replace: () => assert.fail('not confirmed'),
  });
  assert.deepEqual(events, [12, 'stop']);
});

test('normal rich edits stay in place; a confirmed visual downgrade can repair once', async () => {
  const events = [];
  const io = {
    canRecoverRich: true, stillCurrent: () => true,
    edit: async () => { events.push('edit'); return 3; }, needsRichRepair: () => true,
    findTargets: async () => [12],
    sendReply: async id => { events.push(id); return 99; },
    replace: (id, rich) => events.push([id, rich]), uncertainty: () => assert.fail('not uncertain'),
  };
  await maintainPlayerReply({ ...io, needsRichRepair: () => false });
  await maintainPlayerReply(io);
  await maintainPlayerReply({ ...io, canRecoverRich: false });
  assert.deepEqual(events, ['edit', 'edit', 12, [99, true], 'edit']);
});

test('strict player renders never retry a rejected premium emoji as a normal emoji', async () => {
  let calls = 0;
  await assert.rejects(renderPlayerUi('<h4><tg-emoji emoji-id="123">🎵</tg-emoji> Now Playing</h4>', async body => {
    calls++;
    assert.match(body.content, /<tg-emoji emoji-id="123">/);
    throw Object.assign(new Error('rejected'), { text: 'CUSTOM_EMOJI_NOT_ALLOWED' });
  }), /rejected/);
  assert.equal(calls, 1);
});

test('recovery can use newer observed messages but never another forum topic', () => {
  const registry = new ReplyAnchors();
  registry.add(-10, 30, 250);
  registry.add(-10, 30, 260);
  registry.add(-10, 40, 270);
  registry.add(-11, 30, 280);
  assert.deepEqual(registry.recent(-10, 30, [250]), [260]);
  assert.deepEqual(registry.recent(-10, undefined), []);
});

test('command cleanup and later anchor deletion do not stop rich edits on the same card', async () => {
  const command = 17, anchor = 16, card = 18;
  const live = new Set([command, anchor, card]);
  const trace = [];
  // The initial rich reply uses a separate anchor before command cleanup.
  trace.push(['reply', anchor, card]);
  await cleanHandledCommand(command, card, async id => { assert.equal(id, command); live.delete(id); });
  const input = { source: 'api', id: '7lCDEYXw3mM', title: 'Song', seconds: 200 };
  for (const elapsed of [25, 40, 55]) {
    if (elapsed === 40) live.delete(anchor);
    const markup = playerCard({ current: input, elapsed, pending: [], run: '0123456789abcdef' }, { CLOCK: '123', MUSIC: '123' });
    await maintainPlayerReply({
      canRecoverRich: true, stillCurrent: () => true,
      edit: () => renderPlayerUi(markup, async body => {
        assert.equal(live.has(card), true);
        assert.match(body.content, /0:(25|40|55)/);
        assert.match(body.content, /tg-emoji|icon-emoji-id/);
        trace.push(['edit', card, elapsed, live.has(anchor)]);
        return { rich: true, replyTo: live.has(anchor) ? anchor : undefined };
      }),
      needsRichRepair: result => !result.rich,
      findTargets: async () => assert.fail('no lookup needed for a successful edit'),
      sendReply: async () => assert.fail('must edit the same card'),
      uncertainty: () => assert.fail('unexpected uncertainty'),
      replace: () => assert.fail('unexpected replacement'),
    });
  }
  assert.deepEqual(trace, [['reply', 16, 18], ['edit', 18, 25, true], ['edit', 18, 40, false], ['edit', 18, 55, false]]);
});
