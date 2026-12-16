import type { Message, TelegramClient } from '@mtcute/node';
import type { Track } from '../../playback/rooms.js';
import { bounded } from '../../bot/time.js';
import { playbackMaxSeconds, audioDownloadMaxBytes, videoDownloadMaxBytes, longDownloadThresholdSeconds } from '../limits.js';
import { mediaTimeouts } from '../timeouts.js';
type TelegramReader = Pick<TelegramClient, 'getMessages'>;
type TelegramPublicReader = TelegramReader & Pick<TelegramClient, 'resolvePeer' | 'getFullChat'>;
type Telegram = TelegramPublicReader & Pick<TelegramClient, 'downloadAsIterable'>;
const byteLimit = (video: boolean) => video ? videoDownloadMaxBytes : audioDownloadMaxBytes;

function playableMedia(message: Message | null | undefined, allowVideo = false, video = false) {
  if (!message || message.isService || !message.canBeForwarded || message.chat.type === 'chat' && message.chat.hasContentProtection) return;
  const media = message.media;
  if (!media) return;
  if (media.type === 'video') {
    if (!allowVideo || media.isAnimation || media.ttlSeconds) return;
  } else if (video || media.type !== 'audio' && media.type !== 'voice' || media.type === 'voice' && media.ttlSeconds) return;
  const size = Number(media.fileSize);
  if (!Number.isSafeInteger(size) || size < 1 || size > byteLimit(video) ||
      !Number.isFinite(media.duration) || media.duration <= 0 || media.duration > playbackMaxSeconds) return;
  return media;
}
export async function telegramTrack(tg: TelegramReader, message: Message): Promise<Track> {
  const reply = message.replyToMessage;
  if (!reply || reply.origin !== 'same_chat' || reply.raw.replyToPeerId || reply.isScheduled ||
      !reply.id || reply.id <= 0 || reply.id === message.id || reply.isForumTopic && reply.threadId === reply.id)
    throw new Error('Reply to an audio file or voice note in this group.');
  const [original] = await bounded(tg.getMessages(message.chat.inputPeer, [reply.id]), 8000);
  const media = playableMedia(original);
  if (!media || original?.id !== reply.id || original.chat.id !== message.chat.id)
    throw new Error('Use accessible audio up to 512 MiB and 3 hours. Protected audio is not copied.');
  return trackFromMedia(media, message.chat.id, reply.id);
}

function trackFromMedia(media: NonNullable<ReturnType<typeof playableMedia>>, chat: number, message: number, publicUsername?: string, video = false): Track {
  const title = media.type === 'audio' ? media.title || media.fileName || 'Telegram audio' :
    media.type === 'video' ? media.fileName || 'Telegram video' : 'Telegram voice note';
  return { source: 'telegram', id: media.raw.id.toString(), title: title.slice(0, 160),
    artist: media.type === 'audio' ? media.performer?.slice(0, 80) : undefined, seconds: media.duration,
    ...(video ? { video: true } : {}), telegram: { chat, message, ...(publicUsername ? { publicUsername } : {}) } };
}

const usernamePattern = /^[a-z][a-z0-9_]{2,31}$/i;
const messageIdPattern = /^[1-9]\d{0,9}$/;
const validMessageId = (id: string) => messageIdPattern.test(id) && Number(id) <= 2_147_483_647;
const publicLink = 'Use a public Telegram post link (https://t.me/group/123).';
const unavailable = (video: boolean) => video
  ? 'Use a public Telegram post the assistant can open with an unprotected video (up to 2 GiB and 3 hours).'
  : 'Use a public Telegram post the assistant can open with unprotected audio, voice or video (up to 512 MiB and 3 hours).';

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

async function readPublicMedia(tg: TelegramPublicReader, username: string, id: number,
    video: boolean, signal?: AbortSignal, expectedChat?: number) {
  if (!usernamePattern.test(username) || !validMessageId(String(id))) throw new Error('Invalid public Telegram post reference.');
  const deadline = performance.now() + 8000;
  const check = () => {
    signal?.throwIfAborted();
    if (performance.now() >= deadline) throw new Error('Telegram public media lookup timed out.');
  };
  return bounded((async () => {
    check();
    const peer = await tg.resolvePeer('@' + username, true);
    check();
    if (peer._ !== 'inputPeerChannel') throw new Error('Telegram post source is not a public group or channel.');
    // The user account may be a member elsewhere. Recheck live public visibility
    // before using it to read a post; never join, follow invites or use cached access.
    const source = await tg.getFullChat(peer);
    check();
    const livePeer = source.inputPeer;
    if (livePeer._ !== 'inputPeerChannel' || livePeer.channelId !== peer.channelId ||
        expectedChat !== undefined && source.id !== expectedChat ||
        !['channel', 'supergroup', 'gigagroup'].includes(source.chatType) ||
        source.isRestricted || source.hasContentProtection || source.hasJoinRequests || source.hasHiddenHistory ||
        source.historyMinId > id || !(source.username?.toLowerCase() === username ||
          source.usernames?.some(alias => alias.active && alias.username.toLowerCase() === username)))
      throw new Error('Telegram post source is no longer public or allows restricted access only.');
    const [post] = await tg.getMessages(peer, [id]);
    check();
    if (!post || post.id !== id || post.chat.type !== 'chat' || post.chat.id !== source.id)
      throw new Error('Telegram did not return the requested public post.');
    if (post.ttlPeriod || post.chat.isRestricted) throw new Error('Telegram post is restricted or expires.');
    const media = playableMedia(post, true, video);
    if (!media) throw new Error('Telegram post media is protected, unsupported or outside playback limits.');
    return { chat: source.id, media };
  })(), 8000, 'Telegram public media lookup timed out.');
}

export async function telegramLinkTrack(tg: TelegramPublicReader | undefined, input: string, signal?: AbortSignal, video = false): Promise<Track> {
  const link = parseTelegramAudioLink(input);
  if (!link) throw new Error(publicLink);
  if (!tg) throw new Error('The playback assistant is offline.');
  const result = await readPublicMedia(tg, link.username, link.message, video, signal).catch(cause => {
    signal?.throwIfAborted();
    throw new Error(unavailable(video), { cause });
  });
  return trackFromMedia(result.media, result.chat, link.message, link.username, video);
}

export async function* downloadTelegram(tg: Telegram, track: Track, cancelled?: AbortSignal) {
  if (track.source !== 'telegram' || !track.telegram) throw new Error('Invalid audio reference.');
  cancelled?.throwIfAborted();
  const { chat, message, publicUsername } = track.telegram;
  let media: NonNullable<ReturnType<typeof playableMedia>>;
  if (publicUsername !== undefined) {
    const result = await readPublicMedia(tg, publicUsername, message, !!track.video, cancelled, chat);
    media = result.media;
  } else {
    const [original] = await bounded(tg.getMessages(chat, [message]), 8000);
    cancelled?.throwIfAborted();
    const attachment = playableMedia(original);
    if (track.video || !attachment || original?.chat.id !== chat || original.id !== message)
      throw new Error('The original Telegram audio changed or is unavailable.');
    media = attachment;
  }
  cancelled?.throwIfAborted();
  if (media.raw.id.toString() !== track.id) throw new Error('The original Telegram media changed or is unavailable.');
  let bytes = 0;
  const deadline = AbortSignal.timeout(media.duration > longDownloadThresholdSeconds ? mediaTimeouts.longDownload : 120_000);
  const signal = cancelled ? AbortSignal.any([cancelled, deadline]) : deadline;
  for await (const part of tg.downloadAsIterable(media, { abortSignal: signal })) {
    signal.throwIfAborted();
    bytes += part.length;
    if (bytes > byteLimit(!!track.video)) throw new Error('Telegram media exceeds the size limit.');
    yield part;
  }
  if (!bytes) throw new Error('Telegram audio is empty.');
}
