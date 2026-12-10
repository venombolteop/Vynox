import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { welcomeLinks } from './welcome-links.js';
import { chatConfig } from './scope.js';

export function config(env = process.env) {
  const apiId = Number(env.VM_API_ID);
  const apiHash = env.VM_API_HASH?.trim() ?? '';
  if (!Number.isSafeInteger(apiId) || apiId < 1 || !/^[a-f0-9]{32}$/i.test(apiHash)) {
    throw new Error('Set VM_API_ID and VM_API_HASH in the local environment.');
  }
  const scope = chatConfig(env);
  const sample = env.VM_TEST_AUDIO?.trim() || undefined;
  const ffmpeg = env.VM_FFMPEG?.trim() || '/usr/bin/ffmpeg';
  if ((sample && !isAbsolute(sample)) || !isAbsolute(ffmpeg)) throw new Error('Test audio and FFmpeg paths must be absolute.');
  const emoji = Object.fromEntries(['MUSIC', 'PAUSE', 'PLAY', 'SKIP', 'STOP', 'QUEUE'].flatMap(key => {
    const value = env['VM_EMOJI_' + key]?.trim();
    return value && /^[1-9]\d{0,18}$/.test(value) ? [[key, value]] : [];
  })) as Record<string, string>;
  const owner = env.VM_OWNER_ID?.trim();
  const ownerId = owner && /^[1-9][0-9]{0,15}$/.test(owner) ? Number(owner) : undefined;
  const autoUpdate = env.VM_AUTO_UPDATE === '1';
  const enableUpdates = autoUpdate || env.VM_ENABLE_UPDATES === '1';
  if (enableUpdates && (!ownerId || !Number.isSafeInteger(ownerId))) throw new Error('Set VM_OWNER_ID before enabling updates.');
  const mediaBase = env.VM_MEDIA_URL?.trim() || undefined;
  const mediaMode = env.VM_MEDIA_MODE?.trim() || 'auto';
  if (!['auto', 'api', 'local'].includes(mediaMode)) throw new Error('VM_MEDIA_MODE must be auto, api or local.');
  if (mediaMode === 'api' && !mediaBase) throw new Error('Set VM_MEDIA_URL in API mode.');
  const explicitBin = env.VM_YTDLP_BIN?.trim();
  const bin = explicitBin || join(homedir(), '.local', 'share', 'venommusic-next', 'youtube', 'bin', 'yt-dlp');
  const wantsLocal = mediaMode === 'local' || (mediaMode === 'auto' && !mediaBase && (explicitBin || existsSync(bin)));
  let localYoutube;
  if (wantsLocal) {
    const cookies = env.VM_YTDLP_COOKIES?.trim() || undefined;
    const proxy = env.VM_YTDLP_PROXY?.trim() || undefined;
    if (!isAbsolute(bin) || (cookies && !isAbsolute(cookies))) throw new Error('yt-dlp and cookie paths must be absolute.');
    if (proxy) {
      let url: URL;
      try { url = new URL(proxy); } catch { throw new Error('Invalid VM_YTDLP_PROXY.'); }
      if (!['http:', 'https:', 'socks4:', 'socks4a:', 'socks5:', 'socks5h:'].includes(url.protocol) ||
        !url.hostname || (url.pathname && url.pathname !== '/') || url.search || url.hash ||
        /[\s"'\\#]/u.test(proxy)) throw new Error('Invalid VM_YTDLP_PROXY.');
    }
    const fragmentsRaw = env.VM_YTDLP_FRAGMENTS?.trim() || '4';
    if (!/^[1-6]$/.test(fragmentsRaw)) throw new Error('VM_YTDLP_FRAGMENTS must be an integer from 1 to 6.');
    const aria2c = env.VM_YTDLP_ARIA2C_BIN?.trim() || undefined;
    if (aria2c && (!isAbsolute(aria2c) || basename(aria2c) !== 'aria2c' || /[:\r\n]/.test(aria2c)))
      throw new Error('VM_YTDLP_ARIA2C_BIN must be an absolute path to aria2c.');
    localYoutube = { bin, cookies, proxy, ffmpeg, fragments: Number(fragmentsRaw), aria2c };
  }
  return { apiId, apiHash, ownerId, welcome: welcomeLinks(env, ownerId), enableUpdates, autoUpdate, scope, ffmpeg, sample, emoji, emojiFile: env.VM_SMART_EMOJI_FILE?.trim(), mediaBase, localYoutube, mediaKey: env.VM_MEDIA_KEY?.trim(),
    botToken: env.VM_BOT_TOKEN?.trim(), stateDir: resolve(env.VM_STATE_DIR || 'state') };
}
