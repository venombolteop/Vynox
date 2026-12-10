/** Millisecond ceilings; successful operations still return immediately. */
export const mediaTimeouts = {
  apiSearch: 12_000,
  apiResolve: 15_000,
  apiPlaylist: 20_000,
  apiLyrics: 35_000,
  apiDownload: 120_000,
  apiDownloadBeforeFallback: 45_000,
  apiClip: 28_000,
  apiClipBeforeFallback: 8_000,
  localSearch: 25_000,
  localResolve: 25_000,
  localPlaylist: 35_000,
  localAudio: 120_000,
  localVideo: 180_000,
  localClip: 32_000,
  clipPreparation: 45_000,
  socketSeconds: 12,
} as const;
