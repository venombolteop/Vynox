// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { clearTimeout, setTimeout } from 'node:timers';
import type { Chat, ChatMember, InputPeerLike, Message, TelegramClient } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { chatMode } from '../ui/delivery.js';
import type { GroupState } from '../community/group-state.js';
import { isLockName, parsePunish, reportLogKey, type Punish } from './protection.js';

type Client = Pick<TelegramClient, 'getChat' | 'getChatMember'>;
type Settings = Pick<GroupState, 'setting' | 'locks' | 'blacklist'>;
type Right = 'deleteMessages' | 'banUsers' | 'postMessages';
type Check = { label: string; status: 'ready' | 'off' | 'fix' | 'unknown'; detail: string };
const limits = { readMs: 4_000 } as const;
const labels = { ready: 'Ready', off: 'Off', fix: 'Action needed', unknown: 'Not verified' } as const;
const ready = (label: string, detail: string): Check => ({ label, status: 'ready', detail });
const off = (label: string, detail: string): Check => ({ label, status: 'off', detail });
const fix = (label: string, detail: string): Check => ({ label, status: 'fix', detail });
const unknown = (label: string, detail: string): Check => ({ label, status: 'unknown', detail });
const isAdmin = (member: ChatMember | null | undefined) => member?.status === 'admin' || member?.status === 'creator';
const rights = { deleteMessages: 'Delete Messages', banUsers: 'Ban Users', postMessages: 'Post Messages' } as const;
const publicHandle = /^[a-z][a-z0-9_]{3,31}$/i;
const needsBan = ({ mode }: Punish) => mode === 'ban' || mode === 'kick' || mode === 'mute' || mode === 'tban' || mode === 'tmute';

function base(quote: string, featured: string): View {
  return { title: 'Group health check', quote, featured, icon: 'signal', iconEmoji: '🛠' };
}

// undefined = read failed/inconclusive; null = Telegram returned no matching member.
async function read<T>(request: () => Promise<T>): Promise<T | undefined> {
  let cancel: (() => void) | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(request),
      new Promise<undefined>(resolve => {
        const timer = setTimeout(() => resolve(undefined), limits.readMs);
        cancel = () => clearTimeout(timer);
      }),
    ]);
  } catch {
    return undefined;
  } finally {
    cancel?.();
  }
}

function groupRight(label: string, member: ChatMember | null | undefined, right: Right): Check | undefined {
  if (member === undefined) return unknown(label, 'Telegram did not confirm the bot’s group permissions.');
  if (!isAdmin(member)) return fix(label, `Make PampaRobot an admin here and enable ${rights[right]}.`);
  if (member?.status === 'creator') return;
  if (!member?.permissions) return unknown(label, `Telegram did not expose the ${rights[right]} permission for this group.`);
  if (member.permissions[right] !== true) return fix(label, `Enable ${rights[right]} for PampaRobot in this group.`);
}

function checkFlood(limit: string | undefined, action: string | undefined, duration: string | undefined,
  bot: ChatMember | null | undefined, legacy: boolean): Check {
  if (limit === undefined || limit === '0') return off('Antiflood', 'Not enabled. Use /setflood to configure.');
  const count = Number(limit);
  const mode = parsePunish(`${action ?? 'ban'} ${duration ?? ''}`);
  if (!Number.isInteger(count) || count < 4 || count > 100) return fix('Antiflood', 'Set a threshold from 4 to 100 with /setflood.');
  if (!mode || mode.mode !== (action ?? 'ban') || !needsBan(mode)) {
    return fix('Antiflood', 'Choose a valid action and duration with /setfloodmode.');
  }
  if (legacy && mode.mode !== 'kick') {
    return fix('Antiflood', 'Use /setfloodmode kick, or switch to a supergroup for bans and mutes.');
  }
  return groupRight('Antiflood', bot, 'banUsers') ??
    ready('Antiflood', `${count} consecutive messages · ${mode.mode}${mode.value ? ' ' + mode.value : ''}`);
}

function checkBlacklist(terms: number, setting: string | undefined, bot: ChatMember | null | undefined, legacy: boolean): Check {
  const mode = parsePunish(setting ?? 'delete');
  if (!terms || mode?.mode === 'off') return off('Blacklist', terms ? 'Disabled by /blacklistmode.' : 'No keywords configured.');
  if (!mode) return fix('Blacklist', 'Invalid action; the bot falls back to deleting matches. Review /blacklistmode.');
  if (legacy && needsBan(mode) && mode.mode !== 'kick') {
    return fix('Blacklist', 'Use /blacklistmode del or kick, or switch to a supergroup for bans and mutes.');
  }
  const missing = groupRight('Blacklist', bot, 'deleteMessages') ??
    (needsBan(mode) ? groupRight('Blacklist', bot, 'banUsers') : undefined);
  return missing ?? ready('Blacklist', `${terms} keyword(s) · ${mode.mode}`);
}

async function checkSubscription(tg: Client, channel: string, bot: ChatMember | null | undefined): Promise<Check> {
  const label = 'Force-subscribe';
  if (!publicHandle.test(channel)) return fix(label, 'Re-link a public channel with /fsub @channel.');
  const missing = groupRight(label, bot, 'deleteMessages');
  if (missing) return missing;
  const destination = await read(() => tg.getChat('@' + channel));
  if (!destination) return unknown(label, 'Could not verify the linked channel. Check its public username and try again.');
  if (destination.chatType !== 'channel' || !destination.username) {
    return fix(label, 'The link must resolve to a public broadcast channel. Re-link with /fsub @channel.');
  }
  const member = await read(() => tg.getChatMember({ chatId: destination.inputPeer, userId: 'me' }));
  if (member === undefined) return unknown(label, 'Telegram did not confirm the bot’s role in the linked channel.');
  return isAdmin(member) ? ready(label, 'Channel admin and group Delete Messages permission verified.') :
    fix(label, 'Make PampaRobot an admin in the linked channel.');
}

async function checkLogger(tg: Client, chatId: number, link: string | undefined,
  hasLegacyLink: boolean, reports: boolean): Promise<Check> {
  const label = 'Report logger';
  if (!link) return hasLegacyLink ? fix(label, 'Re-link the old logger with /setlog.') :
    off(label, reports ? 'No logger linked; reports stay in this group.' : 'No logger linked.');
  if (!/^-\d+$/.test(link) || !Number.isSafeInteger(Number(link)) || Number(link) >= 0 || Number(link) === chatId) {
    return fix(label, 'The saved logger target is invalid. Link a separate group or channel with /setlog.');
  }
  const destination = await read(() => tg.getChat(Number(link)));
  if (!destination) return unknown(label, 'Could not verify the linked logger. Check bot access and try again.');
  if (destination.id !== Number(link) ||
      (destination.chatType !== 'channel' && chatMode(destination) !== 'group')) {
    return fix(label, 'The link did not resolve to the saved group or channel. Re-link with /setlog.');
  }
  const member = await read(() => tg.getChatMember({ chatId: destination.inputPeer, userId: 'me' }));
  if (member === undefined) return unknown(label, 'Telegram did not confirm the bot’s role in the logger.');
  if (!isAdmin(member)) return fix(label, 'Make PampaRobot an admin in the linked logger.');
  if (destination.chatType === 'channel' && member?.status !== 'creator') {
    if (!member?.permissions) return unknown(label, 'Telegram did not expose the logger channel’s admin permissions.');
    if (member.permissions.postMessages !== true) return fix(label, 'Enable Post Messages for PampaRobot in the logger channel.');
  }
  return ready(label, reports ? 'Logger admin access verified. No test post sent.' :
    'Logger access verified, but reports are off. Use /reports on if needed.');
}

export async function fixGroupCommand(tg: Client, state: Settings, chat: Chat, message: Pick<Message, 'sender'>,
  args = ''): Promise<View> {
  const actor = message.sender;
  if (chatMode(chat) !== 'group' || !Number.isSafeInteger(chat.id) || chat.id >= 0 ||
      actor.type !== 'user' || actor.isBot || actor.isDeleted || !Number.isSafeInteger(actor.id) || actor.id <= 0) {
    return base('Group admins only', 'Send /fixgroup from a named admin account in your group.');
  }
  const role = await read(() => tg.getChatMember({ chatId: chat.inputPeer, userId: actor }));
  if (!isAdmin(role) || role?.permissions?.anonymous) return base('Group admins only',
    role === undefined ? 'Telegram could not verify your admin role. Try again shortly.' :
      'Send /fixgroup from a named admin account in your group.');
  if (args.trim()) return base('Read-only diagnostics', 'Use /fixgroup without arguments. It checks this group only.');

  const settings = (key: string) => state.setting(chat.id, key);
  const channel = settings('fsub.channel');
  const logger = settings(reportLogKey);
  const legacyLogger = Boolean(settings('log.channel'));
  const reports = settings('reports') === 'on';
  const floodLimit = settings('flood.limit');
  const floodMode = settings('flood.mode');
  const floodDuration = settings('flood.value');
  const blacklistMode = settings('blacklist');
  const locks = state.locks(chat.id).filter(isLockName).length;
  const blacklist = state.blacklist(chat.id).length;
  const getBot = (peer: InputPeerLike) => read(() => tg.getChatMember({ chatId: peer, userId: 'me' }));
  const botRead = getBot(chat.inputPeer);
  const [bot, loggerCheck, subCheck] = await Promise.all([
    botRead, checkLogger(tg, chat.id, logger, legacyLogger, reports),
    channel ? botRead.then(bot => checkSubscription(tg, channel, bot)) :
      off('Force-subscribe', 'No channel linked.'),
  ]);
  const botCheck = bot === undefined ? unknown('Bot role', 'Telegram did not confirm the bot’s role here.') :
    isAdmin(bot) ? ready('Bot role', 'Admin in this group.') : fix('Bot role', 'Make PampaRobot an admin to use protection tools.');
  const lockCheck = !locks ? off('Content locks', 'None configured.') :
    groupRight('Content locks', bot, 'deleteMessages') ?? ready('Content locks', `${locks} message type(s) locked.`);
  const legacy = chat.chatType === 'group';
  const reportCheck = reports ? ready('Member reports', 'Enabled in this group.') : off('Member reports', 'Disabled in this group.');
  const protection = [
    botCheck, lockCheck, checkFlood(floodLimit, floodMode, floodDuration, bot, legacy),
    checkBlacklist(blacklist, blacklistMode, bot, legacy), subCheck,
  ];
  const all = [...protection, reportCheck, loggerCheck];
  const fixes = all.filter(item => item.status === 'fix').length;
  const unchecked = all.filter(item => item.status === 'unknown').length;
  const rows = (items: Check[]) => items.map(c => [c.label, `${labels[c.status]} · ${c.detail}`] as const);
  return {
    ...base('Permissions and configuration', fixes || unchecked ?
      [fixes && `${fixes} need attention`, unchecked && `${unchecked} not verified`].filter(Boolean).join(' · ') :
      'No issues found in the checks below.'),
    detailSections: [
      { title: 'Group protection', titleStyle: 'quote', iconEmoji: '🛡', columns: ['CHECK', 'RESULT'], rows: rows(protection) },
      { title: 'Reports and logger', titleStyle: 'quote', iconEmoji: '📋', columns: ['CHECK', 'RESULT'], rows: rows([reportCheck, loggerCheck]) },
    ],
    lines: ['Read-only check. No settings changed or test messages sent to linked chats.'],
  };
}
