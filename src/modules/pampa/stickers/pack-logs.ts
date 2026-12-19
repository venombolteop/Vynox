// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { tl } from '@mtcute/core';
import type { DatabaseSync } from 'node:sqlite';
import type { View } from '../ui/cards.js';
import { rpcText } from '../ui/anchored-card.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-pack');

const stages = ['download', 'conversion', 'upload', 'publish', 'verify', 'complete', 'source', 'timeout', 'started', 'progress', 'publishing', 'publish-timeout', 'recovered'] as const;
export type PackLogStage = typeof stages[number];
const formats = ['image', 'static', 'gif', 'video', 'tgs', 'webm'];
const safeRpcName = /^(?:FILE_REFERENCE_(?:[0-9]{1,3}_)?(?:EXPIRED|INVALID|EMPTY)|FLOOD_(?:PREMIUM_)?WAIT(?:_[0-9]{1,7})?|(?:PACK|STICKER|STICKERS|STICKERSET|DOCUMENT|MEDIA|FILE_PART|CHAT|USER|PEER)_[A-Z0-9]+(?:_[A-Z0-9]+){0,5}|RICH_MESSAGE_INVALID|INTERNAL|TIMEOUT)$/;
const fallbackCode = /^(?:CLIENT_TIMEOUT|CLIENT_PEER|CLIENT_INPUT|CLIENT_NETWORK|CLIENT_PROTOCOL|CLIENT_SERIALIZATION|CLIENT_UNSUPPORTED|CLIENT_EXCEPTION|LOCAL_ERROR)$/;
const codePattern = (code: string) => {
  if (code.length > 70) return false;
  const rpc = /^RPC_N?[1-6][0-9]{2}(?:\/(.+))?$/.exec(code);
  return rpc ? !rpc[1] || safeRpcName.test(rpc[1]) : fallbackCode.test(code) || safeRpcName.test(code);
};

/** Prefer the SDK's typed error; no free-form error text or stacks in an exported log. */
export function packRpcCode(error: unknown): string | undefined {
  if (tl.RpcError.is(error)) {
    const { text } = error;
    let token: string = text;
    const args = error as unknown as { seconds?: number; duration?: number; which?: number };
    const param = args.seconds ?? args.duration ?? args.which;
    if (Number.isInteger(param) && param! >= 0 && param! <= 9_999_999) token = token.replace('%d', String(param));
    return token.length <= 60 && safeRpcName.test(token) ? token : undefined;
  }
  // Old wrappers may expose just these fixed recoverable codes as an Error string.
  return /\b(?:FILE_REFERENCE_(?:[0-9]{1,3}_)?(?:EXPIRED|INVALID)|PACK_SHORT_NAME_OCCUPIED|FLOOD_(?:PREMIUM_)?WAIT_[0-9]{1,7})\b/
    .exec(rpcText(error))?.[0];
}

export function diagnosticError(error: unknown): string {
  return classifyDiagnostic(error, 0);
}

function classifyDiagnostic(error: unknown, depth: number): string {
  const code = packRpcCode(error);
  if (error instanceof Error) {
    // Some callers wrap an RPC error or load it from another SDK copy.
    const remote = error as Error & { code?: unknown; text?: unknown };
    const numeric = remote.code;
    if (typeof numeric === 'number' && Number.isInteger(numeric) &&
        Math.abs(numeric) >= 100 && Math.abs(numeric) <= 699 &&
        (tl.RpcError.is(error) || (typeof remote.text === 'string' &&
          error.message.startsWith(`Telegram API error ${numeric}: `)))) {
      const tag = code ?? (typeof remote.text === 'string' && remote.text.length <= 60 && safeRpcName.test(remote.text)
        ? remote.text : undefined);
      return `RPC_${numeric < 0 ? 'N' : ''}${Math.abs(numeric)}${tag ? '/' + tag : ''}`;
    }
    if (code) return code;
    if (depth < 2 && error.cause !== undefined && error.cause !== error) {
      const cause = classifyDiagnostic(error.cause, depth + 1);
      if (cause !== 'LOCAL_ERROR') return cause;
    }
    switch (error.constructor.name) {
      case 'MtTimeoutError':
      case 'ConnectTimeoutError': return 'CLIENT_TIMEOUT';
      case 'MtPeerNotFoundError':
      case 'MtInvalidPeerTypeError': return 'CLIENT_PEER';
      case 'MtArgumentError':
      case 'MtTypeAssertionError': return 'CLIENT_INPUT';
      case 'TlUnknownObjectError':
      case 'MtSecurityError': return 'CLIENT_PROTOCOL';
      case 'MtUnsupportedError': return 'CLIENT_UNSUPPORTED';
      case 'TransportError': return 'CLIENT_NETWORK';
      case 'RangeError': return 'CLIENT_SERIALIZATION';
      case 'TypeError':
      case 'ReferenceError': return 'CLIENT_EXCEPTION';
    }
    if (error.name === 'TimeoutError' || error.name === 'AbortError') return 'CLIENT_TIMEOUT';
    if (['ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT', 'EPIPE', 'ECONNREFUSED'].includes(String(remote.code))) {
      return 'CLIENT_NETWORK';
    }
  }
  return code ?? 'LOCAL_ERROR';
}

export type PackLog = { time: number; stage: PackLogStage; total: number; item?: number; format?: string; code?: string };
const retention = 7 * 24 * 60 * 60 * 1000;
const within = (n: number, max: number) => Number.isSafeInteger(n) && n > 0 && n <= max;

function safeEvent(event: PackLog) {
  if (!Number.isSafeInteger(event.time) || event.time < 0 || event.time > 8.64e15 ||
      !stages.includes(event.stage) || !within(event.total, 200)) return;
  return {
    time: event.time, stage: event.stage, total: event.total,
    item: event.item && within(event.item, event.total) ? event.item : undefined,
    format: event.format && formats.includes(event.format) ? event.format : undefined,
    code: event.code && codePattern(event.code) ? event.code : undefined,
  };
}

export class PackLogs {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS sticker_pack_diagnostics(
      seq INTEGER PRIMARY KEY, ts INTEGER NOT NULL, stage TEXT NOT NULL, total INTEGER NOT NULL,
      item INTEGER, format TEXT, code TEXT
    ) STRICT;`);
  }

  write(event: Omit<PackLog, 'time'>, now = Date.now()) {
    const safe = safeEvent({ ...event, time: now });
    if (!safe) return;
    const detail = safe.item ? ` item=${safe.item}/${safe.total}` : ` items=${safe.total}`;
    const format = safe.format ? ` format=${safe.format}` : '';
    const code = safe.code ? ` (${safe.code})` : '';
    if (!['complete', 'started', 'progress', 'publishing', 'publish-timeout', 'recovered'].includes(event.stage))
      log.warn('Emoji pack operation failed', undefined, { stage: safe.stage, total: safe.total, item: safe.item, format: safe.format, code: safe.code });
    try {
      this.db.prepare('INSERT INTO sticker_pack_diagnostics(ts,stage,total,item,format,code) VALUES(?,?,?,?,?,?)')
        .run(safe.time, safe.stage, safe.total, safe.item ?? null, safe.format ?? null, safe.code ?? null);
      this.db.prepare(`DELETE FROM sticker_pack_diagnostics WHERE ts < ? OR seq NOT IN
        (SELECT seq FROM sticker_pack_diagnostics ORDER BY seq DESC LIMIT 50)`).run(now - retention);
    } catch (error) {
      log.debug('Sticker pack diagnostic write failed', error);
    }
  }

  recent(limit: number, now = Date.now()) {
    return within(limit, 15) ? this.scan(limit, now) : [];
  }

  retained(now = Date.now()) { return this.scan(50, now); }

  private scan(limit: number, now: number) {
    const entries = this.db.prepare(`SELECT ts AS time, stage, total, item, format, code
      FROM sticker_pack_diagnostics WHERE ts >= ? ORDER BY seq DESC LIMIT ?`).all(now - retention, limit) as PackLog[];
    return entries.flatMap(entry => {
      const clean = safeEvent(entry);
      return clean ? [clean] : [];
    });
  }
}

export function canReadPackLogs(mode: 'group' | 'dm', chatId: number,
  sender: Readonly<{ type: string; id: number; isBot?: boolean; isDeleted?: boolean }>,
  isOwner: (id: number) => boolean) {
  return mode === 'dm' && sender.type === 'user' && !sender.isBot && !sender.isDeleted &&
    within(sender.id, Number.MAX_SAFE_INTEGER) && sender.id === chatId && isOwner(sender.id);
}

export function packLogsLimit(arg: string) {
  const text = arg.trim();
  return !text ? 6 : /^(?:[1-9]|1[0-5])$/.test(text) ? Number(text) : undefined;
}

export function packLogsView(entries: readonly PackLog[], status: 'ok' | 'usage' | 'unavailable' = 'ok'): View {
  const view: View = { title: 'Emoji pack logs', icon: 'guide', iconEmoji: '🧾', quote: 'Owner-only diagnostics · UTC' };
  if (status === 'usage') return { ...view, rows: [['Usage', '/logs [1–15]'], ['Example', '/logs 10']] };
  if (status === 'unavailable') return { ...view, featured: 'Could not read the diagnostic store.' };
  if (!entries.length) return { ...view, featured: 'No recent emoji pack events.',
    lines: ['Older builds did not save this history. New conversion results will appear here.'] };
  return { ...view, columns: ['TIME (UTC)', 'RESULT'], rows: entries.map(event => {
    const when = new Date(event.time).toISOString().slice(5, 19).replace('T', ' ');
    return [when, describePackLog(event)];
  }), lines: ['Only conversion stages and known error codes are saved.'] };
}

const packStageLabels: Record<PackLogStage, string> = {
    download: 'Download failed', conversion: 'Conversion failed', upload: 'Upload failed',
    publish: 'Publish not confirmed (stickers.createStickerSet)', verify: 'New pack not verified', complete: 'Pack published',
    source: 'Source could not be verified', timeout: 'Conversion timed out',
    started: 'Source verified; conversion started', progress: 'Items ready for publication',
    publishing: 'Publishing (stickers.createStickerSet)',
    'publish-timeout': 'Publish timed out; checking Telegram', recovered: 'Complete pack verified after timeout',
  };

export function describePackLog(event: PackLog) {
  const count = event.item ? `item ${event.item}/${event.total}` : `${event.total} items`;
  return [packStageLabels[event.stage], count, event.format, event.code].filter(Boolean).join(' · ');
}
