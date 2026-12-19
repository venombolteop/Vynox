// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { tl } from '@mtcute/core';
import { FileLocation, Sticker, type Message, type TelegramClient } from '@mtcute/node';
import { chatMode, explicitReply } from '../ui/delivery.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-stickers');

export type StickerMediaKind = 'image' | 'static' | 'gif' | 'video' | 'tgs' | 'webm';

export type StickerSource = Readonly<{
  kind: StickerMediaKind;
  messageId: number;
  fileSize: number;
  isCustomEmoji: boolean;
  sticker?: Sticker;
  document?: tl.RawInputDocument;
  documentId?: string;
  stickerSet?: tl.TypeInputStickerSet;
  emoji?: string;
}>;

type ReadClient = Pick<TelegramClient, 'getReplyTo' | 'getCustomEmojis'>;
type DownloadClient = Pick<TelegramClient, 'downloadAsIterable'>;
const locations = new WeakMap<StickerSource, FileLocation>();
export const STICKER_SOURCE_MAX_BYTES = 12 * 1024 * 1024;
const MAX_MOTION_PIXELS = 9_437_184;
const MAX_STILL_PIXELS = 24_000_000;
const MAX_VIDEO_SECONDS = 30;
const REPLY_TIMEOUT = 10_000;
const DOWNLOAD_TIMEOUT = 15_000;

function bounded<T>(task: Promise<T>, deadline: number, onTimeout?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      onTimeout?.();
      reject(new Error('Telegram media request timed out.'));
    }, deadline);
  });
  return Promise.race([task, limit]).finally(() => clearTimeout(timer));
}

function protectedMessage(message: Message): boolean {
  if (message.raw._ !== 'message' || message.isService || message.isContentProtected ||
      (message.chat.type === 'chat' && message.chat.hasContentProtection) ||
      message.ttlPeriod || message.isForwardedPremiumMedia) return true;
  const media = message.raw.media;
  if (media?._ === 'messageMediaPhoto' || media?._ === 'messageMediaDocument') {
    return Boolean(media.ttlSeconds !== undefined || media.spoiler);
  }
  return media !== undefined && media._ !== 'messageMediaEmpty';
}

function supportedDimensions(width: number, height: number, still = false): boolean {
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 &&
    width <= 8192 && height <= 8192 && width * height <= (still ? MAX_STILL_PIXELS : MAX_MOTION_PIXELS);
}

function capture(
  media: FileLocation, messageId: number, kind: StickerMediaKind, sticker?: Sticker,
): StickerSource | null {
  const { fileSize } = media;
  const location = typeof media.location === 'function' ? media.location() : media.location;
  if (!location || ArrayBuffer.isView(location) ||
      (location._ !== 'inputPhotoFileLocation' && location._ !== 'inputDocumentFileLocation') ||
      fileSize === undefined || !Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > STICKER_SOURCE_MAX_BYTES) {
    return null;
  }
  const set = sticker?.inputStickerSet;
  const document = sticker?.inputDocument;
  const source = Object.freeze({
    kind, messageId, fileSize, isCustomEmoji: sticker?.stickerType === 'emoji',
    ...(sticker && document ? {
      sticker, document, documentId: document.id.toString(),
      stickerSet: set?._ === 'inputStickerSetID' || set?._ === 'inputStickerSetShortName' ? set : undefined,
      emoji: sticker.emoji || undefined,
    } : {}),
  });
  // The downloader accepts only original TG file references issued by this resolver;
  // it cannot be used as a generic URL, file-id or arbitrary Telegram ID downloader.
  locations.set(source, new FileLocation(location, fileSize, media.dcId));
  return source;
}

function stickerSource(sticker: Sticker, messageId: number, custom: boolean): StickerSource | null {
  if (!(sticker instanceof Sticker) ||
      sticker.stickerType !== (custom ? 'emoji' : 'sticker') ||
      !supportedDimensions(sticker.width, sticker.height)) return null;
  const kind = ({
    'image/webp': 'static', 'application/x-tgsticker': 'tgs', 'video/webm': 'webm',
  } as Partial<Record<string, StickerMediaKind>>)[sticker.mimeType];
  if (!kind) return null;
  return capture(sticker, messageId, kind, sticker);
}

/** Internal use only: callers must already have verified the complete Telegram pack and its fingerprint. */
export function verifiedPackItemSource(sticker: Sticker): StickerSource | null {
  return stickerSource(sticker, 0, false);
}

async function resolveCustomEmoji(tg: ReadClient, message: Message): Promise<StickerSource | null> {
  const raw = message.raw;
  if (raw._ !== 'message' || (raw.media && raw.media._ !== 'messageMediaEmpty') || !raw.entities) return null;
  if (raw.entities.some(entity => entity._ === 'messageEntitySpoiler')) return null;
  const entities = raw.entities.filter(entity => entity._ === 'messageEntityCustomEmoji');
  const [entity] = entities;
  if (entities.length !== 1 || !entity ||
      !Number.isSafeInteger(entity.offset) || !Number.isSafeInteger(entity.length) ||
      entity.offset < 0 || entity.length < 1 || entity.offset + entity.length > raw.message.length) return null;
  const id = entity.documentId.toString();
  if (!/^[1-9][0-9]{0,18}$/.test(id)) return null;
  const result = await bounded(tg.getCustomEmojis([entity.documentId]), REPLY_TIMEOUT).catch(error => {
    log.debug('Custom emoji lookup failed', error);
    return [];
  });
  const [sticker] = result;
  if (result.length !== 1 || !sticker || sticker.raw.id.toString() !== id) return null;
  return stickerSource(sticker, message.id, true);
}

/** Read one eligible reply in a chat the bot is already handling. */
export async function resolveStickerSource(tg: ReadClient, message: Message): Promise<StickerSource | null> {
  const chat = message.chat;
  const explicit = explicitReply(message);
  if (!chatMode(chat) || (chat.type === 'chat' && chat.hasContentProtection) ||
      explicit?.origin !== 'same_chat' || explicit.isScheduled || !explicit.id ||
      !Number.isSafeInteger(explicit.id) || explicit.id < 1) return null;

  const original = await bounded(tg.getReplyTo(message), REPLY_TIMEOUT).catch(error => {
    log.debug('Sticker reply lookup failed', error);
    return null;
  });
  if (!original || original.id !== explicit.id || original.chat.type !== chat.type || original.chat.id !== chat.id ||
      protectedMessage(original) || (chat.type === 'chat' && chat.isForum &&
        (explicit.threadId || 1) !== (original.replyToMessage?.threadId || 1))) return null;

  const media = original.media;
  // Do not treat wrappers for paid, story, external or rich media as raw files.
  if (original.raw._ !== 'message') return null;
  const raw = original.raw.media;
  if (!media) return resolveCustomEmoji(tg, original);
  if (media.type === 'photo' && raw?._ === 'messageMediaPhoto' &&
      !media.isMarkupAvatar && supportedDimensions(media.width, media.height, true)) {
    return capture(media, original.id, 'image');
  }
  if (raw?._ !== 'messageMediaDocument') return null;
  if (media.type === 'sticker') return stickerSource(media, original.id, false);
  if (media.type === 'video' && !media.isRound && supportedDimensions(media.width, media.height) &&
      Number.isFinite(media.duration) && media.duration >= 0 && media.duration <= MAX_VIDEO_SECONDS &&
      ['image/gif', 'video/mp4', 'video/webm'].includes(media.mimeType)) {
    return capture(media, original.id, media.isAnimation ? 'gif' : 'video');
  }
  if (media.type === 'document' && ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(media.mimeType)) {
    const dimensions = media.raw.attributes.find(attr => attr._ === 'documentAttributeImageSize');
    const still = media.mimeType !== 'image/gif';
    if (dimensions && !supportedDimensions(dimensions.w, dimensions.h, still)) return null;
    return capture(media, original.id, still ? 'image' : 'gif');
  }
  return null;
}

export async function downloadStickerSource(tg: DownloadClient, source: StickerSource): Promise<Buffer> {
  const location = locations.get(source);
  if (!location) throw new Error('Sticker source was not verified.');
  const controller = new AbortController();
  const read = async () => {
    const chunks: Buffer[] = [];
    let count = 0;
    for await (const chunk of tg.downloadAsIterable(location, {
      abortSignal: controller.signal, stallTimeout: DOWNLOAD_TIMEOUT, fileSize: source.fileSize,
    })) {
      controller.signal.throwIfAborted();
      if (!(chunk instanceof Uint8Array) || !chunk.length || count + chunk.length > source.fileSize ||
          count + chunk.length > STICKER_SOURCE_MAX_BYTES) {
        controller.abort();
        throw new Error('Telegram media exceeded the allowed size.');
      }
      count += chunk.length;
      chunks.push(Buffer.from(chunk));
    }
    if (count !== source.fileSize) throw new Error('Telegram media did not download completely.');
    return Buffer.concat(chunks, count);
  };
  try {
    return await bounded(read(), DOWNLOAD_TIMEOUT, () => controller.abort());
  } finally {
    controller.abort();
  }
}
