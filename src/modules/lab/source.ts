import type { Message, TelegramClient } from '@mtcute/node';
import { createWriteStream } from 'node:fs';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { bounded } from '../../bot/time.js';
import { LabError } from './jobs.js';

export const labMaxBytes = 32 * 1024 * 1024;
export const labMaxSeconds = 300;
export type Uploaded = { chat: number; actor: number; message: number; document: string; seconds: number; title: string; performer?: string };

export function inspectUpload(m: Message | null | undefined, chat: number, actor: number): Uploaded {
  const media = m?.media;
  if (!m || m.chat.id !== chat || m.sender.type !== 'user' || m.sender.id !== actor ||
    m.forward || m.isService || !m.canBeForwarded || m.ttlPeriod ||
    m.chat.type === 'chat' && m.chat.hasContentProtection ||
    !media || (media.type !== 'audio' && media.type !== 'voice') ||
    media.type === 'voice' && media.ttlSeconds ||
    !Number.isFinite(media.duration) || media.duration < 1 || media.duration > labMaxSeconds ||
    !Number.isSafeInteger(Number(media.fileSize)) || Number(media.fileSize) < 1 || Number(media.fileSize) > labMaxBytes)
    throw new LabError('Reply to your own unprotected, non-forwarded authorized audio (max 32 MiB / 5 min).');
  return { chat, actor, message: m.id, document: media.raw.id.toString(), seconds: media.duration,
    title: media.type === 'audio' ? (media.title || 'Uploaded audio').slice(0, 120) : 'Voice note',
    performer: media.type === 'audio' ? media.performer?.slice(0, 80) : undefined };
}
export async function ownUpload(tg: Pick<TelegramClient, 'getMessages'>, message: Message, actor: number) {
  const reply = message.replyToMessage;
  if (!reply || reply.origin !== 'same_chat' || reply.raw.replyToPeerId || reply.isScheduled || !reply.id || reply.id <= 0)
    throw new LabError('Reply to your own authorized audio with this command.');
  const [original] = await bounded(tg.getMessages(message.chat.inputPeer, [reply.id]), 8000);
  if (original?.id !== reply.id) throw new LabError('Audio unavailable.');
  return inspectUpload(original, message.chat.id, actor);
}
export async function materialize(tg: Pick<TelegramClient, 'getMessages' | 'downloadAsIterable'>, source: Uploaded, file: string, signal: AbortSignal) {
  const [original] = await bounded(tg.getMessages(source.chat, [source.message]), 8000);
  const checked = inspectUpload(original, source.chat, source.actor);
  if (checked.message !== source.message || checked.document !== source.document) throw new LabError('The uploaded audio changed.');
  signal.throwIfAborted();
  const media = original!.media;
  if (!media || (media.type !== 'audio' && media.type !== 'voice')) throw new LabError('Audio unavailable.');
  const audio = media;
  async function* stream() {
    let total = 0;
    for await (const chunk of tg.downloadAsIterable(audio, { abortSignal: signal })) {
      signal.throwIfAborted();
      total += chunk.length;
      if (total > labMaxBytes) throw new LabError('Audio is too large.');
      yield chunk;
    }
    if (!total) throw new LabError('Audio is empty.');
  }
  await pipeline(Readable.from(stream()), createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal });
}
