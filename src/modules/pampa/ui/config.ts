// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { open } from 'node:fs/promises';

export type Emblems = Readonly<{ core?: string; guide?: string; signal?: string }>;
type Env = Record<string, string | undefined>;

function required(env: Env, key: string, pattern: RegExp): string {
  const value = env[key]?.trim();
  if (!value || !pattern.test(value)) throw new Error(`Missing or invalid ${key}`);
  return value;
}

export function loadConfig(env: Env) {
  const apiId = Number(required(env, 'PAMPA_API_ID', /^[1-9]\d{0,9}$/));
  if (apiId > 2147483647) throw new Error('Invalid PAMPA_API_ID');
  const apiHash = required(env, 'PAMPA_API_HASH', /^[\da-f]{32}$/i);
  const botToken = required(env, 'PAMPA_BOT_TOKEN', /^[1-9]\d*:[a-zA-Z\d_-]+$/);
  const allowAllInput = env.PAMPA_ALLOW_ALL_CHATS?.trim();
  if (allowAllInput && !['true', 'false'].includes(allowAllInput)) {
    throw new Error('PAMPA_ALLOW_ALL_CHATS must be true or false');
  }
  const allowAll = allowAllInput === 'true';
  const allowed = new Set<number>();
  for (const raw of env.PAMPA_ALLOWED_CHAT_IDS?.split(',') ?? []) {
    const value = raw.trim();
    if (!value) continue;
    const id = Number(value);
    if (!/^-?[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) {
      throw new Error('Invalid ID in PAMPA_ALLOWED_CHAT_IDS');
    }
    allowed.add(id);
  }
  if (!allowAll && allowed.size === 0) {
    throw new Error('Set PAMPA_ALLOWED_CHAT_IDS to your test chat IDs');
  }
  const startupNotify: number[] = [];
  for (const raw of env.PAMPA_STARTUP_NOTIFY?.split(',') ?? []) {
    const value = raw.trim();
    if (!value) continue;
    if (!/^-?[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
      throw new Error('Invalid ID in PAMPA_STARTUP_NOTIFY');
    }
    startupNotify.push(Number(value));
  }
  const emoji = (key: string) => {
    const value = env[key]?.trim();
    if (!value) return undefined;
    if (!/^[1-9]\d{0,18}$/.test(value) || BigInt(value) > 9223372036854775807n) {
      throw new Error(`Invalid custom emoji document ID in ${key}`);
    }
    return value;
  };
  const emblems: Emblems = {
    core: emoji('PAMPA_EMOJI_CORE'),
    guide: emoji('PAMPA_EMOJI_GUIDE'),
    signal: emoji('PAMPA_EMOJI_SIGNAL'),
  };
  const link = (keys: string[]) => {
    for (const key of keys) {
      const value = env[key]?.trim();
      if (!value) continue;
      if (!/^https?:\/\/\S{3,200}$/i.test(value)) throw new Error(`${key} must be an http(s) URL`);
      return value;
    }
    return undefined;
  };
  const startImage = (() : { startImgUrl?: string; startImgWarning?: string } => {
    for (const key of ['PAMPA_START_IMG_URL', 'PAMPA_START_MEDIA']) {
      const value = env[key]?.trim();
      if (!value) continue;
      const startImgWarning = `Ignoring ${key}: expected an HTTPS URL without credentials; using the shared image API.`;
      if (!/^https:\/\/[^\s\\]{3,200}$/i.test(value)) return { startImgWarning };
      let url: URL;
      try { url = new URL(value); } catch { return { startImgWarning }; }
      if (!url.hostname || url.username || url.password) return { startImgWarning };
      return { startImgUrl: url.href };
    }
    return {};
  })();
  const ageInput = env.PAMPA_AGE_VERIFY?.trim().toLowerCase();
  const ageVerify = !ageInput ? undefined
    : ['on', 'true', '1'].includes(ageInput) ? true
      : ['off', 'false', '0'].includes(ageInput) ? false
        : (() => { throw new Error('PAMPA_AGE_VERIFY must be on or off'); })();
  return {
    apiId, apiHash, botToken, emblems,
    stateDir: env.PAMPA_STATE_DIR?.trim() || '.pampa',
    permits: (chatId: number) => allowAll || allowed.has(chatId),
    startupNotify,
    ageVerify,
    supportUrl: link(['PAMPA_SUPPORT_URL']),
    channelUrl: link(['PAMPA_CHANNEL_URL']),
    repoUrl: env.PAMPA_REPO_URL?.trim() || 'https://github.com/venombolteop/PampaRobot',
    ownerUrl: link(['PAMPA_OWNER_URL']),
    ...startImage,
  };
}

const emojiSlots = ['core', 'guide', 'signal'] as const;

export function parseEmojiJson(source: string): Emblems {
  let data: unknown;
  try {
    data = JSON.parse(source) as unknown;
  } catch {
    throw new Error('Emoji file is not valid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Emoji JSON must be an object');
  }
  const object = data as Record<string, unknown>;
  const result: Partial<Record<(typeof emojiSlots)[number], string>> = {};
  for (const key of emojiSlots) {
    if (!Object.hasOwn(object, key)) continue;
    const value = object[key];
    if (typeof value !== 'string' || !/^[1-9]\d{0,18}$/.test(value) ||
        BigInt(value) > 9223372036854775807n) {
      throw new Error(`Emoji slot "${key}" must be a valid document ID in quotes`);
    }
    result[key] = value;
  }
  if (!Object.keys(result).length) {
    throw new Error('Emoji JSON needs at least one of core, guide or signal');
  }
  return result;
}

export async function loadEmojiFile(path?: string): Promise<Emblems> {
  const explicit = path?.trim();
  const filename = explicit || 'emoji.json';
  const file = await open(filename, 'r').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' && !explicit) return undefined;
    throw new Error('Could not open the emoji JSON file');
  });
  if (!file) return {};
  try {
    const meta = await file.stat();
    if (!meta.isFile() || meta.size > 16 * 1024) {
      throw new Error('Emoji JSON must be a regular file of at most 16 KiB');
    }
    return parseEmojiJson(await file.readFile('utf8'));
  } finally {
    await file.close();
  }
}

export function resolveEmblems(overrides: Emblems, file: Emblems): Emblems {
  return {
    core: overrides.core ?? file.core,
    guide: overrides.guide ?? file.guide,
    signal: overrides.signal ?? file.signal,
  };
}
