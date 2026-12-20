import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplyAnchors } from '../dist/bot/reply-anchors.js';
import { explicitSameChatTarget, recoverGroupReply, replyThreadId } from '../dist/bot/recover-reply.js';
import { ReplyTargetMissing, stableReply } from '../dist/ui/telegram-rich.js';

const chat = { id: -100001, type: 'chat', chatType: 'supergroup', isForum: true };
const peer = { _: 'inputPeerChannel', channelId: 1, accessHash: 1n };
const forumMessage = (id, topic) => ({ id, chat, isTopicMessage: true, replyToMessage: { threadId: topic } });

test('expired command and cached anchors recover from a verified nearby message in the exact forum topic', async () => {
  const anchors = new ReplyAnchors();
  const attempts = [];
  const tg = {
    async getMessages(target, ids) {
      assert.equal(target, peer);
      assert.ok(ids.length <= 9);
      assert.ok(!ids.includes(222));
      return [forumMessage(219, 99), { ...forumMessage(218, 90), chat: { ...chat, id: -9 } },
        { ...forumMessage(217, 90), isScheduled: true }, forumMessage(216, 90)];
    },
  };
  const context = { chatId: chat.id, peer, scope: 90, command: 222 };
  const result = await stableReply(222, 221, async id => {
    attempts.push([id, replyThreadId(context.scope, id)]);
    if (id !== 216) throw Object.assign(new Error('not found'), { text: 'REPLY_MESSAGE_ID_INVALID' });
    return 'rich-card';
  }, [220], tried => recoverGroupReply(tg, anchors, context, tried));
  assert.deepEqual(attempts, [[221, 90], [222, 90], [220, 90], [216, 90]]);
  assert.deepEqual(result, { sent: 'rich-card', replyTo: 216 });
});

test('a verified topic creation message is a valid last anchor without its own top message ID', async () => {
  const root = { id: 90, chat, isService: true, raw: { _: 'messageService', action: { _: 'messageActionTopicCreate' } } };
  const seen = await recoverGroupReply({ getMessages: async () => [root] }, new ReplyAnchors(),
    { chatId: chat.id, peer, scope: 90, command: 222 }, [222]);
  assert.deepEqual(seen, [90]);
  assert.equal(replyThreadId(90, 90), undefined);
  assert.equal(replyThreadId(1, 88), undefined);
  assert.equal(explicitSameChatTarget({ replyToMessage: { origin: 'cross_chat', id: 6 } }), undefined);
});

test('basic group fallback never probes adjacent IDs and waits only for a genuine message in that group', async () => {
  const anchors = new ReplyAnchors();
  const basic = { id: -23, type: 'chat', chatType: 'group' };
  const waiting = recoverGroupReply({ getMessages: async () => assert.fail('never guess basic-group IDs') }, anchors,
    { chatId: basic.id, peer: { _: 'inputPeerChat', chatId: 23 }, scope: 0, command: 221 }, [221]);
  anchors.remember({ id: 222, chat: { ...basic, id: -24 }, text: 'other group' });
  anchors.remember({ id: 223, chat: basic, text: '/play another' });
  anchors.remember({ id: 224, chat: basic, text: 'a normal message' });
  assert.deepEqual(await waiting, [224]);
  const gone = anchors.waitFor(basic.id, 0, [224], 5000);
  anchors.leave(basic.id);
  assert.equal(await gone, undefined);
});

test('reply fallback distinguishes a precheck failure from Telegram rejection and never retries a timeout', async () => {
  class MtMessageNotFoundError extends Error {}
  await assert.rejects(stableReply(222, undefined, async id => {
    if (id === 222) throw new MtMessageNotFoundError();
    throw Object.assign(new Error('no reply'), { text: 'REPLY_TO_INVALID' });
  }, [], async () => [221]), error => error instanceof ReplyTargetMissing && error.precheck === 1 && error.rejected === 1);
  await assert.rejects(stableReply(222, undefined, async () => { throw new Error('timeout'); }, [221],
    () => assert.fail('an unconfirmed mutation must not retry')), /timeout/);
});
