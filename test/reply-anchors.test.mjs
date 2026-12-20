import test from 'node:test';
import assert from 'node:assert/strict';
import { ReplyAnchors, replyScope } from '../dist/bot/reply-anchors.js';
import { acknowledgedCustomEmoji, richReceiptIssue } from '../dist/bot/rich-receipts.js';

const group = { id: -10001, type: 'chat', chatType: 'supergroup' };
const forum = { ...group, isForum: true };

test('fallback prioritizes existing real messages, never borrows from another group or forum topic', () => {
  let now = 1000;
  const anchors = new ReplyAnchors(() => now);
  const record = (id, chat = group, properties = {}) => anchors.remember({ id, chat, text: 'Hello', ...properties });
  record(5);
  record(9, group, { text: '/play this' });
  record(10, group, { isOutgoing: true });
  record(11, group, { isService: true });
  record(15, { ...group, id: -10002 });
  record(16, forum, { isTopicMessage: true, replyToMessage: { threadId: 4 } });
  record(17, forum, { isTopicMessage: true, replyToMessage: { threadId: 6 } });
  record(18, forum);
  record(19, forum, { isTopicMessage: true });
  assert.deepEqual(anchors.before(group.id, 0, 20), [5, 9]);
  assert.deepEqual(anchors.before(group.id, 4, 20), [16]);
  assert.deepEqual(anchors.before(group.id, 6, 20), [17]);
  assert.deepEqual(anchors.before(group.id, 1, 20), [18]);
  assert.deepEqual(anchors.before(group.id, undefined, 20), []);
  assert.deepEqual(anchors.before(-10002, 0, 20), [15]);
  assert.equal(replyScope({ chat: forum, isTopicMessage: true, replyToMessage: null }), undefined);
  anchors.leave(group.id);
  assert.deepEqual(anchors.before(group.id, 4, 20), []);
  now += 16 * 60_000;
  assert.deepEqual(anchors.before(-10002, 0, 20), []);
});

test('diagnostics distinguish a sent card without a reply from Telegram reducing custom emoji', () => {
  const raw = { _: 'richMessage', blocks: [{ _: 'pageBlockTable', rows: [[{ _: 'textCustomEmoji' }]] },
    { _: 'pageBlockRichMessageButtonRow', buttons: [{ text: { _: 'textCustomEmoji' } }] }] };
  assert.equal(acknowledgedCustomEmoji(raw), 2);
  const msg = { replyToMessage: { origin: 'same_chat', id: 4 }, richMessage: { raw }, entities: [] };
  assert.equal(richReceiptIssue(msg, 2, true), undefined);
  assert.equal(richReceiptIssue(msg, 3, true), 'custom-emoji-count-reduced');
  assert.equal(richReceiptIssue(msg, 0, true), 'catalogue-empty-for-card');
  assert.equal(richReceiptIssue({ ...msg, replyToMessage: null }, 2, true), 'reply-not-confirmed');
});

test('cleanup only uses an older stable anchor in the same chat and topic', () => {
  let now = 1000;
  const anchors = new ReplyAnchors(() => now);
  anchors.remember({ id: 8, chat: group, text: '/play previous' });
  assert.equal(anchors.cleanupBefore(group.id, 0, 10), undefined);
  anchors.remember({ id: 5, chat: group, text: 'Previous message' });
  anchors.add(group.id, 0, 25);
  assert.equal(anchors.cleanupBefore(group.id, 0, 10), 5);
  assert.equal(anchors.cleanupBefore(group.id, 2, 10), undefined);
  assert.equal(anchors.cleanupBefore(-10002, 0, 10), undefined);
  now += 16 * 60_000;
  assert.equal(anchors.cleanupBefore(group.id, 0, 10), undefined);
});
