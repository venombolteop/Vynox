import { logFailure } from '../log.js';
import { isServerRef, mediaApiCodes, type ApiFailureFields } from './api-failure.js';

/** Only enumerated outcomes cross from a media process into a Telegram log. */
export const mediaStages = {
  search: 'Search', resolve: 'Track lookup', 'playlist/info': 'Playlist lookup', download: 'Download', lyrics: 'Lyrics',
  metadata: 'Platform metadata', match: 'Track matching', decode: 'FFmpeg preparation', input: 'Source validation', queue: 'Queue admission',
} as const;
export type MediaStage = keyof typeof mediaStages;
export const apiReasons = {
  network: 'Connection failed', timeout: 'Request timed out', http: 'HTTP rejection', response: 'Invalid or missing media response', empty: 'No playable search matches',
} as const;
export type ApiIncident = { stage: MediaStage; reason: keyof typeof apiReasons; status?: number; backoff?: true } & ApiFailureFields;
export const localReasons = {
  timeout: 'Downloader timed out', network: 'DNS, TLS or network error', rate: 'YouTube rate limited the request',
  denied: 'YouTube refused the request', auth: 'YouTube requires sign-in', private: 'Video is private or unavailable',
  solver: 'JavaScript signature solver failed', runtime: 'Downloader executable or runtime unavailable',
  credentials: 'Cookie or proxy configuration could not be used', wpc: 'Optional WPC setup unavailable or busy',
  busy: 'Local downloader has no free slot', data: 'Invalid downloader response',
  limits: 'No playable download within the size, duration or disk limits', unknown: 'Downloader exited without a recognized reason',
} as const;
export type LocalReason = keyof typeof localReasons;
export const stepReasons = {
  http: 'Platform returned an HTTP error', timeout: 'Operation timed out', network: 'Network request failed',
  metadata: 'No usable public track metadata', 'no-match': 'No matching playable tracks',
  'invalid-input': 'Invalid or unsupported source', 'queue-rejected': 'The queue or player could not accept this request',
  'queue-full': 'This request would exceed the 30-track queue', 'queue-busy': 'Player capacity is busy',
  'preview-playing': 'A Blindbeat clip is preparing or playing', 'group-left': 'The bot is no longer available in the group',
  decode: 'FFmpeg could not decode usable media', 'media-input': 'Local file or Telegram media could not be read',
  'invalid-output': 'Decoded audio or video failed validation',
} as const;
export const fallbackReasons = {
  attempted: 'Attempted; see local yt-dlp result',
  rejection: 'Not attempted: HTTP response is not eligible for fallback',
  disabled: 'Not attempted: no local fallback configured',
} as const;
export const webSearchReasons = {
  'not-eligible': 'Not attempted after downloader rejection',
  unavailable: 'Not available in the current configuration',
  'no-match': 'Tried; no matching public results',
  'not-completed': 'Tried; public search did not complete',
} as const;
export type MediaDiagnostic = { stage: MediaStage; api?: ApiIncident; local?: LocalReason; elapsedMs?: number;
  webSearch?: keyof typeof webSearchReasons; reason?: keyof typeof stepReasons; status?: number; fallback?: keyof typeof fallbackReasons;
  decoderInput?: 'Media API' | 'Local yt-dlp' | 'Telegram' | 'Local sample' };

export class LocalYoutubeError extends Error {
  constructor(message: string, readonly reason: LocalReason, public webSearch?: keyof typeof webSearchReasons, cause?: unknown) { super('Local YouTube: ' + message, { cause }); }
}
export class MediaFailure extends Error {
  constructor(message: string, readonly diagnostic: MediaDiagnostic, cause?: unknown) { super(message, { cause }); }
}
export const mediaDiagnostic = (error: unknown) => error instanceof MediaFailure ? error.diagnostic : undefined;

/** Inspect a bounded subprocess excerpt; never return the matched text. */
export function classifyYoutubeFailure(stderr: string): LocalReason {
  if (/HTTP Error 429|\(429\)|too many requests/i.test(stderr)) return 'rate';
  if (/private video|video unavailable|video has been removed|not available in your country/i.test(stderr)) return 'private';
  if (/sign in|log in|login required|authentication required|age.restricted/i.test(stderr)) return 'auth';
  if (/HTTP Error (?:401|403)|\((?:401|403)\)|forbidden/i.test(stderr)) return 'denied';
  if (/signature solving failed|challenge solving failed|no supported javascript runtime/i.test(stderr)) return 'solver';
  if (/no module named|syntaxerror|requires python|unsupported python|exec format error/i.test(stderr)) return 'runtime';
  if (/timed?\s*out|timeout/i.test(stderr)) return 'timeout';
  if (/proxyerror|proxy authentication/i.test(stderr)) return 'credentials';
  if (/connection refused|failed to resolve|name or service not known|temporary failure in name resolution|network is unreachable|certificate verify failed|unable to download webpage/i.test(stderr)) return 'network';
  return 'unknown';
}

export const playbackFailureReasons = {
  'source-failed': 'Media lookup or source validation failed',
  'slots-full': 'All playback slots were busy',
  'call-not-available': 'Voice chat was unavailable or the assistant could not access it',
  'call-rate-limited': 'Telegram rate-limited the Voice Chat join',
  'call-connection-failed': 'Telegram rejected the Voice Chat join',
  'call-join-unconfirmed': 'Telegram join was not confirmed; no automatic rejoin',
  'call-answer-missing': 'Telegram did not return an audio connection',
  'call-native-failed': 'Voice transport did not become ready',
  'call-muted': 'Telegram reported that the assistant cannot unmute itself in this call',
  'call-retry-exhausted': 'Voice Chat connection failed after one automatic retry',
  'media-prepare-failed': 'Audio preparation failed; check the media source, media API and FFmpeg',
  'start-failed': 'Could not start playback',
  'voice-interrupted': 'Voice connection or stream was interrupted',
} as const;

type Detail = [label: string, value: string, role: 'SOURCE' | 'WARN' | 'CLOCK'];
export function mediaFailureRows(media: MediaDiagnostic | undefined): Detail[] {
  if (!media || !Object.hasOwn(mediaStages, media.stage)) return [];
  const rows: Detail[] = [['Media step', mediaStages[media.stage], 'SOURCE']];
  if (media.reason && Object.hasOwn(stepReasons, media.reason)) {
    const status = media.reason === 'http' && Number.isInteger(media.status) && media.status! >= 400 && media.status! <= 599 ? ' ' + media.status : '';
    rows.push(['Step outcome', stepReasons[media.reason] + status, 'WARN']);
  }
  if (media.decoderInput && ['Media API', 'Local yt-dlp', 'Telegram', 'Local sample'].includes(media.decoderInput))
    rows.push(['Media received from', media.decoderInput, 'SOURCE']);
  const api = media.api;
  if (api && Object.hasOwn(apiReasons, api.reason)) {
    const status = api.reason === 'http' && Number.isInteger(api.status) && api.status! >= 400 && api.status! <= 599 ? ' ' + api.status : '';
    rows.push(['Media API', apiReasons[api.reason] + status + (api.backoff === true ? ' · using recent failure' : ''), 'WARN']);
    if (api.serverCode && Object.hasOwn(mediaApiCodes, api.serverCode))
      rows.push(['API reason', api.serverCode + ' · ' + mediaApiCodes[api.serverCode], 'WARN']);
    if (isServerRef(api.serverRef)) rows.push(['API reference', api.serverRef, 'SOURCE']);
  }
  if (media.local && Object.hasOwn(localReasons, media.local))
    rows.push(['Local yt-dlp', localReasons[media.local], 'WARN']);
  if (media.fallback && Object.hasOwn(fallbackReasons, media.fallback))
    rows.push(['Fallback', fallbackReasons[media.fallback], 'SOURCE']);
  if (media.webSearch && Object.hasOwn(webSearchReasons, media.webSearch))
    rows.push(['YouTube web search', webSearchReasons[media.webSearch], 'SOURCE']);
  if (typeof media.elapsedMs === 'number' && Number.isFinite(media.elapsedMs) && media.elapsedMs >= 0 && media.elapsedMs <= 600_000)
    rows.push(['Media attempts', (media.elapsedMs / 1_000).toFixed(2) + ' s', 'CLOCK']);
  return rows;
}

export const playbackCommands = ['/play', '/playlist', '/vplay', '/search'] as const;
export const playbackSources = ['YouTube playlist', 'YouTube video', 'Keyword search', 'Telegram attachment', 'Telegram audio post', 'Telegram video post', 'Unsupported link',
  'Spotify', 'Apple Music', 'SoundCloud', 'JioSaavn', 'Resso'] as const;
export type PlaybackTrace = { reference: string; command: typeof playbackCommands[number]; source: typeof playbackSources[number] };

/** Host diagnostics use the same bounded provider categories, with the underlying exception. */
export function logMediaFailure(stage: string, error: unknown, chatId?: number) {
  const detail = mediaFailureRows(mediaDiagnostic(error)).map(([name, value]) => name + '=' + value).join('; ');
  logFailure('media', stage + (detail ? ': ' + detail : ''), error, chatId);
}
