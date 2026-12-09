import type { EmojiPalette } from './emoji.js';
import { escape, quote, table, title } from './layout.js';
import { smallCapsText } from './small-caps.js';

export type StartupIdentity = {
  id: number;
  displayName: string;
  username: string | null;
  isBot: boolean;
};
export type StartupDetails = Readonly<{
  ownerId?: number;
  emojiCount: number;
  startedAt: Date;
  revision?: string;
}>;
export type StartupRuntime = Readonly<{
  platform: string; node: string; mtcute: string; ntgcalls: string;
}>;

const safeId = (id?: number) => id !== undefined && Number.isSafeInteger(id) && id > 0 ? String(id) : undefined;
const usernameLink = (value: string | null) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value)
  ? '<a href="https://t.me/' + value + '">@' + value + '</a>'
  : 'No public username';
const displayName = (value: string) =>
  escape(Array.from(value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()).slice(0, 120).join('') || 'Not available');
const state = (value: string) => smallCapsText(value);
const utc = (at: Date) => at.toISOString().slice(0, 19).replace('T', ' ') + ' UTC';

export function startupStatus(assistantOnline: boolean, ids: EmojiPalette) {
  return title('Startup report', ids, 'STATUS') +
    quote(assistantOnline ? 'Bot and assistant are online' : 'Bot online · Music unavailable', ids,
      assistantOnline ? 'OK' : 'WARN');
}

export function startupCard(bot: StartupIdentity, assistant: StartupIdentity | null, details: StartupDetails,
  runtime: StartupRuntime, ids: EmojiPalette = {}) {
  const account = assistant && !assistant.isBot ? assistant : null;
  const owner = safeId(details.ownerId);
  const revision = details.revision && /^[0-9a-f]{40}$/.test(details.revision) ? details.revision.slice(0, 8) : null;
  return startupStatus(!!account, ids) + '<p>' + escape(utc(details.startedAt)) + '</p>' +
    quote('Bot account', ids, 'BOT') + table([
      ['Display name', displayName(bot.displayName), 'USER'],
      ['Username', usernameLink(bot.username), 'USER'],
      ['Bot ID', safeId(bot.id) ?? 'Not available', 'INFO'],
      ['Owner', owner ? '<a href="tg://user?id=' + owner + '">' + owner + '</a>' : 'Not configured', 'USER'],
      ['MTProto', state('Connected'), 'OK'],
      ['Premium UI', details.emojiCount > 0
        ? details.emojiCount.toLocaleString('en-US') + ' ' + state('emojis loaded')
        : state('Standard emoji'), details.emojiCount > 0 ? 'OK' : 'INFO'],
    ], ids) +
    quote('Playback assistant', ids, 'USER') + (account ? table([
      ['Display name', displayName(account.displayName), 'USER'],
      ['Username', usernameLink(account.username), 'USER'],
      ['User ID', safeId(account.id) ?? 'Not available', 'INFO'],
      ['Session', state('Authorized · Online'), 'OK'],
      ['Voice chat', state('Idle at startup'), 'LYRICS'],
    ], ids) : table([
      ['Session', state('Offline'), 'WARN'],
      ['Voice chat', state('Unavailable'), 'LYRICS'],
    ], ids)) +
    quote('Runtime', ids, 'SETTINGS') + table([
      ['System', escape(runtime.platform) + ' · Node.js ' + escape(runtime.node), 'SETTINGS'],
      ['Telegram', 'mtcute ' + escape(runtime.mtcute), 'INFO'],
      ['Voice engine', 'NTgCalls ' + escape(runtime.ntgcalls), 'LYRICS'],
      ['Build', revision ? '<code>' + revision + '</code>' : 'Untracked deployment', 'UPDATE'],
    ], ids);
}
