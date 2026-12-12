import type { Message, TelegramClient } from '@mtcute/node';
import type { Track } from '../../playback/rooms.js';
import { bounded } from '../../bot/time.js';
type TelegramReader = Pick<TelegramClient, 'getMessages'>;
type TelegramPublicReader = TelegramReader & Pick<TelegramClient, 'resolvePeer'>;
type Telegram = TelegramPublicReader & Pick<TelegramClient, 'downloadAsIterable'>;
const MAX = 64 * 1024 * 1024;
const DURATION = 12 * 60;

function audioReply(message: Message | null | undefined) {
  if (!message || message.isService || !message.canBeForwarded || message.chat.type === 'chat' && message.chat.hasContentProtection) return;
  const media = message.media;
  if (!media || (media.type !== 'audio' && media.type !== 'voice')) return;
  const size = Number(media.fileSize);
  if ((media.type === 'voice' && media.ttlSeconds) || !Number.isSafeInteger(size) || size < 1 || size > MAX || !Number.isFinite(media.duration) || media.duration <= 0 || media.duration > DURATION) return;
  return media;
}
export async function telegramTrack(tg: TelegramReader, message: Message): Promise<Track> {
  const reply = message.replyToMessage;
  if (!reply || reply.origin !== 'same_chat' || reply.raw.replyToPeerId || reply.isScheduled ||
      !reply.id || reply.id <= 0 || reply.id === message.id || reply.isForumTopic && reply.threadId === reply.id)
    throw new Error('Reply to an audio file or voice note in this group.');
  const [original] = await bounded(tg.getMessages(message.chat.inputPeer, [reply.id]), 8000);
  const media = audioReply(original);
  if (!media || original?.id !== reply.id || original.chat.id !== message.chat.id)
    throw new Error('Use accessible audio up to 64 MiB and 12 minutes. Protected audio is not copied.');
  return trackFromAudio(media, message.chat.id, reply.id);
}

function trackFromAudio(media: NonNullable<ReturnType<typeof audioReply>>, chat: number, message: number, publicUsername?: string): Track {
  return { source: 'telegram', id: media.raw.id.toString(), title: (media.type === 'audio' ? media.title ?? media.fileName : 'Telegram voice note')?.slice(0, 160) || 'Telegram audio',
    artist: media.type === 'audio' ? media.performer?.slice(0, 80) : undefined, seconds: media.duration || undefined,
    telegram: { chat, message, ...(publicUsername ? { publicUsername } : {}) } };
}

const usernamePattern = /^[a-z][a-z0-9_]{2,31}$/i;
const messageIdPattern = /^[1-9]\d{0,9}$/;
const validMessageId = (id: string) => messageIdPattern.test(id) && Number(id) <= 2_147_483_647;
const publicLink = 'Use a public Telegram audio post link (https://t.me/group/123), or reply to audio already in this group.';
const unavailable = 'Use a public post the bot can open that contains unprotected audio or a voice note (up to 64 MiB and 12 minutes).';

export function isTelegramPostInput(input: string) {
  return /^(?:https?:\/\/)?(?:t\.me|telegram\.me)(?=[/:?#]|$)|^tg:\/\//i.test(input);
}

export function parseTelegramAudioLink(input: string): { username: string; message: number } | undefined {
  // Only exact HTTPS post links. No invites, private /c/ posts, redirect hosts,
  // comments (a different peer), or arbitrary URLs fetched from the preview.
  const match = /^https:\/\/(?:t\.me|telegram\.me)\/([a-z][a-z0-9_]{2,31})\/([1-9]\d{0,9})(?:\/([1-9]\d{0,9}))?(?:\?([^#\s]+))?$/i.exec(input);
  if (!match || input.length > 256) return;
  const [, username, first, last, query] = match;
  if (!username || !first || !validMessageId(first) || last && !validMessageId(last)) return;
  const params = new URLSearchParams(query);
  if ([...params].some(([key, value]) => params.getAll(key).length !== 1 ||
      (key === 'single' ? value !== '' : key !== 'thread' || !validMessageId(value)))) return;
  if (last && params.has('thread')) return;
  return { username: username.toLowerCase(), message: Number(last ?? first) };
}

async function readPublicAudio(tg: TelegramPublicReader, username: string, id: number, signal?: AbortSignal) {
  if (!usernamePattern.test(username) || !validMessageId(String(id))) return;
  // Bypass the username cache, including during queued playback: the source
  // might have become private or the username might now point elsewhere.
  const deadline = performance.now() + 8000;
  const check = () => {
    signal?.throwIfAborted();
    if (performance.now() >= deadline) throw new Error('Telegram audio post lookup timed out.');
  };
  return bounded((async () => {
    check();
    const peer = await tg.resolvePeer('@' + username, true);
    check();
    if (peer._ !== 'inputPeerChannel') return;
    const [post] = await tg.getMessages(peer, [id]);
    check();
    if (!post || post.id !== id || post.ttlPeriod || post.chat.type !== 'chat') return;
    const { chat } = post;
    const source = chat.inputPeer;
    if (source._ !== 'inputPeerChannel' || source.channelId !== peer.channelId ||
        chat.isRestricted || !(chat.username?.toLowerCase() === username ||
          chat.usernames?.some(alias => alias.active && alias.username.toLowerCase() === username))) return;
    const media = audioReply(post);
    return media ? { post, media } : undefined;
  })(), 8000, 'Telegram audio post lookup timed out.');
}

export async function telegramLinkTrack(tg: TelegramPublicReader, input: string, signal?: AbortSignal): Promise<Track> {
  const link = parseTelegramAudioLink(input);
  if (!link) throw new Error(publicLink);
  const result = await readPublicAudio(tg, link.username, link.message, signal).catch(cause => {
    signal?.throwIfAborted();
    throw new Error(unavailable, { cause });
  });
  if (!result) throw new Error(unavailable);
  return trackFromAudio(result.media, result.post.chat.id, link.message, link.username);
}

export async function* downloadTelegram(tg: Telegram, track: Track, cancelled?: AbortSignal) {
  if (track.source !== 'telegram' || !track.telegram) throw new Error('Invalid audio reference.');
  cancelled?.throwIfAborted();
  const { chat, message, publicUsername } = track.telegram;
  const linked = publicUsername === undefined ? undefined : await readPublicAudio(tg, publicUsername, message, cancelled);
  const original = publicUsername === undefined ? (await bounded(tg.getMessages(chat, [message]), 8000))[0] : linked?.post;
  cancelled?.throwIfAborted();
  const media = linked?.media ?? audioReply(original);
  if (!media || original?.chat.id !== chat || original.id !== message || media.raw.id.toString() !== track.id) throw new Error('The original Telegram audio changed or is unavailable.');
  let bytes = 0;
  const deadline = AbortSignal.timeout(45_000);
  const signal = cancelled ? AbortSignal.any([cancelled, deadline]) : deadline;
  for await (const part of tg.downloadAsIterable(media, { abortSignal: signal })) {
    signal.throwIfAborted();
    bytes += part.length;
    if (bytes > MAX) throw new Error('Telegram audio exceeds the size limit.');
    yield part;
  }
  if (!bytes) throw new Error('Telegram audio is empty.');
}
