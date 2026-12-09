// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { BotKeyboard, Long } from '@mtcute/core';
import type { tl } from '@mtcute/core';
import { html } from '@mtcute/node';
import { isEmojiRejected, rpcText } from '../ui/anchored-card.js';
import { escapeHtml } from '../ui/cards.js';
import type { Reply } from '../ui/delivery.js';
import { pemoji } from '../ui/emoji-db.js';

export type FilterMediaDelivery = {
  input: tl.TypeInputMedia;
  caption: string;
  buttons: readonly (readonly { label: string; url: string }[])[];
  captionAllowed?: boolean;
};

const rejectedMedia = /\b(?:FILE_REFERENCE_(?:EXPIRED|INVALID)|FILE_ID_INVALID|MEDIA_EMPTY|MEDIA_INVALID|PHOTO_INVALID|DOCUMENT_INVALID|IMAGE_PROCESS_FAILED|PHOTO_EXT_INVALID|CHAT_SEND_(?:MEDIA|PHOTOS|VIDEOS|DOCS|STICKERS|GIFS|AUDIOS|VOICES|ROUNDVIDEOS)_FORBIDDEN)\b/;

function options(media: FilterMediaDelivery, target: Partial<Reply>, premium: boolean) {
  const badge = premium ? pemoji('📎') : '📎';
  const id = /^<tg-emoji emoji-id="([1-9]\d{0,18})">/.exec(badge)?.[1];
  const icon = id && BigInt(id) <= 9_223_372_036_854_775_807n ? Long.fromString(id) : undefined;
  const captionText = media.caption.slice(0, 1024).replace(/[\uD800-\uDBFF]$/, '');
  const decorated = captionText ? html(badge + ' ' + escapeHtml(captionText)) : undefined;
  const caption = decorated && decorated.text.length > 1024 ? html(escapeHtml(captionText)) : decorated;
  return {
    ...target, silent: true,
    ...(caption && media.captionAllowed !== false ? { caption } : {}),
    ...(media.buttons.length ? { replyMarkup: BotKeyboard.inline(media.buttons.map(row => row.map(button =>
      BotKeyboard.url(button.label, button.url, { style: { bgPrimary: true, icon } })))) } : {}),
  };
}

/** Retry only a definite invalid emoji/media response, never an ambiguous delivery. */
export async function deliverFilterMedia<T>(media: FilterMediaDelivery, target: Partial<Reply>,
  send: (params: ReturnType<typeof options>) => Promise<T>,
  fallback: () => Promise<unknown>): Promise<boolean> {
  let premium = true;
  for (;;) {
    try {
      await send(options(media, target, premium));
      return true;
    } catch (error) {
      if (premium && pemoji('📎') !== '📎' && isEmojiRejected(error) &&
          !/\bDOCUMENT_INVALID\b/.test(rpcText(error))) {
        premium = false;
        continue;
      }
      if (!rejectedMedia.test(rpcText(error))) throw error;
      await fallback();
      return false;
    }
  }
}
