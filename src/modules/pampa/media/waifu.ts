// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { boundedJson } from '../../../media/json-response.js';
import type { View } from '../ui/cards.js';
import { escapeHtml } from '../ui/cards.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-art');

export const waifuCommands = ['waifu', 'neko', 'husbando', 'kitsune'] as const;
export type WaifuCommand = typeof waifuCommands[number];

export type WaifuImage = Readonly<{
  url: string;
  artist?: string;
  artistUrl?: string;
  sourceUrl?: string;
  width?: number;
  height?: number;
}>;

type Fetcher = (url: string, init?: RequestInit) =>
  Promise<{ ok: boolean; status?: number; json(): Promise<unknown> }>;

const META: Record<WaifuCommand, { label: string; emoji: string; title: string; quote: string }> = {
  waifu: {
    label: 'Waifu', emoji: '🌸', title: 'Waifu drop',
    quote: 'A mature-styled SFW waifu from a curated gallery.',
  },
  neko: {
    label: 'Neko', emoji: '🐱', title: 'Neko drop',
    quote: 'A soft SFW neko, delivered straight over HTTPS.',
  },
  husbando: {
    label: 'Husbando', emoji: '🌙', title: 'Husbando drop',
    quote: 'A SFW husbando card with artist credit.',
  },
  kitsune: {
    label: 'Kitsune', emoji: '🦊', title: 'Kitsune drop',
    quote: 'A SFW kitsune from the nekos.best gallery.',
  },
};

const primary = (type: WaifuCommand) => `https://nekos.best/api/v2/${type}`;
const fallbacks = (type: WaifuCommand) =>
  type === 'waifu' || type === 'neko' ? [`https://api.waifu.pics/sfw/${type}`] : [];
// Waifu.marek-server's SFW oppai gallery keeps the random pick to adult
// character designs while staying outside explicit categories.
const waifuImGallery = 'https://api.marek-server.com/images'
  + '?IncludedTags=oppai&IncludedTags=waifu&IsNsfw=false'
  + '&ExcludedTags=ero&ExcludedTags=ecchi&ExcludedTags=hentai'
  + '&ExcludedTags=paizuri&ExcludedTags=oral&ExcludedTags=ass&PageSize=100';
// Safebooru's general rating is SFW; absurdres keeps the random pick to
// high-resolution adult character designs instead of low-quality artwork.
const matureGallery = 'https://safebooru.org/index.php?page=dapi&s=post&q=index'
  + '&tags=mature_female+large_breasts+absurdres&json=1&limit=100';
const danbooruGallery = 'https://danbooru.donmai.us/posts.json'
  + '?tags=rating%3Ageneral+mature_female&limit=100';

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

function httpsUrl(value: unknown): string | undefined {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 600) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

/** Accepts both nekos.best (`results[0]`) and waifu.pics (`url`) shapes. */
export function parseWaifu(payload: unknown): WaifuImage | null {
  const root = record(payload);
  if (!root) return null;
  const results = Array.isArray(root.results) ? root.results : [];
  const first = record(results[0]) ?? root;
  const url = httpsUrl(first.url);
  if (!url) return null;
  const dimensions = record(first.dimensions);
  const width = typeof dimensions?.width === 'number' ? dimensions.width : undefined;
  const height = typeof dimensions?.height === 'number' ? dimensions.height : undefined;
  const artist = typeof first.artist_name === 'string' ? text(first.artist_name, 80) : undefined;
  const artistUrl = httpsUrl(first.artist_href);
  const sourceUrl = httpsUrl(first.source_url) ?? httpsUrl(first.source);
  return {
    url,
    ...(artist ? { artist } : {}),
    ...(artistUrl ? { artistUrl } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(width && height ? { width, height } : {}),
  };
}

const BLOCKED_TAGS = new Set(['loli', 'child', 'shota', 'toddler', 'baby', 'young']);
const SAFE_RATINGS = new Set(['g', 'general', 'safe']);

function parseBooruPost(value: unknown): WaifuImage | null {
  const post = record(value);
  if (!post) return null;
  // Danbooru uses `g`, Safebooru uses `general` or `safe`.
  if (typeof post.rating !== 'string' || !SAFE_RATINGS.has(post.rating)) return null;
  const tagList = typeof post.tag_string === 'string'
    ? post.tag_string.split(/\s+/)
    : typeof post.tags === 'string' ? post.tags.split(/\s+/) : [];
  if (tagList.some(tag => BLOCKED_TAGS.has(tag))) return null;
  // Prefer the full-resolution file, then the smaller rendition.
  const url = httpsUrl(post.file_url) ?? httpsUrl(post.large_file_url)
    ?? httpsUrl(post.sample_url);
  if (!url) return null;
  const id = typeof post.id === 'number' ? post.id : undefined;
  const width = typeof post.image_width === 'number' && post.image_width > 0
    ? post.image_width
    : typeof post.sample_width === 'number' && post.sample_width > 0
      ? post.sample_width
      : typeof post.width === 'number' && post.width > 0 ? post.width : undefined;
  const height = typeof post.image_height === 'number' && post.image_height > 0
    ? post.image_height
    : typeof post.sample_height === 'number' && post.sample_height > 0
      ? post.sample_height
      : typeof post.height === 'number' && post.height > 0 ? post.height : undefined;
  const artist = typeof post.tag_string_artist === 'string'
    ? text(post.tag_string_artist.split(/\s+/)[0] ?? '', 80) : undefined;
  const sourceUrl = httpsUrl(post.source) ?? (id
    ? (artist
      ? `https://danbooru.donmai.us/posts/${id}`
      : `https://safebooru.org/index.php?page=post&s=view&id=${id}`)
    : undefined);
  return {
    url,
    ...(artist ? { artist } : {}),
    ...(artist ? {
      artistUrl: `https://danbooru.donmai.us/posts?tags=${encodeURIComponent(artist)}`,
    } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    ...(width && height ? { width, height } : {}),
  };
}

/** Pick one SFW mature post; the array is already filtered to safe tags. */
export function parseBooru(payload: unknown, pick: () => number = Math.random): WaifuImage | null {
  if (!Array.isArray(payload)) return null;
  const safe = payload.map(parseBooruPost)
    .filter((image): image is WaifuImage => image !== null);
  if (!safe.length) return null;
  const index = Math.min(safe.length - 1, Math.max(0, Math.floor(pick() * safe.length)));
  return safe[index] ?? null;
}

function parseWaifuImArtist(value: unknown): { name?: string; url?: string } {
  const artist = record(value);
  if (!artist) return {};
  const name = typeof artist.name === 'string' ? text(artist.name, 80) : undefined;
  const url = httpsUrl(artist.pixiv) ?? httpsUrl(artist.twitter)
    ?? httpsUrl(artist.patreon) ?? httpsUrl(artist.deviantArt);
  return { ...(name ? { name } : {}), ...(url ? { url } : {}) };
}

function parseWaifuImItem(value: unknown): WaifuImage | null {
  const item = record(value);
  if (!item || item.isNsfw !== false) return null;
  const tags = Array.isArray(item.tags)
    ? item.tags.map(tag => record(tag)?.slug).filter((slug): slug is string =>
      typeof slug === 'string')
    : [];
  if (tags.some(tag => BLOCKED_TAGS.has(tag))) return null;
  const url = httpsUrl(item.url);
  if (!url) return null;
  const artist = parseWaifuImArtist(Array.isArray(item.artists) ? item.artists[0] : undefined);
  const width = typeof item.width === 'number' && item.width > 0 ? item.width : undefined;
  const height = typeof item.height === 'number' && item.height > 0 ? item.height : undefined;
  return {
    url,
    ...(artist.name ? { artist: artist.name } : {}),
    ...(artist.url ? { artistUrl: artist.url } : {}),
    ...(httpsUrl(item.source) ? { sourceUrl: httpsUrl(item.source) } : {}),
    ...(width && height ? { width, height } : {}),
  };
}

/** Pick one SFW item from the Waifu.marek-server API payload. */
export function parseWaifuIm(payload: unknown, pick: () => number = Math.random): WaifuImage | null {
  const root = record(payload);
  const items = Array.isArray(root?.items) ? root.items : [];
  const safe = items.map(parseWaifuImItem)
    .filter((image): image is WaifuImage => image !== null);
  if (!safe.length) return null;
  const index = Math.min(safe.length - 1, Math.max(0, Math.floor(pick() * safe.length)));
  return safe[index] ?? null;
}

/** Return every safe item from the Waifu.marek-server API payload. */
export function parseWaifuImList(payload: unknown): WaifuImage[] {
  const root = record(payload);
  const items = Array.isArray(root?.items) ? root.items : [];
  return items.map(parseWaifuImItem)
    .filter((image): image is WaifuImage => image !== null);
}

/**
 * A tiny in-memory cache of SFW mature artwork so every command card can use
 * the same gallery without hammering the provider on each message.
 */
export class WaifuImArt {
  private images: WaifuImage[] = [];
  private fetchedAt = 0;
  private retryAfter = 0;
  private loading?: Promise<void>;

  constructor(private readonly fetchImpl: Fetcher = fetch,
    private readonly ttlMs = 10 * 60_000) {}

  /** Fetch the gallery once and keep it for later picks. */
  async ensure(): Promise<void> {
    if (this.images.length && Date.now() - this.fetchedAt < this.ttlMs) return;
    if (this.loading) return this.loading;
    if (Date.now() < this.retryAfter) return;
    this.retryAfter = Date.now() + 60_000;
    this.loading = (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8_000);
      timer.unref?.();
      try {
        const response = await this.fetchImpl(waifuImGallery, {
          headers: {
            accept: 'application/json',
            'user-agent': 'PampaRobot/0.1 (SFW image drop)',
          },
          signal: controller.signal,
        });
        const images = parseWaifuImList(await boundedJson(response));
        if (images.length) {
          this.images = images;
          this.fetchedAt = Date.now();
        }
      } catch (error) {
        // Keep cached API art, if any. With an empty cache the card is text-only.
        log.warn('SFW gallery refresh failed', error);
      } finally {
        clearTimeout(timer);
        this.loading = undefined;
      }
    })();
    return this.loading;
  }

  /** Pick one random image from the cached gallery. */
  pick(): WaifuImage | undefined {
    if (!this.images.length) return undefined;
    const index = Math.floor(Math.random() * this.images.length);
    return this.images[index];
  }
}

/** Apply cached gallery art when needed. Never replace media returned by a command. */
export async function withApiArt(view: View, gallery: Pick<WaifuImArt, 'ensure' | 'pick'>,
  decorate = true): Promise<View> {
  let img = view.img;
  if (img === undefined && decorate) {
    await gallery.ensure().catch(error => log.debug('Waifu gallery ensure failed', error));
    img = gallery.pick()?.url;
  }
  if (!img) return view;
  // Telegram fetches stills via messages.uploadMedia, so rich edits receive a
  // native photo reference instead of trying to fetch another raw image URL.
  // Animated media may still be served as a URL; don't cast GIFs as photos.
  let animated = false;
  try { animated = /\.(gif|mp4|webm)$/i.test(new URL(img).pathname); } catch { return view; }
  return { ...view, img, imgSpoiler: view.imgSpoiler ?? true, imgViaPhoto: !animated };
}

function text(value: string, max: number): string | undefined {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean ? clean.slice(0, max) : undefined;
}

export function waifuView(type: WaifuCommand, image: WaifuImage | null): View {
  const meta = META[type];
  const retry = { label: '🎲 Try again', callback: `pampa:waifu:${type}` };
  if (!image) {
    return {
      title: 'Image API is napping', quote: meta.quote, iconEmoji: '🌙',
      lines: ['The SFW image service did not answer. Nothing was sent, and no data was stored.',
        'Try again in a moment — the card re-rolls without a new command.'],
      buttons: [[retry]],
    };
  }
  const rows: [string, string][] = [
    ['Category', meta.label],
    ...(image.artist ? [[
      'Artist',
      image.artistUrl
        ? `<a href="${escapeHtml(image.artistUrl)}">${escapeHtml(image.artist)}</a>`
        : escapeHtml(image.artist),
    ] as [string, string]] : []),
    ...(image.width && image.height
      ? [['Resolution', `${image.width}×${image.height}`] as [string, string]] : []),
  ];
  return {
    img: image.url,
    imgSpoiler: true,
    title: meta.title,
    titleLevel: 3,
    iconEmoji: meta.emoji,
    quote: meta.quote,
    columns: ['DETAIL', 'VALUE'],
    rawRows: rows,
    noteLines: ['Tap the spoiler to reveal the artwork. No age label is printed on the image.'],
    linkRows: image.sourceUrl ? [['Original artwork', image.sourceUrl]] : undefined,
    buttons: [
      [
        { label: '🎲 Another one', callback: `pampa:waifu:${type}` },
        { label: '📚 Media help', callback: 'pampa:help:module:media' },
        { label: '✖ Close', callback: 'pampa:help:close', style: 'danger' },
      ],
    ],
  };
}

export type WaifuDeps = Readonly<{
  fetch?: Fetcher;
  timeoutMs?: number;
  signal?: AbortSignal;
}>;

export async function fetchWaifu(type: WaifuCommand, fetchImpl: Fetcher = fetch,
  timeoutMs = 8_000, signal?: AbortSignal): Promise<WaifuImage | null> {
  const endpoints = type === 'waifu'
    ? [waifuImGallery, matureGallery, danbooruGallery, primary(type), ...fallbacks(type)]
    : [primary(type), ...fallbacks(type)];
  for (const endpoint of endpoints) {
    if (signal?.aborted) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    timer.unref?.();
    try {
      const response = await fetchImpl(endpoint, {
        headers: {
          accept: 'application/json',
          'user-agent': 'PampaRobot/0.1 (SFW image drop)',
        },
        signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      });
      const payload = await boundedJson(response);
      const parsed = Array.isArray(payload)
        ? parseBooru(payload)
        : record(payload)?.items
          ? parseWaifuIm(payload)
          : parseWaifu(payload);
      if (parsed) return parsed;
    } catch (error) {
      // Try the next endpoint; a dead provider must not break the card.
      log.debug('Waifu provider endpoint failed', error);
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export async function waifuCommand(type: WaifuCommand,
  deps: WaifuDeps = {}): Promise<View> {
  return waifuView(type, await fetchWaifu(type, deps.fetch ?? fetch, deps.timeoutMs ?? 8_000, deps.signal));
}

/** Used by the boot card; returns just a safe HTTPS image URL. */
export async function randomMediaUrl(type: WaifuCommand = 'neko',
  fetchImpl: Fetcher = fetch, timeoutMs = 5_000): Promise<string | undefined> {
  return (await fetchWaifu(type, fetchImpl, timeoutMs))?.url;
}
