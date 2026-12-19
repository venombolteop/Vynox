import { isAbsolute, resolve } from 'node:path';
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
  const parsedOwner = owner && /^[1-9][0-9]{0,15}$/.test(owner) ? Number(owner) : undefined;
  const ownerId = parsedOwner && Number.isSafeInteger(parsedOwner) ? parsedOwner : undefined;
  const autoUpdate = env.VM_AUTO_UPDATE === '1';
  const enableUpdates = autoUpdate || env.VM_ENABLE_UPDATES === '1';
  if (enableUpdates && (!ownerId || !Number.isSafeInteger(ownerId))) throw new Error('Set VM_OWNER_ID before enabling updates.');
  const mediaBase = env.VM_MEDIA_URL?.trim() || undefined;
  return { apiId, apiHash, ownerId, enableUpdates, autoUpdate, scope, ffmpeg, sample, emoji, emojiFile: env.VM_SMART_EMOJI_FILE?.trim(), mediaBase, mediaKey: env.VM_MEDIA_KEY?.trim(),
    botToken: env.VM_BOT_TOKEN?.trim(), stateDir: resolve(env.VM_STATE_DIR || 'state') };
}
