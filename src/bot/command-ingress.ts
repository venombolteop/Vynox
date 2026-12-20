import { getMarkedPeerId, type TelegramClient } from '@mtcute/node';
import { readBotCommand } from './command-input.js';
import { beginCommandTrace, markCommandTrace, rememberPlaybackDetail } from '../modules/pampa/diagnostics/runtime-logs.js';

type RawListener = Parameters<TelegramClient['onRawUpdate']['add']>[0];

/** Observe, never dispatch, an inbound playback command before requiring a parsed chat. */
export function observePlaybackIngress(client: Pick<TelegramClient, 'onRawUpdate'>, handles: readonly string[], signal?: AbortSignal): void {
  if (signal?.aborted) return;
  const listener: RawListener = info => {
    try { tracePlaybackIngress(info, handles); }
    catch { /* An optional observer must not stop later MTProto listeners. */ }
  };
  client.onRawUpdate.add(listener);
  signal?.addEventListener('abort', () => client.onRawUpdate.remove(listener), { once: true });
}

export function tracePlaybackIngress({ update, peers }: Parameters<RawListener>[0], handles: readonly string[]) {
  const type = update._;
  if (type !== 'updateNewMessage' && type !== 'updateNewChannelMessage' &&
      type !== 'updateEditMessage' && type !== 'updateEditChannelMessage' &&
      type !== 'updateNewScheduledMessage') return;
  const raw = update.message;
  if (raw._ !== 'message' || raw.out || raw.post || raw.peerId._ === 'peerUser') return;
  const peer = raw.peerId;
  const channel = peer._ === 'peerChannel' ? peers.chats.get(peer.channelId) : undefined;
  if (channel?._ === 'channel' && channel.broadcast) return;

  // Keep the diagnostic restricted to playback-looking tokens. Do not retain the
  // arguments, address or peer: only the allowlisted word and two boolean flags.
  const input = raw.message.trimStart();
  const match = /^\/(v?play)(?=$|[^a-z0-9_])/i.exec(input);
  if (!match) return;
  const word = match[1]!.toLowerCase();
  const tail = input.slice(match[0].length);
  const target = /^@([a-z0-9_]{1,32})(?=\s|$)/i.exec(tail);
  const parsed = readBotCommand(input, handles);
  beginCommandTrace(raw, word, tail.startsWith('@'),
    parsed ? !!parsed.args : !!tail.slice(target?.[0].length ?? 0).trim(), 'raw');
  // The dispatcher reuses the raw object. Keep a single reference even if
  // another observation or the high-level callback already opened the row.
  markCommandTrace(raw, 'raw-update');
  if (parsed && (type === 'updateNewMessage' || type === 'updateNewChannelMessage') &&
      (peer._ === 'peerChat' || channel?._ === 'channel' && !channel.broadcast)) {
    const sender = raw.fromId;
    rememberPlaybackDetail(raw, { chatId: getMarkedPeerId(peer),
      ...(sender?._ === 'peerUser' ? { userId: sender.userId } : {}), songQuery: parsed.args });
  }
  if (peer._ === 'peerChannel' && !channel) markCommandTrace(raw, 'raw-peer-unknown');
  if (type === 'updateEditMessage' || type === 'updateEditChannelMessage') {
    markCommandTrace(raw, 'raw-edit');
  } else if (type === 'updateNewScheduledMessage') {
    markCommandTrace(raw, 'raw-scheduled');
  } else if (!parsed) {
    markCommandTrace(raw, target && readBotCommand(input, target[1]!) ? 'raw-other-bot' : 'raw-invalid');
  }
}
