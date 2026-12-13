import { logFailure } from '../log.js';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { BaseTelegramClient, MemoryStorage, TelegramClient, type Chat, type User } from '@mtcute/node';
import { config } from '../config/env.js';
import { type AutoMediaStage } from '../modules/update/media-setup.js';
import { isMusicGroup } from '../config/scope.js';
import { AssistantRecovery } from './assistant-recovery.js';
import { importAssistantSessionFile } from './assistant-session-file.js';
import { botCommandHandles } from './command-input.js';
import { observePlaybackIngress } from './command-ingress.js';
import { Media } from '../media/provider.js';
import { downloadTelegram } from '../media/platforms/telegram.js';
import { type VoicePort } from '../playback/rooms.js';
import { TelegramVoice } from '../voice/telegram.js';
import { deployedRevision, Updater } from '../modules/update/controller.js';
import { makePalette, readEmojiCatalog } from '../ui/emoji.js';
import { CommandArt } from '../ui/command-art.js';
import { TrackCovers } from '../ui/track-cover.js';

export const group = (chat: Chat | User): chat is Chat => isMusicGroup(chat);
export const human = (user: Chat | User): user is User => user.type === 'user' && !user.isBot && !user.isDeleted;

export async function createBotClients(deps: {
  hints: Map<number, string>;
}) {
  const { hints } = deps;
  process.umask(0o077);
  const cfg = (() => {
    try { return config(); }
    catch (error) { logFailure('startup', 'Bot configuration failed', error); throw new Error('Bot configuration could not be loaded.'); }
  })();
  const emojiCatalog = await readEmojiCatalog(cfg.emojiFile);
  const { palette: emoji, entries: emojiCount, emojiFor } = makePalette(emojiCatalog, cfg.emoji);
  const updater = new Updater(cfg.ownerId, cfg.enableUpdates);
  const revision = await deployedRevision();
  if (!cfg.botToken || !/^\d+:[A-Za-z0-9_-]{25,}$/.test(cfg.botToken)) throw new Error('Set a dedicated VM_BOT_TOKEN.');
  await mkdir(cfg.stateDir, { recursive: true, mode: 0o700 }).catch(error => {
    logFailure('startup', 'State directory initialization failed', error);
    throw new Error('Could not initialize bot state.');
  });
  const client = (name: string) => new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash,
    storage: join(cfg.stateDir, name + '.session') });
  const shutdown = new AbortController();
  const botHandles: string[] = [];
  const botBase = new BaseTelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash,
    storage: join(cfg.stateDir, 'bot.session') });
  // Attach before TelegramClient installs its high-level parser on the same emitter.
  observePlaybackIngress(botBase, botHandles, shutdown.signal);
  const tg = new TelegramClient({ client: botBase });
  const covers = new TrackCovers(tg, fetch, Date.now, shutdown.signal);
  const commandArt = new CommandArt(tg, shutdown.signal);
  const createMedia = (options: typeof cfg): Media => new Media(options, fetch, (track, signal) => {
    const reader = track.telegram?.publicUsername ? assistant.mediaClient : tg;
    if (!reader) throw new Error('The playback assistant is offline.');
    return downloadTelegram(reader, track, signal);
  }, shutdown.signal);
  const unavailable: VoicePort = {
    async start() { throw new Error('Playback assistant is offline. Authorize it locally, then restart Next.'); },
    async stop() {}, async pause() { return false; }, async resume() { return false; },
  };
  const recovery: { onOnline?: () => void } = {};
  const sessionFile = cfg.assistantSessionFile;
  const assistant = new AssistantRecovery<User, TelegramClient, TelegramVoice>({
    create: () => sessionFile
      ? new TelegramClient({ apiId: cfg.apiId, apiHash: cfg.apiHash, storage: new MemoryStorage(), logLevel: 0 })
      : client('assistant'),
    prepare: sessionFile ? (assistantClient, signal) =>
      importAssistantSessionFile(assistantClient, sessionFile, signal) : undefined,
    watchConnection: (connected, listener) => {
      const events = connected._client.onConnectionState;
      events.add(listener);
      return () => events.remove(listener);
    },
    voice: connected => new TelegramVoice(connected,
      { audio: (...args) => mediaState.current.audio(...args) }, undefined, id => hints.get(id)),
    fallback: unavailable,
    onOnline: () => { recovery.onOnline?.(); },
    onFailure: error => logFailure('startup', 'Playback assistant login or cleanup failed. Automatic retry is enabled.', error),
  });
  const mediaState = {
    current: createMedia(cfg), localYoutube: cfg.localYoutube, fallbackYoutube: cfg.fallbackYoutube,
    stage: undefined as AutoMediaStage | undefined,
  };
  const boot = performance.now();
  const startedAt = new Date();
  const me = await tg.start({ botToken: cfg.botToken }).catch(async error => {
    logFailure('startup', 'Bot authorization failed', error);
    await Promise.allSettled([assistant.close(), tg.destroy()]);
    throw new Error('Bot login failed. Verify the dedicated bot token.');
  });
  if (!me.isBot || cfg.botToken.split(':')[0] !== String(me.id)) {
    await Promise.allSettled([assistant.close(), tg.destroy()]);
    throw new Error('Stored bot session is not for the configured token. Use a fresh state directory.');
  }
  await assistant.start();
  botHandles.push(...botCommandHandles(me));
  return { cfg, emojiCatalog, emoji, emojiCount, emojiFor, updater, revision, tg, shutdown, covers, commandArt, createMedia, mediaState, recovery, assistant, boot, startedAt, me, botHandles };
}

export type BotClients = Awaited<ReturnType<typeof createBotClients>>;
