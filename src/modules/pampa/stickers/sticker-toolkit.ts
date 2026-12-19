// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { randomBytes } from 'node:crypto';
import type { InputMediaLike, Message, TelegramClient, User } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { downloadStickerSource, resolveStickerSource } from './sticker-source.js';
import { StickerPacks, StickerPackError, type StickerPackPreview, type StickerPackResult } from './sticker-pack-rpc.js';
import { StickerTranscodeError, transcodeSticker } from './sticker-transcode.js';
import { packProgressView, segmentedPackBar } from './pack-progress.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-stickers');

export const stickerCommands = ['kang', 'emojikang', 'packkang', 'emojipackkang',
  'getstid', 'getstickerid', 'convert', 'rotate', 'reverse'] as const;
export type StickerCommand = typeof stickerCommands[number];
export const PACK_CLONE_PREFIX = 'pampa:pack:';
const PREVIEW_TTL = 3 * 60_000;
const MAX_PENDING = 128;

type Pending = { chatId: number; actorId: number; source: StickerPackPreview; title?: string;
  expires: number; promptId?: number; convertToEmoji?: boolean };
type Result = { view?: View; media?: InputMediaLike; token?: string };
export type PackCallbackResult = { view?: View; toast: string; run?: (showProgress?: (view: View) => void) => Promise<{ view: View }> };

const notice = (title: string, featured?: string, options: Partial<View> = {}): View => ({
  title, quote: 'Telegram sticker toolkit', featured, iconEmoji: '🎨', icon: 'guide', ...options,
});

export function degreesOf(arg: string) {
  const input = arg.trim().replace(/°$/u, '').trim();
  if (!/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(input)) return undefined;
  const value = Number(input);
  return value <= 360 ? value : undefined;
}

export function shortPackName(input: string) {
  const handle = /^(?:https:\/\/)?t\.me\/add(?:stickers|emoji)\/([A-Za-z][A-Za-z0-9_]{0,63})\/?$/i.exec(input)?.[1] ??
    input.replace(/^@/, '');
  return /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(handle) ? handle : undefined;
}

const validTitle = (title: string) => Array.from(title).length <= 48 &&
  !/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(title);
const human = (sender: Message['sender']): sender is User =>
  sender.type === 'user' && !sender.isBot && !sender.isDeleted && Number.isSafeInteger(sender.id) && sender.id > 0;

function resultCard(pack: StickerPackResult, copy: boolean, showCompletion = false) {
  const kind = pack.type === 'emoji' ? 'Emoji pack' : 'Sticker pack';
  return notice(pack.recovered ? 'Emoji pack ready' : copy ? `${kind} copied` : `${kind} updated`,
    pack.recovered ? 'Telegram returned the complete pack after the publish timeout.' : undefined, {
    rows: [['Pack', pack.title], ['Items', String(pack.count)],
      ...(showCompletion ? [['Progress', segmentedPackBar(pack.count, pack.count)] as [string, string]] : [])],
    buttons: [[{ label: 'Open ' + kind.toLowerCase(), iconEmoji: '🎁', style: 'success', url: pack.url }]],
  });
}

function safeFailure(error: unknown, fallback: string) {
  if (error instanceof StickerPackError || error instanceof StickerTranscodeError) return error.message;
  if (error instanceof Error && /ffmpeg|enoent/i.test(error.message)) {
    return 'Media conversion is unavailable on this host. Ask the bot operator to check FFmpeg.';
  }
  return fallback;
}

export class StickerToolkit {
  private readonly pending = new Map<string, Pending>();
  private readonly active = new Set<number>();

  constructor(private readonly packs: StickerPacks, private readonly now = Date.now) {}

  private prune() {
    for (const [token, row] of this.pending) {
      if (row.expires <= this.now()) this.pending.delete(token);
    }
  }

  bind(token: string, promptId: number) {
    const request = this.pending.get(token);
    if (request && !request.promptId && Number.isSafeInteger(promptId) && promptId > 0) request.promptId = promptId;
  }

  cancel(token: string) { this.pending.delete(token); }

  async command(tg: TelegramClient, message: Message, cmd: StickerCommand,
    input: string, botUsername?: string): Promise<Result> {
    const actor = message.sender;
    if (!human(actor)) return { view: notice('Sticker toolkit', 'Use this command from your own account.') };
    const args = input.trim();
    if (cmd === 'packkang' || cmd === 'emojipackkang') {
      return this.preview(tg, message, cmd, args, actor);
    }

    if (this.active.has(actor.id) || this.active.size >= 4) {
      return { view: notice('Sticker toolkit', 'Another sticker job is running. Try again shortly.') };
    }
    this.active.add(actor.id);
    try {
      const source = await resolveStickerSource(tg, message);
      if (!source) return { view: notice('Reply needed', 'Reply to an accessible sticker, custom emoji, image, GIF or short video. Protected media are not copied.') };
      if (cmd === 'getstid' || cmd === 'getstickerid') {
        if (!source.documentId || !source.sticker) return { view: notice('Sticker ID', 'Reply to a sticker or single custom emoji.') };
        return { view: notice(source.isCustomEmoji ? 'Custom emoji ID' : 'Sticker ID', undefined, {
          rows: [['Telegram document ID', source.documentId], ['Format', source.sticker.sourceType]],
        }) };
      }
      if (cmd === 'kang' || cmd === 'emojikang') {
        if (!botUsername) return { view: notice('Sticker pack', 'The bot needs a public username to manage packs.') };
        if (!validTitle(args)) return { view: notice('Pack title', 'Choose a title of up to 48 characters.') };
        const expected = cmd === 'emojikang' ? 'emoji' : 'sticker';
        const native = source.sticker && (source.isCustomEmoji ? 'emoji' : 'sticker') === expected
          ? source.sticker : undefined;
        const converted = native ? undefined : await transcodeSticker(await downloadStickerSource(tg, source), source.kind,
          'kang', undefined, { customEmoji: expected === 'emoji' });
        const item = native ?? (converted && (converted.kind === 'staticSticker' || converted.kind === 'videoSticker')
          ? { ...converted, kind: converted.kind } : undefined);
        if (!item) return { view: notice('Sticker pack', 'The conversion did not produce a supported sticker.') };
        const pack = await this.packs.add(tg, actor, botUsername, args || undefined, message.chat.inputPeer, item, expected);
        return { view: resultCard(pack, false) };
      }
      if (!source.sticker) return { view: notice('Sticker needed', 'Reply to a sticker or one custom emoji to convert or rotate it.') };
      const degrees = cmd === 'convert' ? undefined : degreesOf(args);
      if (cmd !== 'convert' && degrees === undefined) {
        return { view: notice('Rotate a sticker', 'Reply with /rotate 90 (or /reverse 90). Choose an angle from 0° to 360°.') };
      }
      if (cmd === 'convert' && args) return { view: notice('Convert a sticker', 'Reply with /convert. The output format is selected automatically.') };
      const output = await transcodeSticker(await downloadStickerSource(tg, source), source.kind,
        cmd === 'convert' ? 'convert' : 'rotate', degrees);
      const upload = { file: output.data, fileName: output.filename, fileMime: output.mime };
      if (output.kind === 'videoSticker') {
        // The convenience sticker type omits the video metadata Telegram expects on WEBM uploads.
        const uploaded = await tg.uploadFile({ ...upload, abortSignal: AbortSignal.timeout(30_000) });
        return { media: { _: 'inputMediaUploadedDocument', mimeType: output.mime, file: uploaded.inputFile,
          nosoundVideo: true,
          attributes: [
            { _: 'documentAttributeFilename', fileName: output.filename },
            { _: 'documentAttributeSticker', alt: source.emoji || '✨', stickerset: { _: 'inputStickerSetEmpty' } },
            { _: 'documentAttributeVideo', w: output.width, h: output.height, duration: output.duration ?? 3, nosound: true },
          ] } };
      }
      if (output.kind === 'staticSticker') {
        return { media: { type: 'sticker', ...upload, alt: source.emoji || '✨' } };
      }
      if (output.kind === 'video') return { media: { type: 'video', ...upload, supportsStreaming: true } };
      // Keep the PNG alpha channel and deliver actual GIF bytes.
      return { media: { type: 'document', ...upload } };
    } catch (error) {
      log.warn('Sticker toolkit command failed', error);
      return { view: notice('Sticker toolkit', safeFailure(error,
        'Could not complete this request. Try a supported smaller file or check the pack link first.')) };
    } finally {
      this.active.delete(actor.id);
    }
  }

  private async preview(tg: TelegramClient, message: Message,
    cmd: 'packkang' | 'emojipackkang', args: string, actor: User): Promise<Result> {
    this.prune();
    const chatId = message.chat.id;
    if (this.pending.size >= MAX_PENDING || Array.from(this.pending.values()).some(p => p.actorId === actor.id)) {
      return { view: notice('Pack copy', 'Confirm or cancel your current preview before creating another.') };
    }
    if (this.active.size >= 4 || this.active.has(actor.id)) {
      return { view: notice('Pack copy', 'Another sticker job is running. Try again shortly.') };
    }
    this.active.add(actor.id);
    try {
      const reply = message.replyToMessage;
      let source;
      let title: string | undefined;
      // A forum topic header is not the source sticker; a pack name can still be used normally.
      if (reply && !(reply.isForumTopic && reply.id === reply.threadId)) {
        const fromReply = await resolveStickerSource(tg, message);
        source = fromReply?.sticker;
        title = args || undefined;
      } else {
        const token = args.split(/\s+/u, 1)[0] ?? '';
        source = shortPackName(token);
        title = args.slice(token.length).trim() || undefined;
      }
      if (!source || (title !== undefined && !validTitle(title))) {
        return { view: notice('Pack copy', 'Reply to a sticker in the pack with /packkang [new title], or use a public pack link. Use /emojipackkang for emoji-only copying.') };
      }
      if (message.chat.type === 'chat' && message.chat.hasContentProtection) {
        return { view: notice('Pack copy', 'Copying is disabled in chats with protected content.') };
      }
      const pack = await this.packs.read(tg, source);
      const convertToEmoji = cmd === 'emojipackkang' && pack.type === 'sticker';
      if (this.pending.size >= MAX_PENDING) return { view: notice('Pack copy', 'Too many open previews. Try again shortly.') };
      const token = randomBytes(12).toString('base64url');
      this.pending.set(token, { chatId, actorId: actor.id, source: pack, title, convertToEmoji, expires: this.now() + PREVIEW_TTL });
      return { token, view: notice(convertToEmoji ? 'Convert sticker pack' : 'Copy a pack',
        'A new pack will belong to your Telegram account.', {
        rows: [['Source', pack.title], ['Kind', convertToEmoji ? 'Stickers → custom emoji' :
          pack.type === 'emoji' ? 'Custom emoji' : 'Stickers'],
          ['Items', String(pack.count)], ['New title', title ?? pack.title + (convertToEmoji ? ' · Emoji Copy' : ' · Copy')]],
        noteLines: ['Only copy packs you have permission to reuse. The original pack is not changed.',
          convertToEmoji ? 'Static, animated and video stickers can share one pack. Nothing is skipped.' :
            'This preview expires after three minutes.'],
        buttons: [[
          { label: convertToEmoji ? 'Convert to emoji pack' : 'Confirm pack copy', iconEmoji: '✅', style: 'success', callback: PACK_CLONE_PREFIX + 'yes:' + token },
          { label: 'Cancel', iconEmoji: '✖️', style: 'danger', callback: PACK_CLONE_PREFIX + 'no:' + token },
        ], ...(convertToEmoji ? [[{ label: 'Check existing pack', iconEmoji: '🔍',
          callback: PACK_CLONE_PREFIX + 'check:' + token }]] : [])],
      }) };
    } catch (error) {
      log.warn('Sticker pack preview failed', error);
      return { view: notice('Pack copy', safeFailure(error, 'Could not read the complete source pack. Nothing was copied.')) };
    } finally {
      this.active.delete(actor.id);
    }
  }

  async callback(tg: TelegramClient, chat: Message['chat'], actor: User, promptId: number,
    data: string, botUsername?: string): Promise<PackCallbackResult> {
    this.prune();
    const match = /^(yes|no|check):([A-Za-z0-9_-]{16})$/.exec(data.slice(PACK_CLONE_PREFIX.length));
    const token = match?.[2];
    const row = token ? this.pending.get(token) : undefined;
    if (!row || !token) return { toast: 'This pack preview expired.' };
    if (!human(actor) || row.actorId !== actor.id || row.chatId !== chat.id || row.promptId !== promptId) {
      return { toast: 'Only the person who requested this preview can use it.' };
    }
    if (match?.[1] === 'no' || chat.type === 'chat' && chat.hasContentProtection) {
      this.pending.delete(token);
      return { toast: 'Pack copy cancelled.', view: notice('Pack copy cancelled', 'Nothing was copied.') };
    }
    if (!botUsername) return { toast: 'A public bot username is required.' };
    if (this.active.has(actor.id) || this.active.size >= 4) return { toast: 'Another sticker job is running. Try again shortly.' };
    if (match?.[1] === 'check') {
      if (!row.convertToEmoji) return { toast: 'This preview has no conversion destination.' };
      this.active.add(actor.id);
      try {
        const pack = await this.packs.findConvertedPack(tg, actor, botUsername, row.source, row.title);
        if (!pack) return { toast: 'No pack found under this title yet. Nothing was created.' };
        this.pending.delete(token);
        return { toast: 'An existing pack was found.', view: notice('Existing emoji pack', 'Telegram returned a pack at the expected link. Nothing was changed.', {
          rows: [['Pack', pack.title], ['Found', `${pack.count} / ${row.source.count} items`]],
          buttons: [[{ label: 'Open emoji pack', iconEmoji: '🎁', style: 'success', url: pack.url }]],
        }) };
      } catch (error) {
        log.warn('Sticker pack lookup failed', error);
        return { toast: safeFailure(error, 'Telegram did not confirm the lookup. Nothing was changed.') };
      } finally { this.active.delete(actor.id); }
    }
    this.pending.delete(token);
    this.active.add(actor.id);
    const converting = row.convertToEmoji;
    const mode = converting ? 'convert' : 'copy';
    let job: Promise<{ view: View }> | undefined;
    const run = (showProgress?: (view: View) => void) => job ??= (async () => {
      const report = showProgress
        ? (progress: Parameters<typeof packProgressView>[1]) => showProgress(packProgressView(row.source.title, progress, mode))
        : undefined;
      try {
        const pack = converting
          ? await this.packs.convertToEmoji(tg, actor, botUsername, row.source, row.title, report)
          : await this.packs.clone(tg, actor, botUsername, row.source, row.title, report);
        return { view: resultCard(pack, true, !converting) };
      } catch (error) {
        log.warn('Sticker pack job failed', error);
        const kind = converting || row.source.type === 'emoji' ? 'emoji' : 'sticker';
        return { view: notice(converting ? 'Pack conversion' : 'Pack copy', safeFailure(error,
          `Telegram did not confirm the result. Check your ${kind} packs before retrying.`)) };
      } finally { this.active.delete(actor.id); }
    })();
    return { toast: converting ? 'Converting the pack…' : 'Copying the pack…',
      view: packProgressView(row.source.title, { ready: 0, total: row.source.count,
        stage: converting ? 'converting' : 'checking' }, mode), run };
  }
}
