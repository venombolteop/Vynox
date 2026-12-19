import type { Message, TelegramClient } from '@mtcute/node';
import type { Track } from '../../playback/rooms.js';
import { bounded } from '../../bot/time.js';
import { createLogger } from '../../logger.js';

const log = createLogger('telegram-media');
type Telegram = Pick<TelegramClient, 'getMessages' | 'downloadAsIterable'>;
const MAX = 64 * 1024 * 1024;
const DURATION = 12 * 60;

function audioReply(message: Message | null | undefined) {
  if (!message || message.isService || !message.canBeForwarded) return;
  const media = message.media;
  if (!media || (media.type !== 'audio' && media.type !== 'voice')) return;
  const size = Number(media.fileSize);
  if ((media.type === 'voice' && media.ttlSeconds) || !Number.isSafeInteger(size) || size < 1 || size > MAX || !Number.isFinite(media.duration) || media.duration <= 0 || media.duration > DURATION) return;
  return media;
}
export async function telegramTrack(tg: Telegram, message: Message): Promise<Track> {
  const reply = message.replyToMessage;
  if (!reply || reply.origin !== 'same_chat' || reply.raw.replyToPeerId || reply.isScheduled ||
      !reply.id || reply.id <= 0 || reply.id === message.id || reply.isForumTopic && reply.threadId === reply.id) {
    log.debug('Telegram audio reply was not a same-chat verified reply');
    throw new Error('Reply to an audio file or voice note in this group.');
  }
  const [original] = await bounded(tg.getMessages(message.chat.inputPeer, [reply.id]), 8000);
  const media = audioReply(original);
  if (!media || original?.id !== reply.id || original.chat.id !== message.chat.id) {
    log.debug('Telegram audio reply was unavailable or ineligible');
    throw new Error('Use accessible audio up to 64 MiB and 12 minutes. Protected audio is not copied.');
  }
  return { source: 'telegram', id: media.raw.id.toString(), title: (media.type === 'audio' ? media.title?.trim() || media.fileName?.trim() : 'Telegram voice note')?.slice(0, 160) || 'Telegram audio',
    artist: media.type === 'audio' ? media.performer?.slice(0, 80) : undefined, seconds: media.duration || undefined,
    telegram: { chat: message.chat.id, message: reply.id } };
}
export async function* downloadTelegram(tg: Telegram, track: Track, shutdown?: AbortSignal) {
  if (track.source !== 'telegram' || !track.telegram) throw new Error('Invalid audio reference.');
  const [original] = await bounded(tg.getMessages(track.telegram.chat, [track.telegram.message]), 8000);
  const media = audioReply(original);
  if (!media || original?.chat.id !== track.telegram.chat || original.id !== track.telegram.message ||
      media.raw.id.toString() !== track.id) {
    log.debug('Telegram audio source changed or became unavailable');
    throw new Error('The original Telegram audio changed or is unavailable.');
  }
  let bytes = 0;
  for await (const part of tg.downloadAsIterable(media, { abortSignal: shutdown ? AbortSignal.any([shutdown, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000) })) {
    bytes += part.length;
    if (bytes > MAX) throw new Error('Telegram audio exceeds the size limit.');
    yield part;
  }
  if (!bytes) {
    log.debug('Telegram audio download completed without data');
    throw new Error('Telegram audio is empty.');
  }
}
