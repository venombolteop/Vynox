import type { InputPeerLike, TelegramClient } from '@mtcute/node';
import { bounded } from '../bot/time.js';
import { WaifuImArt } from '../modules/pampa/media/waifu.js';
import { IMAGE_WAIT_MS } from '../modules/pampa/ui/image-deadline.js';
import type { TrackPhoto } from './track-cover.js';

type ArtSource = Pick<WaifuImArt, 'ensure' | 'pick'>;
type ArtClient = Pick<TelegramClient, 'resolvePeer' | 'call'>;
type Entry = { until: number; photo?: TrackPhoto; result: Promise<TrackPhoto | undefined> };
const noArt = Promise.resolve(undefined);
const unavailableFor = 60_000;

function publicImageUrl(value?: string) {
  if (!value || value.length > 600) return;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
        !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(host) ||
        /\.(?:local|internal|localhost|test|onion|invalid)$/.test(host) ||
        /\.(?:gif|mp4|webm|svg)$/i.test(url.pathname)) return;
    return url.href;
  } catch { return; }
}

/** Use the existing Pampa gallery; only Telegram fetches the selected image URL. */
export class CommandArt {
  private active = 0;
  private readonly cache = new Map<number, Entry>();
  constructor(private readonly tg: ArtClient, private readonly signal: AbortSignal,
    private readonly gallery: ArtSource = new WaifuImArt(), private readonly now = Date.now) {}

  peek(chatId: number) {
    const entry = this.cache.get(chatId);
    return !this.signal.aborted && entry && entry.until > this.now() ? entry.photo : undefined;
  }

  /** Optional art must never delay the first reply. Warm it for subsequent cards. */
  take(chatId: number, peer: InputPeerLike, existing?: TrackPhoto): TrackPhoto | undefined {
    if (existing) return existing;
    const ready = this.peek(chatId);
    if (!ready) void this.get(chatId, peer);
    return ready;
  }

  get(chatId: number, peer: InputPeerLike, existing?: TrackPhoto): Promise<TrackPhoto | undefined> {
    if (existing) return Promise.resolve(existing);
    if (this.signal.aborted || !Number.isSafeInteger(chatId) || !chatId) return noArt;
    const entry = this.cache.get(chatId);
    if (entry && entry.until > this.now()) return entry.result;
    if (this.active >= 4) return noArt;
    const next: Entry = { until: this.now() + 10 * 60_000, result: noArt };
    this.active++;
    const timeout = AbortSignal.any([this.signal, AbortSignal.timeout(IMAGE_WAIT_MS)]);
    next.result = bounded((async () => {
      await this.gallery.ensure();
      const url = publicImageUrl(this.gallery.pick()?.url);
      if (!url || timeout.aborted) return;
      const target = await this.tg.resolvePeer(peer);
      if (timeout.aborted) return;
      const uploaded = await this.tg.call({
        _: 'messages.uploadMedia', peer: target,
        media: { _: 'inputMediaPhotoExternal', url },
      }, { abortSignal: timeout, floodSleepThreshold: 0, maxRetryCount: 0 });
      if (uploaded._ !== 'messageMediaPhoto' || uploaded.photo?._ !== 'photo' || timeout.aborted) return;
      const { id, accessHash, fileReference } = uploaded.photo;
      return { _: 'inputPhoto', id, accessHash, fileReference } satisfies TrackPhoto;
    })(), IMAGE_WAIT_MS).catch(() => undefined).then(photo => {
      if (photo) next.photo = photo;
      else next.until = this.now() + unavailableFor;
      return photo;
    }).finally(() => { this.active--; });
    this.cache.delete(chatId);
    if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(chatId, next);
    return next.result;
  }
}
