// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { InputRichMessage, TelegramClient, tl } from '@mtcute/node';
import type { InputPeerLike } from '@mtcute/core';
import type { Card } from './cards.js';
import { ImageDeadline } from './image-deadline.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-banner');

type PhotoRef = tl.TypeInputPhoto;
type Uploader = (url: string, peer: InputPeerLike) => Promise<PhotoRef>;
type Entry = { until: number; photo: Promise<PhotoRef> };
const MAX_ENTRIES = 128;
const MAX_AGE = 20 * 60_000;

/** A true Telegram photo, rather than a document tag backed by a photo file ID. */
export function photoUploader(tg: Pick<TelegramClient, 'uploadMedia'>): Uploader {
  return async (url, peer) => {
    const media = await tg.uploadMedia({ type: 'photo', file: url }, { peer });
    if (media.type !== 'photo' || media.inputPhoto._ !== 'inputPhoto') throw new Error('Image is not an MTProto photo');
    return media.inputPhoto;
  };
}

export class RichBanners {
  private readonly cache = new Map<string, Entry>();
  constructor(private readonly upload: Uploader, private readonly now = Date.now) {}

  async content(card: Card, peer: InputPeerLike): Promise<InputRichMessage> {
    const result = { type: 'html' as const, content: card.content, skipEntityDetection: true };
    if (!card.attachments) return result;
    const attachments: Record<string, PhotoRef> = {};
    for (const [id, url] of Object.entries(card.attachments)) {
      if (typeof url !== 'string') {
        attachments[id] = url;
        continue;
      }
      let entry = this.cache.get(url);
      if (!entry || entry.until <= this.now()) {
        entry = { until: this.now() + MAX_AGE, photo: new ImageDeadline().run(() => this.upload(url, peer)) };
        if (this.cache.size >= MAX_ENTRIES) {
          const oldest = this.cache.keys().next().value;
          if (oldest !== undefined) this.cache.delete(oldest);
        }
        this.cache.set(url, entry);
      }
      try {
        attachments[id] = await entry.photo;
      } catch (error) {
        log.warn('Banner image preparation failed', error);
        if (this.cache.get(url) === entry) this.cache.delete(url);
        throw new Error('PAMPA_BANNER_UNAVAILABLE');
      }
    }
    return { ...result, attachments };
  }
}
