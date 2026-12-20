import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import type { LocalYoutubeConfig } from '../media/platforms/youtube.js';
import { welcomeLinks } from './welcome-links.js';
import { chatConfig } from './scope.js';
import { selectYoutubeBinary, youtubeToolPaths } from './media-status.js';

export function config(env = process.env) {
  const apiId = Number(env.VM_API_ID);
  const apiHash = env.VM_API_HASH?.trim() ?? '';
  if (!Number.isSafeInteger(apiId) || apiId < 1 || !/^[a-f0-9]{32}$/i.test(apiHash)) {
    throw new Error('Set VM_API_ID and VM_API_HASH in the local environment.');
  }
  const assistantSessionFile = env.VM_ASSISTANT_SESSION_FILE?.trim() || undefined;
  if (assistantSessionFile && !isAbsolute(assistantSessionFile)) {
    throw new Error('VM_ASSISTANT_SESSION_FILE must be an absolute path.');
  }
  const scope = chatConfig(env);
  const idleLeave = env.VM_IDLE_LEAVE_SECONDS?.trim() || '60';
  if (!/^\d{1,3}$/.test(idleLeave) || Number(idleLeave) > 600) throw new Error('VM_IDLE_LEAVE_SECONDS must be an integer from 0 to 600.');
  const idleLeaveMs = Number(idleLeave) * 1000;
  const sample = env.VM_TEST_AUDIO?.trim() || undefined;
  const ffmpeg = env.VM_FFMPEG?.trim() || '/usr/bin/ffmpeg';
  if ((sample && !isAbsolute(sample)) || !isAbsolute(ffmpeg)) throw new Error('Test audio and FFmpeg paths must be absolute.');
  const emoji = Object.fromEntries(['MUSIC', 'PAUSE', 'PLAY', 'SKIP', 'STOP', 'QUEUE'].flatMap(key => {
    const value = env['VM_EMOJI_' + key]?.trim();
    return value && /^[1-9]\d{0,18}$/.test(value) ? [[key, value]] : [];
  })) as Record<string, string>;
  const owner = env.VM_OWNER_ID?.trim();
  const parsedOwner = owner && /^[1-9][0-9]{0,15}$/.test(owner) ? Number(owner) : undefined;
  const ownerId = parsedOwner && Number.isSafeInteger(parsedOwner) ? parsedOwner : undefined;
  const autoUpdate = env.VM_AUTO_UPDATE === '1';
  const enableUpdates = autoUpdate || env.VM_ENABLE_UPDATES === '1';
  if (enableUpdates && (!ownerId || !Number.isSafeInteger(ownerId))) throw new Error('Set VM_OWNER_ID before enabling updates.');
  const mediaBase = env.VM_MEDIA_URL?.trim() || undefined;
  const mediaMode = env.VM_MEDIA_MODE?.trim() || 'auto';
  if (!['auto', 'api', 'local'].includes(mediaMode)) throw new Error('VM_MEDIA_MODE must be auto, api or local.');
  if (mediaMode === 'api' && !mediaBase) throw new Error('Set VM_MEDIA_URL in API mode.');
  const stateDir = resolve(env.VM_STATE_DIR || 'state');
  const tools = youtubeToolPaths(stateDir);
  const youtube = tools.root;
  const executable = selectYoutubeBinary(tools);
  const bin = executable.path;
  const wantsLocal = mediaMode === 'local' || (mediaMode === 'auto' && !mediaBase && executable.installed);
  const wantsFallback = mediaMode === 'auto' && !!mediaBase && executable.installed;
  const readLocalYoutube = (): LocalYoutubeConfig => {
    const settingsPath = join(youtube, 'settings.json');
    let settings: { maxHeight?: unknown; fragments?: unknown; aria2c?: unknown; wpc?: unknown; fastSearch?: unknown; fastSearchCookies?: unknown; playerClients?: unknown } = {};
    try {
      if (existsSync(settingsPath)) {
        const file = lstatSync(settingsPath);
        if (!file.isFile() || file.size > 8192) throw new Error();
        const raw = readFileSync(settingsPath, 'utf8');
        if (raw.length > 8192) throw new Error();
        settings = JSON.parse(raw);
        if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error();
      }
    } catch { throw new Error('Invalid YouTube settings.json.'); }
    const maxHeight = settings.maxHeight ?? 2160;
    if (maxHeight !== 1080 && maxHeight !== 2160 && maxHeight !== 4320)
      throw new Error('YouTube maxHeight must be 1080, 2160 or 4320.');
    const fragments = settings.fragments ?? 4;
    if (typeof fragments !== 'number' || !Number.isInteger(fragments) || fragments < 1 || fragments > 6)
      throw new Error('YouTube fragments must be an integer from 1 to 6.');
    if (settings.aria2c !== undefined && typeof settings.aria2c !== 'boolean')
      throw new Error('YouTube aria2c setting must be true or false.');
    if (settings.wpc !== undefined && typeof settings.wpc !== 'boolean')
      throw new Error('YouTube wpc setting must be true or false.');
    if (settings.fastSearch !== undefined && typeof settings.fastSearch !== 'boolean')
      throw new Error('YouTube fastSearch setting must be true or false.');
    if (settings.fastSearchCookies !== undefined && typeof settings.fastSearchCookies !== 'boolean')
      throw new Error('YouTube fastSearchCookies setting must be true or false.');
    const playerClients = settings.playerClients ?? ['default', 'tv', 'tv_samsung', 'web', 'mweb'];
    const allowed = ['default', 'tv', 'tv_samsung', 'web', 'mweb', 'web_safari', 'web_music'];
    if (!Array.isArray(playerClients) || !playerClients.length || playerClients.length > 5 ||
      !playerClients.every(x => typeof x === 'string' && allowed.includes(x)))
      throw new Error('Invalid YouTube playerClients in settings.json.');
    const runtimes = { deno: tools.deno, quickjs: tools.quickjs, bun: tools.bun };
    const wpc = settings.wpc === true ? { bin: tools.wpcBin,
      browser: tools.browser, plugins: join(youtube, 'wpc', 'plugins'), display: '/usr/bin/xvfb-run' } : undefined;
    // Never silently switch a migrated proxy/cookie setup to a direct request.
    const migrateCredentials = Boolean(env.VM_YTDLP_COOKIES?.trim() || env.VM_YTDLP_PROXY?.trim());
    return { bin, ffmpeg, fastSearch: settings.fastSearch !== false, fastSearchCookies: settings.fastSearchCookies !== false, fragments, maxHeight, playerClients: [...new Set<string>(playerClients)], runtimes, wpc, aria2c: settings.aria2c === false ? undefined : '/usr/bin/aria2c',
      cookieFile: join(youtube, 'cookies', 'cookies.txt'), proxyFile: join(youtube, 'proxy', 'proxy.txt'), migrateCredentials };
  };
  const localYoutube = wantsLocal ? readLocalYoutube() : undefined;
  let fallbackYoutube: LocalYoutubeConfig | undefined;
  if (wantsFallback) {
    // Invalid optional local settings must not prevent the primary API from starting.
    try { fallbackYoutube = readLocalYoutube(); } catch { /* keep the API available */ }
  }
  return { apiId, apiHash, ownerId, welcome: welcomeLinks(env, ownerId), enableUpdates, autoUpdate, scope, ffmpeg, sample, emoji, emojiFile: env.VM_SMART_EMOJI_FILE?.trim(), mediaBase, localYoutube, fallbackYoutube, mediaKey: env.VM_MEDIA_KEY?.trim(),
    botToken: env.VM_BOT_TOKEN?.trim(), stateDir, idleLeaveMs, assistantSessionFile };
}
