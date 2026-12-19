// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { Chat, Message, TelegramClient } from '@mtcute/node';
import type { View } from '../ui/cards.js';
import { profileMention } from '../ui/cards.js';
import { GroupState, readNoteKey, shortText } from './group-state.js';
import { mayManageRules } from './rules.js';
import { explicitReply } from '../ui/delivery.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-community');

export const noteCommands = ['save', 'get', 'notes', 'saved', 'clear'] as const;
type NoteCommand = typeof noteCommands[number];
export const greetingCommands = ['goodbye', 'setgoodbye', 'resetgoodbye'] as const;
type GreetingCommand = typeof greetingCommands[number];
type CommunityClient = Pick<TelegramClient, 'getChatMember' | 'getReplyTo'>;
const box = (title: string, quote: string, featured: string, lines?: readonly string[], rows?: View['rows']): View =>
  ({ title, quote, featured, lines, rows, icon: 'guide', iconEmoji: '📔' });

async function isAdmin(tg: CommunityClient, chat: Chat, message: Message) {
  const actor = message.sender;
  if (actor.type !== 'user' || actor.isBot) return false;
  const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor }).catch(error => {
    log.debug('Community admin membership lookup failed', error);
    return null;
  });
  return mayManageRules(member?.status);
}

export function getNote(state: GroupState, chat: number, key: string): View {
  const value = state.getNote(chat, key);
  return value
    ? box('Saved note', 'Group note', '#' + key, value.split('\n').filter(line => line.trim()))
    : box('Note not found', 'Group note', '#' + key, ['Use /notes to browse available notes.']);
}
export async function noteCommand(tg: CommunityClient, state: GroupState, chat: Chat, message: Message,
  command: NoteCommand, args: string): Promise<View> {
  const result = (summary: string, lines?: string[]) => box('Group notes', 'Saved text for this group.', summary, lines);
  if (command === 'notes' || command === 'saved') {
    const page = !args ? 1 : Number(args);
    if (!Number.isInteger(page) || page < 1 || page > 10) return result('Use /notes with a page from 1 to 10.');
    const notes = state.listNotes(chat.id, page);
    if (!notes.length) return result(page === 1 ? 'No saved notes.' : 'No notes on this page.');
    return { ...box('Group notes', 'Saved text for this group.', `Page ${page}`,
      notes.length > 10 ? [`Next page: /notes ${page + 1}`] : undefined,
      notes.slice(0, 10).map(key => ['#' + key, '/get ' + key])), columns: ['NOTE', 'OPEN WITH'] };
  }
  const parts = /^(\S+)(?:\s+([\s\S]*))?$/.exec(args);
  const key = readNoteKey(parts?.[1] ?? '');
  if (!key) return result('Use a note name with 1–32 letters, digits, underscores or hyphens.');
  if (command === 'get') return getNote(state, chat.id, key);
  if (!await isAdmin(tg, chat, message)) return result('Only a verified group admin can change notes.');
  if (command === 'clear') {
    if (parts?.[2]?.trim()) return result('Use /clear name.');
    return result(state.clearNote(chat.id, key) ? `Removed #${key}.` : 'That note does not exist.');
  }
  let text = parts?.[2] ?? '';
  const reply = explicitReply(message);
  if (!text && reply?.origin === 'same_chat' && reply.id && !reply.isScheduled) {
    const original = await tg.getReplyTo(message).catch(error => {
      log.debug('Saved note reply lookup failed', error);
      return null;
    });
    if (original?.chat.id === chat.id && original.id === reply.id && !original.isService &&
        !original.isContentProtected && !chat.hasContentProtection) text = original.text;
  }
  const value = shortText(text, 1500);
  if (!value) return result('Use /save name text, or reply to an unprotected text message. Limit: 1,500 characters.');
  return result(state.saveNote(chat.id, key, value) ? `Saved #${key}.` : 'This group already has 100 notes.',
    [`Open it with /get ${key} or #${key}.`]);
}

export type Greeting = 'goodbye';
const defaults = { goodbye: '{first} left {chat}.' };
export function greetingText(kind: Greeting, template: string | undefined, first: string, chat: string) {
  return (template ?? defaults[kind]).replace(/\{(first|chat)\}/g, (_, key) => key === 'first' ? first : chat);
}
export async function greetingCommand(tg: CommunityClient, state: GroupState, chat: Chat, message: Message,
  command: GreetingCommand, args: string): Promise<View> {
  const kind: Greeting = 'goodbye';
  const title = 'Goodbye settings';
  const reply = (summary: string, lines?: string[], rows?: View['rows']) =>
    box(title, 'Departure messages.', summary, lines, rows);
  if (command === kind && (!args || args === 'noformat')) {
    const current = state.greeting(chat.id, kind);
    return reply(current.enabled ? 'Enabled' : 'Disabled',
      (current.text ?? defaults[kind]).split('\n').filter(line => line.trim()),
      [['Status', current.enabled ? 'On' : 'Off'], ['Template', current.text ? 'Custom' : 'Default']]);
  }
  if (command === kind && args.toLowerCase() === 'preview') {
    const current = state.greeting(chat.id, kind);
    const sender = message.sender;
    const name = sender.type === 'user' ? sender.firstName : sender.displayName;
    const text = greetingText(kind, current.text, name, chat.title);
    return { ...reply(current.enabled ? 'Preview · enabled' : 'Preview · disabled', text.split('\n')) };
  }
  if (!await isAdmin(tg, chat, message)) return reply('Only a verified group admin can change greetings.');
  if (command === kind) {
    if (!/^(on|off)$/i.test(args)) return reply(`Use /${kind} on or /${kind} off.`);
    state.setGreeting(chat.id, kind, args.toLowerCase() === 'on');
    return reply(args.toLowerCase() === 'on' ? 'Enabled' : 'Disabled');
  }
  if (command.startsWith('reset')) {
    state.setGreetingText(chat.id, kind, null);
    return reply('Default text restored.');
  }
  const text = shortText(args, 800);
  if (!text) return reply(`Use /set${kind} <text>, up to 800 characters. Supported: {first}, {chat}.`);
  state.setGreetingText(chat.id, kind, text);
  return reply('Saved custom text.', ['Changing the text does not change the on/off setting.']);
}


export async function groupAdmins(tg: Pick<TelegramClient, 'getChatMembers'>, chat: Chat): Promise<View> {
  // For basic groups mtcute returns regular participants too and slices before filtering.
  const members = await tg.getChatMembers(chat.inputPeer, { type: 'admins', limit: chat.chatType === 'group' ? 0 : 100 })
    .catch(error => {
      log.debug('Community reply lookup failed', error);
      return null;
    });
  const visible = members?.filter(member =>
    (member.status === 'admin' || member.status === 'creator') && !member.permissions?.anonymous);
  return {
    title: 'Group admins', quote: 'Visible administrators only.', icon: 'signal', iconEmoji: '🛡',
    featured: !members ? 'Could not load the admin list from Telegram.' :
      !visible?.length ? 'No visible admins returned by Telegram.' : undefined,
    columns: ['ROLE', 'MEMBER'],
    rows: visible?.slice(0, 15).map(member =>
      [member.status === 'creator' ? 'Owner' : 'Administrator', profileMention(member.user)]),
  };
}
