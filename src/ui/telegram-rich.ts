import { premiumIcon, type EmojiPalette } from './emoji.js';
import { styleRichUi } from './small-caps.js';
import type { TrackPhoto } from './track-cover.js';

const coverHtml = '<figure><img src="tg://photo?id=track-cover" tg-spoiler/></figure>';
const imageRejected = /^(?:RICH_MESSAGE_(?:PHOTO|FILE_ID|DOCUMENT|MEDIA)_INVALID|RICH_MESSAGE_PHOTO_NO_MEDIA_FOUND|FILE_ID_INVALID|FILE_REFERENCE_(?:EXPIRED|INVALID)|PHOTO_(?:INVALID|INVALID_DIMENSIONS|CONTENT_TYPE_INVALID|EXT_INVALID)|MEDIA_INVALID)$/;
const rich = (content: string, photo?: TrackPhoto) => ({ type: 'html' as const,
  content: photo ? coverHtml + content : content, skipEntityDetection: true,
  ...(photo ? { attachments: { 'track-cover': photo } } : {}),
});
const withoutEmoji = (content: string) => content.replace(/<tg-emoji emoji-id="\d+">([^<]*)<\/tg-emoji>/g, '$1');
const withoutTime = (content: string) => content.replace(/<tg-time unix="\d+" format="wDT">([^<]*)<\/tg-time>/g, '$1');
const timeRejected = /^(?:DATE_TIME_INVALID|RICH_MESSAGE_INVALID|RICH_MESSAGE_FORMAT_INVALID)$/;
const rejected = /^(?:CUSTOM_EMOJI_INVALID|CUSTOM_EMOJI_NOT_ALLOWED|EMOJI_DOCUMENT_INVALID|DOCUMENT_INVALID|RICH_MESSAGE_CUSTOM_EMOJI_INVALID|PREMIUM_ACCOUNT_REQUIRED|ENTITY_BOUNDS_INVALID)$/;
const richRejected = /^(?:RICH_MESSAGE_INVALID|RICH_MESSAGE_UNSUPPORTED|RICH_MESSAGE_FORMAT_INVALID|METHOD_INVALID)$/;
export const rpcError = (error: unknown) => error && typeof error === 'object' && 'text' in error ? String(error.text) : '';
export const missingReply = (error: unknown) => (error instanceof Error && error.constructor.name === 'MtMessageNotFoundError') || /^(?:REPLY_MESSAGE_ID_INVALID|REPLY_TO_INVALID|MSG_ID_INVALID|MESSAGE_ID_INVALID)$/.test(rpcError(error));

export function plainCard(content: string) {
  return withoutEmoji(content).replace(/<tg-button-row\b[^>]*>[\s\S]*?<\/tg-button-row>/gi, '')
    .replace(/<\/td>\s*<td>/gi, ' · ').replace(/<\/tr>|<\/h4>|<\/aside>|<\/p>|<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|quot|lt|gt|#39);/g, (_match, entity: string) =>
      ({ amp: '&', quot: '"', lt: '<', gt: '>', '#39': "'" })[entity] ?? '')
    .trim().slice(0, 3500) || 'Bot response';
}

/** Fall back only after a definite rejection. Never resend an ambiguous mutation. */
export async function render<T>(content: string, emit: (c: ReturnType<typeof rich>) => Promise<T>,
  emitPlain?: (text: string) => Promise<T>, initialPhoto?: TrackPhoto, keepEmoji = false): Promise<T> {
  let photo = initialPhoto;
  let body = content;
  for (;;) {
    try { return await emit(rich(body, photo)); }
    catch (error) {
      const code = rpcError(error);
      if (photo && imageRejected.test(code)) { photo = undefined; continue; }
      const normal = withoutEmoji(body);
      if (!keepEmoji && normal !== body && rejected.test(code)) { body = normal; continue; }
      const fixedTime = withoutTime(body);
      if (fixedTime !== body && timeRejected.test(code)) { body = fixedTime; continue; }
      if (emitPlain && richRejected.test(code)) return emitPlain(plainCard(body));
      throw error;
    }
  }
}

export class ReplyTargetMissing extends Error {
  constructor(readonly precheck = 0, readonly rejected = 0) { super('No live Telegram reply target remained.'); }
}

/** No standalone send or temporary anchor after a failed reply. */
export async function stableReply<T>(command: number, original: number | undefined,
  send: (replyTo: number) => Promise<T>, alternatives: readonly number[] = [],
  recover?: (attempted: readonly number[]) => Promise<readonly number[]>): Promise<{ sent: T; replyTo: number }> {
  const attempted = new Set<number>();
  let precheck = 0, rejected = 0;
  const attempt = async (choices: readonly (number | undefined)[], max: number) => {
    const candidates = [...new Set(choices)].filter((id): id is number =>
      typeof id === 'number' && Number.isSafeInteger(id) && id > 0 && !attempted.has(id)).slice(0, max);
    for (const replyTo of candidates) {
      attempted.add(replyTo);
      try { return { sent: await send(replyTo), replyTo }; }
      catch (error) {
        if (!missingReply(error)) throw error;
        if (error instanceof Error && error.constructor.name === 'MtMessageNotFoundError') precheck++;
        else rejected++;
      }
    }
  };
  const first = await attempt([original, command, ...alternatives], 5);
  if (first) return first;
  if (recover) {
    const second = await attempt(await recover([...attempted]), 2);
    if (second) return second;
  }
  throw new ReplyTargetMissing(precheck, rejected);
}

/** Render production UI with styling; protocol-only tests may use render directly. */
export function renderUi<T>(content: string, emit: Parameters<typeof render<T>>[1],
  emitPlain?: Parameters<typeof render<T>>[2], photo?: Parameters<typeof render<T>>[3], palette?: EmojiPalette): Promise<T> {
  return render(styleRichUi(content, { styleReplyValues: true, icon: palette ? role => premiumIcon(role, palette) : undefined }), emit, emitPlain, photo);
}


/** A player update must not knowingly turn premium icons and controls into plaintext. */
export function renderPlayerUi<T>(content: string, emit: Parameters<typeof render<T>>[1],
  photo?: TrackPhoto, palette?: EmojiPalette): Promise<T> {
  return render(styleRichUi(content, { styleReplyValues: true, icon: palette ? role => premiumIcon(role, palette) : undefined }),
    emit, undefined, photo, true);
}
