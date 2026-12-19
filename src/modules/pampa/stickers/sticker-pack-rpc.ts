// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { createHash } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { StickerSet, type InputPeerLike, type InputStickerSetItem, type Sticker, type TelegramClient, type User, type tl } from '@mtcute/node';
import { downloadStickerSource, verifiedPackItemSource, type StickerSource } from './sticker-source.js';
import { PackLogs, diagnosticError, packRpcCode, type PackLogStage } from './pack-logs.js';
import { stickerByteLimit, StickerTranscodeError, transcodeSticker } from './sticker-transcode.js';
import type { PackProgress } from './pack-progress.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-stickers');

type Client = Pick<TelegramClient, 'getStickerSet' | 'createStickerSet' | 'addStickerToSet' | 'uploadFile' | 'uploadMedia'>;
type PackKind = 'sticker' | 'emoji';
export type StickerUpload = Readonly<{ data: Buffer; kind: 'staticSticker' | 'videoSticker'; filename: string; mime: string;
  width?: number; height?: number; duration?: number }>;
export type StickerPackResult = Readonly<{ type: PackKind; title: string; shortName: string; count: number; url: string; recovered?: true }>;
export type StickerPackPreview = Readonly<{ type: PackKind; id: string; title: string; shortName: string; count: number; fingerprint: string }>;

const shortPattern = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
const validShort = (name: string) => shortPattern.test(name) && !name.includes('__');
const MAX = { sticker: 120, emoji: 200 } satisfies Record<PackKind, number>;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const defaultEmoji = '💬';
const inputMedia = (id: tl.RawInputDocument): tl.RawInputMediaDocument => ({ _: 'inputMediaDocument', id });
const clean = (text: string) => text.normalize('NFC').replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, ' ')
  .trim().replace(/\s+/gu, ' ');
const boundedTitle = (text: string) => Array.from(clean(text)).slice(0, 64).join('');
const visibleEmoji = (text: string) => text && text.length <= 96 ? text : defaultEmoji;
const shortFromInput = (input: string) => {
  const handle = input.trim().replace(/^https:\/\/t\.me\/(?:addstickers|addemoji)\//i, '');
  return validShort(handle) ? handle : undefined;
};
export class StickerPackError extends Error { override readonly name = 'StickerPackError'; }
const publicFailure = () => new StickerPackError('Telegram did not confirm the pack change. Check the pack before retrying.');
const refExpired = (error: unknown) => /^FILE_REFERENCE_(?:[0-9]{1,3}_)?(?:EXPIRED|INVALID)$/.test(packRpcCode(error) ?? '');
const errorHint = (error: unknown) => {
  const code = packRpcCode(error);
  return code ? ` (${code})` : '';
};

type Full = { preview: StickerPackPreview; files: InputStickerSetItem[]; stickers: Sticker[] };
type Recorded = { telegram_id: string; short_name: string };
const packUrl = (type: PackKind, name: string) => `https://t.me/${type === 'emoji' ? 'addemoji' : 'addstickers'}/${name}`;

function describe(set: StickerSet): StickerPackResult {
  if (!set.isFull || (set.type !== 'sticker' && set.type !== 'emoji') || !validShort(set.shortName) ||
      !Number.isInteger(set.count) || set.count < 1 || set.count > MAX[set.type] ||
      set.full?.documents.length !== set.count || set.stickers.length !== set.count ||
      set.stickers.some(item => item.sticker.stickerType !== set.type)) throw new StickerPackError('Telegram did not return a complete supported pack.');
  return { type: set.type, title: boundedTitle(set.title), shortName: set.shortName, count: set.count, url: packUrl(set.type, set.shortName) };
}

function inspect(set: StickerSet): Full {
  const { type, title, shortName, count } = describe(set);
  // Keep full order with emoji labels; input references never leave the service.
  const members = set.stickers;
  if (members.length !== count || members.some(item => item.sticker.stickerType !== type)) {
    throw new StickerPackError('The source pack contains unsupported or unavailable entries. Nothing was copied.');
  }
  const id = set.brief.id.toString();
  const files: InputStickerSetItem[] = members.map(({ sticker, emoji, alt }) => ({
    file: inputMedia(sticker.inputDocument), emojis: visibleEmoji(emoji || alt),
  }));
  const observed = members.map(({ sticker, emoji, alt }) => [sticker.inputDocument.id.toString(), emoji, alt]);
  if (new Set(observed.map(item => item[0])).size !== count) throw new StickerPackError('The source pack contains duplicate or unavailable entries.');
  return { preview: { id, type, title, shortName, count,
    fingerprint: digest(JSON.stringify([id, type, title, shortName.toLowerCase(), observed])) }, files,
    stickers: members.map(item => item.sticker) };
}

function ownerIdentity(owner: User, botUsername: string, key: string) {
  if (owner.type !== 'user' || owner.isBot || owner.isDeleted || !Number.isSafeInteger(owner.id) || owner.id <= 0) {
    throw new StickerPackError('Use your own named Telegram account to manage a pack.');
  }
  if (!/^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(botUsername) || botUsername.includes('__')) {
    throw new StickerPackError('This bot username cannot be used for sticker pack names.');
  }
  const suffix = '_by_' + botUsername.toLowerCase();
  const slot = digest(JSON.stringify([owner.id, botUsername.toLowerCase(), key]));
  const name = 'pampa_' + slot.slice(0, 64 - suffix.length - 6) + suffix;
  return { slot, name };
}

/** Native animated stickers and custom emoji use Telegram's same TGS canvas. */
function nativeTgsDocument(item: StickerSource | null | undefined): tl.RawInputDocument | undefined {
  return item?.kind === 'tgs' && item.sticker?.sourceType === 'animated' &&
    item.sticker.width === 512 && item.sticker.height === 512 && item.fileSize <= 64 * 1024 &&
    item.document?.fileReference.length ? item.document : undefined;
}

function conversionIdentity(owner: User, botUsername: string, source: StickerPackPreview, title?: string) {
  if (!validShort(source.shortName) || source.type !== 'sticker') {
    throw new StickerPackError('Choose a complete regular sticker pack for conversion.');
  }
  const display = boundedTitle(title || '') || boundedTitle(source.title + ' · Emoji Copy');
  return { display, ...ownerIdentity(owner, botUsername, JSON.stringify(['emoji-copy', source.id, display.toLowerCase()])) };
}

function packInputUser(peer: tl.TypeInputPeer): tl.TypeInputUser {
  if (peer._ === 'inputPeerUser') return { _: 'inputUser', userId: peer.userId, accessHash: peer.accessHash };
  if (peer._ === 'inputPeerUserFromMessage') return {
    _: 'inputUserFromMessage', peer: peer.peer, msgId: peer.msgId, userId: peer.userId,
  };
  throw new StickerPackError('Telegram did not provide a verified pack owner.');
}

/** Submit pre-uploaded document references directly; no upload, resolver or second create during publication. */
export async function publishConvertedEmojiPack(tg: Pick<TelegramClient, 'call'>, owner: tl.TypeInputUser,
  title: string, name: string, stickers: tl.RawInputStickerSetItem[]) {
  return tg.call({
    _: 'stickers.createStickerSet', emojis: true, userId: owner,
    title, shortName: name, stickers,
  }, { floodSleepThreshold: 0, maxRetryCount: 0, throw503: true, timeout: 30_000 });
}

async function fetchConvertedDestination(tg: Pick<TelegramClient, 'call'>, name: string, timeout = 8_000) {
  const response = await tg.call({
    _: 'messages.getStickerSet', stickerset: { _: 'inputStickerSetShortName', shortName: name }, hash: 0,
  }, { timeout, floodSleepThreshold: 0, maxRetryCount: 0 }).catch((error: unknown) => {
    if (packRpcCode(error) === 'STICKERSET_INVALID') return undefined;
    throw new StickerPackError('Telegram could not check the destination pack. Try the lookup again later.');
  });
  return response && new StickerSet(response);
}

function correctFormats(output: StickerSet, items: readonly (StickerSource | null)[]) {
  const returned = output.stickers;
  return returned.length === items.length && items.every((item, index) => {
    const sticker = returned[index]?.sticker;
    const kind = item?.kind === 'tgs' ? 'animated' : item?.kind === 'webm' ? 'video' : 'static';
    return sticker?.sourceType === kind && (kind === 'animated' || (sticker.width === 100 && sticker.height === 100));
  });
}

/** One mutation may complete after the RPC times out. Poll by the already chosen name, never create again. */
async function reconcileConvertedPack(tg: Pick<TelegramClient, 'call'>, name: string, title: string,
  items: readonly (StickerSource | null)[]): Promise<StickerPackResult | undefined> {
  for (const delay of [0, 800, 2_000]) {
    if (delay) await sleep(delay);
    try {
      const output = await fetchConvertedDestination(tg, name, 4_000);
      if (!output) continue;
      const { preview } = inspect(output);
      if (preview.shortName.toLowerCase() !== name || preview.title !== title || preview.type !== 'emoji') return;
      if (preview.count !== items.length || !correctFormats(output, items)) continue;
      return { ...describe(output), recovered: true };
    } catch (error) {
      // A failed read says nothing about the mutation. The number of lookups is bounded.
      log.debug('Converted pack reconciliation lookup failed', error);
    }
  }
}

async function materialize(tg: Client, peer: InputPeerLike, source: Sticker | StickerUpload, type: PackKind) {
  if (!('data' in source)) {
    if (source.stickerType !== type) throw new StickerPackError('The replied sticker does not match this pack type.');
    return { file: inputMedia(source.inputDocument), emojis: visibleEmoji(source.emoji) };
  }
  const video = source.kind === 'videoSticker';
  const { data } = source;
  const size = type === 'emoji' ? 100 : 512;
  const w = source.width ?? size, h = source.height ?? size;
  const duration = source.duration ?? 3;
  const limit = stickerByteLimit(video, type === 'emoji');
  if (data.length > limit) {
    throw new StickerPackError(`The converted ${video ? 'video' : 'image'} exceeds the ${limit / 1024} KiB limit.`);
  }
  const validMedia = video
    ? source.mime === 'video/webm' && data.subarray(0, 4).toString('hex') === '1a45dfa3' &&
      Number.isFinite(duration) && duration > 0 && duration <= 3
    : source.kind === 'staticSticker' && source.mime === 'image/webp' &&
      data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
  if (!validMedia || ![w, h].every(n => Number.isInteger(n) && n > 0 && n <= size) || Math.max(w, h) !== size ||
      (type === 'emoji' && (w !== size || h !== size))) {
    throw new StickerPackError('The converted file does not match Telegram sticker limits.');
  }
  const name = 'pampa-kang.' + (video ? 'webm' : 'webp');
  const uploaded = await tg.uploadFile({ file: data, fileName: name, fileMime: source.mime, abortSignal: AbortSignal.timeout(30_000) });
  const attributes: tl.TypeDocumentAttribute[] = [
    { _: 'documentAttributeFilename', fileName: name },
    // Telegram's TDLib uploads a provisional sticker document for both kinds.
    // The create-set emoji flag (or existing set type when adding) determines
    // the final documentAttributeCustomEmoji; the client does not claim free use.
    { _: 'documentAttributeSticker', alt: defaultEmoji, stickerset: { _: 'inputStickerSetEmpty' } },
    video ? { _: 'documentAttributeVideo', w, h, duration, nosound: true } : { _: 'documentAttributeImageSize', w, h },
  ];
  const media = await tg.uploadMedia({ _: 'inputMediaUploadedDocument', file: uploaded.inputFile,
    mimeType: source.mime, attributes, nosoundVideo: video }, { peer });
  if (media.type !== 'sticker' || (media.stickerType !== 'sticker' && media.stickerType !== type) || media.inputDocument._ !== 'inputDocument' ||
      media.sourceType !== (video ? 'video' : 'static')) throw new StickerPackError('Telegram did not recognize the upload as a sticker.');
  const uploadedBytes = Number(media.fileSize);
  if (!Number.isSafeInteger(uploadedBytes) || uploadedBytes < 1 || uploadedBytes > limit) {
    throw new StickerPackError(`Telegram returned an upload with an invalid size for the ${limit / 1024} KiB limit.`);
  }
  return { file: inputMedia(media.inputDocument), emojis: defaultEmoji };
}

export class StickerPacks {
  private readonly db: DatabaseSync;
  readonly logs: PackLogs;
  private readonly busy = new Set<string>();
  private emojiConversionActive = false;
  constructor(filename: string) {
    this.db = new DatabaseSync(filename);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS sticker_packs(slot TEXT PRIMARY KEY, telegram_id TEXT NOT NULL, short_name TEXT NOT NULL);`);
    this.logs = new PackLogs(this.db);
  }
  close() { this.db.close(); }

  private async exclusive<T>(slot: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy.has(slot) || this.busy.size >= 32) throw new StickerPackError('A pack operation is already running. Try again shortly.');
    this.busy.add(slot);
    try { return await fn(); }
    catch (error) {
      if (error instanceof StickerPackError) throw error;
      log.warn('Sticker pack operation failed unexpectedly', error);
      throw publicFailure();
    }
    finally { this.busy.delete(slot); }
  }
  private record(slot: string, name: string, set: StickerSet, type: PackKind, count: number) {
    const result = describe(set);
    if (result.shortName.toLowerCase() !== name || result.count !== count || result.type !== type) throw publicFailure();
    this.db.prepare('INSERT INTO sticker_packs(slot,telegram_id,short_name) VALUES (?,?,?)')
      .run(slot, set.brief.id.toString(), result.shortName);
    return result;
  }

  async add(tg: Client, owner: User, botUsername: string, title: string | undefined, peer: InputPeerLike,
    source: Sticker | StickerUpload, kind?: PackKind): Promise<StickerPackResult> {
    const inferred = 'data' in source ? 'sticker' : source.stickerType;
    if (inferred === 'mask') throw new StickerPackError('Mask packs are not supported.');
    const type = kind ?? inferred;
    if (!('data' in source) && type !== inferred) throw new StickerPackError('The replied sticker does not match this pack type.');
    const givenTitle = title && boundedTitle(title);
    const display = givenTitle || boundedTitle(`${clean(owner.displayName) || 'My'} · Pampa ${type === 'emoji' ? 'Emoji' : 'Stickers'}`);
    const { slot, name } = ownerIdentity(owner, botUsername, JSON.stringify(['kang', type, givenTitle?.toLowerCase() || '']));
    return this.exclusive(slot, async () => {
      const saved = this.db.prepare('SELECT telegram_id,short_name FROM sticker_packs WHERE slot=?').get(slot) as Recorded | undefined;
      let prior: StickerSet | undefined;
      if (saved) {
        prior = await tg.getStickerSet(saved.short_name);
        const pack = describe(prior);
        if (prior.brief.id.toString() !== saved.telegram_id || pack.shortName.toLowerCase() !== name || pack.type !== type) {
          throw new StickerPackError('The saved pack identity no longer matches Telegram. No change was made.');
        }
        if (pack.count >= MAX[type]) throw new StickerPackError('This pack is full. Choose a different pack title.');
      }
      const item = await materialize(tg, peer, source, type);
      if (!prior) {
        // Do not adopt any existing short name even if Telegram reports an occupied name.
        return this.record(slot, name, await tg.createStickerSet({
          owner, type, title: display, shortName: name, stickers: [item],
        }), type, 1);
      }
      const result = await tg.addStickerToSet(prior.inputStickerSet, item);
      const info = describe(result);
      if (result.brief.id.toString() !== prior.brief.id.toString() || info.shortName.toLowerCase() !== name ||
          info.type !== type || info.count !== prior.count + 1) throw publicFailure();
      return info;
    });
  }

  async read(tg: Client, source: Sticker | string): Promise<StickerPackPreview> {
    const input = typeof source === 'string' ? shortFromInput(source) : source.inputStickerSet;
    if (!input || (typeof input !== 'string' && input._ !== 'inputStickerSetID' && input._ !== 'inputStickerSetShortName')) {
      throw new StickerPackError('Reply to a sticker from a pack, or give its public short name.');
    }
    try {
      const set = await tg.getStickerSet(input);
      const pack = inspect(set).preview;
      if (typeof source !== 'string' && (pack.type !== source.stickerType ||
          !set.stickers.some(item => item.sticker.inputDocument.id.toString() === source.inputDocument.id.toString()) ||
          (typeof input !== 'string' && input._ === 'inputStickerSetID' && input.id.toString() !== pack.id))) {
        throw new StickerPackError('The returned pack does not match the replied sticker.');
      }
      if (typeof input === 'string' && input.toLowerCase() !== pack.shortName.toLowerCase()) {
        throw new StickerPackError('The returned pack does not match that short name.');
      }
      return pack;
    } catch (error) {
      if (error instanceof StickerPackError) throw error;
      log.warn('Sticker pack read failed unexpectedly', error);
      throw new StickerPackError('Telegram could not read a complete sticker pack.');
    }
  }

  /** Read only: do not adopt a remote pack into the local ownership record. */
  async findConvertedPack(tg: Pick<TelegramClient, 'call'>, owner: User, botUsername: string,
    source: StickerPackPreview, title?: string): Promise<StickerPackResult | undefined> {
    const { display, name } = conversionIdentity(owner, botUsername, source, title);
    const output = await fetchConvertedDestination(tg, name);
    if (!output) return;
    const result = describe(output);
    if (result.shortName.toLowerCase() !== name || result.type !== 'emoji' || result.title !== display) {
      throw new StickerPackError('A destination pack exists but its details do not match. Nothing was changed.');
    }
    return result;
  }

  async convertToEmoji(tg: Client & Pick<TelegramClient, 'downloadAsIterable' | 'call'>, owner: User, botUsername: string,
    source: StickerPackPreview, title?: string,
    progress?: (update: PackProgress) => void): Promise<StickerPackResult> {
    const emit = (update: PackProgress) => {
      // A progress display must never stop a valid conversion.
      try { progress?.(update); } catch (error) { log.debug('Sticker pack progress update failed', error); }
    };
    if (this.emojiConversionActive) throw new StickerPackError('Another pack conversion is running. Try again when it finishes.');
    const { display, slot, name } = conversionIdentity(owner, botUsername, source, title);
    const ownerPeer = owner.inputPeer;
    const packOwner = packInputUser(ownerPeer);
    this.emojiConversionActive = true;
    try {
      return await this.exclusive(slot, async () => {
        if (this.db.prepare('SELECT 1 FROM sticker_packs WHERE slot=?').get(slot)) {
          throw new StickerPackError('You already converted this pack with that title. Choose a different title.');
        }
        const deadline = Date.now() + 10 * 60_000;
        const readCurrent = async () => {
          const pack = inspect(await tg.getStickerSet(source.shortName));
          if (pack.preview.fingerprint !== source.fingerprint || pack.preview.id !== source.id ||
              pack.preview.type !== 'sticker') {
            throw new StickerPackError('The source pack changed. Open a new preview before converting.');
          }
          return pack;
        };
        const current = await readCurrent().catch((error: unknown) => {
          this.logs.write({ stage: 'source', total: source.count, code: diagnosticError(error) });
          if (error instanceof StickerPackError) throw error;
          throw new StickerPackError(`The source pack could not be verified${errorHint(error)}. No emoji pack was created.`);
        });
        const items = current.stickers.map(verifiedPackItemSource);
        if (items.some(item => !item) || items.reduce((total, item) => total + (item?.fileSize ?? 0), 0) > 64 * 1024 * 1024) {
          this.logs.write({ stage: 'source', total: items.length });
          throw new StickerPackError('This pack contains unsupported or oversized media. No emoji pack was created.');
        }
        this.logs.write({ stage: 'started', total: items.length });
        const checkpoints = new Set([0.25, 0.5, 0.75].map(part => Math.ceil(items.length * part)));
        const converted: tl.RawInputStickerSetItem[] = [];
        const nativeAnimations: number[] = [];
        const documentIds = new Map<string, number>();
        const download = async (index: number, item: StickerSource) => {
          try { return await downloadStickerSource(tg, item); }
          catch (error) {
            if (!refExpired(error) || Date.now() >= deadline) throw error;
            // Re-read once; only accept a fresh location from the identical source pack.
            const refreshed = await readCurrent();
            const sticker = refreshed.stickers[index];
            const source = sticker && verifiedPackItemSource(sticker);
            if (!source) throw error;
            return await downloadStickerSource(tg, source);
          }
        };
        for (const [index, item] of items.entries()) {
          if (Date.now() >= deadline || !item) {
            this.logs.write({ stage: 'timeout', item: index + 1, total: items.length, format: item?.kind });
            throw new StickerPackError('The conversion timed out. No emoji pack was created.');
          }
          let phase: PackLogStage = 'download';
          try {
            let document: tl.RawInputDocument;
            if (item.kind === 'tgs') {
              phase = 'source';
              const native = nativeTgsDocument(item);
              if (!native) throw new StickerPackError('Telegram did not provide a valid native TGS reference.');
              document = native;
              nativeAnimations.push(index);
            } else {
              const data = await download(index, item);
              phase = 'conversion';
              const emoji = await transcodeSticker(data, item.kind, 'kang', 0, { customEmoji: true });
              if (emoji.kind !== 'staticSticker' && emoji.kind !== 'videoSticker') throw new Error('Unexpected format');
              phase = 'upload';
              // Associate uploads with the pack owner, not the group.
              const uploaded = await materialize(tg, ownerPeer, emoji, 'emoji');
              const media = uploaded.file;
              if (media._ !== 'inputMediaDocument' || media.id._ !== 'inputDocument') throw new Error('Expected document');
              document = media.id;
            }
            const id = document.id.toString();
            const prior = documentIds.get(id);
            if (prior !== undefined) {
              throw new StickerPackError(`Telegram returned the same output for items ${prior} and ${index + 1}.`);
            }
            documentIds.set(id, index + 1);
            converted.push({ _: 'inputStickerSetItem', document,
              emoji: current.files[index]?.emojis ?? defaultEmoji });
            if (converted.length < items.length) {
              emit({ ready: converted.length, total: items.length, stage: 'converting' });
              if (checkpoints.has(converted.length)) this.logs.write({ stage: 'progress', item: converted.length, total: items.length });
            }
          } catch (error) {
            const hint = errorHint(error);
            this.logs.write({ stage: phase, item: index + 1, total: items.length, format: item.kind, code: diagnosticError(error) });
            const note = error instanceof StickerPackError || error instanceof StickerTranscodeError ? ' ' + error.message : '';
            throw new StickerPackError(`Item ${index + 1} of ${items.length} (${item.kind}) failed during ${phase}${hint}. No emoji pack was created.${note}`);
          }
        }
        if (Date.now() >= deadline) {
          this.logs.write({ stage: 'timeout', total: items.length });
          throw new StickerPackError('The conversion timed out. No emoji pack was created.');
        }
        if (nativeAnimations.length) {
          // A large conversion can outlive the source file references. Refresh
          // from the same fingerprint immediately before creating anything.
          try {
            const refreshed = await readCurrent();
            for (const index of nativeAnimations) {
              const sticker = refreshed.stickers[index];
              const document = nativeTgsDocument(sticker && verifiedPackItemSource(sticker));
              const entry = converted[index];
              if (!document || !entry || entry.document._ !== 'inputDocument' ||
                  entry.document.id.toString() !== document.id.toString()) {
                throw new StickerPackError('A native animation changed or could not be verified. No emoji pack was created.');
              }
              entry.document = document;
            }
          } catch (error) {
            this.logs.write({ stage: 'source', total: items.length, format: 'tgs', code: diagnosticError(error) });
            if (error instanceof StickerPackError) throw error;
            throw new StickerPackError(`Telegram could not refresh the animated stickers${errorHint(error)}. No emoji pack was created.`);
          }
          if (Date.now() >= deadline) {
            this.logs.write({ stage: 'timeout', total: items.length });
            throw new StickerPackError('The conversion timed out. No emoji pack was created.');
          }
        }
        emit({ ready: converted.length, total: items.length, stage: 'publishing' });
        this.logs.write({ stage: 'publishing', total: items.length });
        let response: Awaited<ReturnType<typeof publishConvertedEmojiPack>>;
        try {
          response = await publishConvertedEmojiPack(tg, packOwner, display, name, converted);
        } catch (error) {
          const problem = diagnosticError(error);
          const hint = problem === 'LOCAL_ERROR' ? '' : ` (${problem})`;
          if (/^RPC_N?503(?:\/|$)/.test(problem) || problem === 'CLIENT_TIMEOUT') {
            this.logs.write({ stage: 'publish-timeout', total: converted.length, code: problem });
            emit({ ready: converted.length, total: items.length, stage: 'verifying' });
            const recovered = await reconcileConvertedPack(tg, name, display, items);
            if (recovered) {
              // The remote result is usable, but don't adopt it into the local
              // mutation record without the original create response.
              this.logs.write({ stage: 'recovered', total: recovered.count });
              return recovered;
            }
          }
          this.logs.write({ stage: 'publish', total: converted.length, code: problem });
          if (packRpcCode(error) === 'PACK_SHORT_NAME_OCCUPIED') {
            throw new StickerPackError('A pack with this generated name already exists. Check your emoji packs or choose a different title.');
          }
          if (problem === 'RPC_400/STICKER_VIDEO_BIG') {
            throw new StickerPackError('Telegram rejected an oversized video emoji (STICKER_VIDEO_BIG). No pack was created.');
          }
          throw new StickerPackError(`Telegram did not confirm publishing the emoji pack${hint}. Check your emoji packs before retrying.`);
        }
        try {
          const output = new StickerSet(response);
          if (!correctFormats(output, items)) throw new StickerPackError('Telegram did not confirm every item’s expected format.');
          const result = this.record(slot, name, output, 'emoji', current.preview.count);
          this.logs.write({ stage: 'complete', total: result.count });
          return result;
        } catch (error) {
          log.debug('Published emoji pack verification failed', error);
          this.logs.write({ stage: 'verify', total: converted.length });
          throw new StickerPackError('Telegram responded, but the new emoji pack could not be verified. Check your emoji packs before retrying.');
        }
      });
    } finally {
      this.emojiConversionActive = false;
    }
  }

  async clone(tg: Client, owner: User, botUsername: string, source: StickerPackPreview, title?: string,
    progress?: (update: PackProgress) => void): Promise<StickerPackResult> {
    if (!validShort(source.shortName) || (source.type !== 'sticker' && source.type !== 'emoji')) {
      throw new StickerPackError('The source pack is not supported.');
    }
    const display = boundedTitle(title || '') || boundedTitle(source.title + ' · Copy');
    const { slot, name } = ownerIdentity(owner, botUsername, JSON.stringify(['clone', source.type, source.id, display.toLowerCase()]));
    return this.exclusive(slot, async () => {
      const current = inspect(await tg.getStickerSet(source.shortName));
      if (current.preview.fingerprint !== source.fingerprint || current.preview.id !== source.id || current.preview.type !== source.type) {
        throw new StickerPackError('The source pack changed. Open a new preview before copying it.');
      }
      if (this.db.prepare('SELECT 1 FROM sticker_packs WHERE slot=?').get(slot)) {
        throw new StickerPackError('You already copied this pack with that title. Choose a different title.');
      }
      // Existing Telegram documents are verified together and published in one call.
      try { progress?.({ ready: current.files.length, total: current.preview.count, stage: 'publishing' }); }
      catch (error) { log.debug('Sticker pack progress update failed', error); }
      const set = await tg.createStickerSet({
        owner, title: display, shortName: name, type: source.type, stickers: current.files,
      });
      return this.record(slot, name, set, source.type, current.preview.count);
    });
  }
}
