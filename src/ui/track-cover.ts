import type { InputPeerLike, TelegramClient, tl } from '@mtcute/node';
import { bounded } from '../bot/time.js';
import type { Track } from '../playback/rooms.js';
import { createLogger } from '../logger.js';

const log = createLogger('covers');

export type TrackPhoto = tl.RawInputPhoto;
type Uploader = Pick<TelegramClient, 'uploadFile' | 'resolvePeer' | 'call'>;
const maxBytes = 768 * 1024;

export function trackCoverUrl(track: Pick<Track, 'source' | 'id'> | undefined) {
  if (track?.source !== 'api' || !/^[A-Za-z0-9_-]{11}$/.test(track.id)) return;
  return 'https://i.ytimg.com/vi/' + track.id + '/hqdefault.jpg';
}

async function coverBytes(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes ||
      !/^image\/jpeg(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '')) {
    void response.body?.cancel().catch(error => log.debug('Rejected cover body cancellation failed', error));
    return;
  }
  const reader = response.body.getReader();
  const parts: Buffer[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) return;
      parts.push(Buffer.from(chunk.value));
    }
  } finally { void reader.cancel().catch(error => log.debug('Cover reader cancellation failed', error)); }
  if (bytes < 4) return;
  const data = Buffer.concat(parts);
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return data;
}

/** Per-chat cached MTProto photos. Thumbnail work never runs in the player/voice path. */
export class TrackCovers {
  private readonly cache = new Map<string, { until: number; photo: Promise<TrackPhoto | undefined> }>();
  private active = 0;
  constructor(private readonly tg: Uploader, private readonly fetcher = fetch,
    private readonly clock = Date.now, private readonly stopping?: AbortSignal) {}
  get(chat: number, peer: InputPeerLike, track: Pick<Track, 'source' | 'id'> | undefined) {
    const url = trackCoverUrl(track);
    if (!url || this.stopping?.aborted) return Promise.resolve(undefined);
    const key = chat + ':' + track!.id;
    const candidate = this.cache.get(key);
    if (candidate && candidate.until > this.clock()) return candidate.photo;
    if (this.active >= 6) return Promise.resolve(undefined);
    if (this.cache.size >= 128) this.cache.delete(this.cache.keys().next().value!);
    const entry = { until: this.clock() + 12 * 60_000, photo: Promise.resolve<TrackPhoto | undefined>(undefined) };
    this.active++;
    const timeout = AbortSignal.timeout(4500);
    const signal = this.stopping ? AbortSignal.any([timeout, this.stopping]) : timeout;
    entry.photo = bounded((async () => {
      const data = await coverBytes(await this.fetcher(url, { signal, redirect: 'error', headers: { accept: 'image/jpeg' } }));
      if (!data || signal.aborted) return;
      const file = await this.tg.uploadFile({ file: data, fileName: 'cover.jpg', fileMime: 'image/jpeg', abortSignal: signal });
      const target = await this.tg.resolvePeer(peer);
      if (signal.aborted) return;
      const uploaded = await this.tg.call({ _: 'messages.uploadMedia', peer: target, media: { _: 'inputMediaUploadedPhoto', file: file.inputFile } },
        { timeout: 4000, floodSleepThreshold: 0, maxRetryCount: 0, abortSignal: signal });
      if (uploaded._ === 'messageMediaPhoto' && uploaded.photo?._ === 'photo') {
        const p = uploaded.photo;
        return { _: 'inputPhoto', id: p.id, accessHash: p.accessHash, fileReference: p.fileReference } satisfies TrackPhoto;
      }
      return undefined;
    })(), 4600).catch(error => {
      log.debug('Track cover preparation failed', error);
      return undefined;
    }).then(photo => {
      if (!photo) entry.until = this.clock() + 90_000;
      return photo;
    }).finally(() => { this.active--; });
    this.cache.set(key, entry);
    return entry.photo;
  }
}
