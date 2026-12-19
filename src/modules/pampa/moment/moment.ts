// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { createHash, randomBytes } from 'node:crypto';
import type { Chat, Message, TelegramClient, User } from '@mtcute/node';
import { profileMention, type View } from '../ui/cards.js';
import { chatMode, explicitReply } from '../ui/delivery.js';
import { isMomentTheme, momentThemeRows, momentThemes, type MomentTheme } from './moment-themes.js';
import { MOMENT_STICKER_MAX } from './moment-sticker.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-moment');

type Client = Pick<TelegramClient, 'getReplyTo' | 'getMessages'>;

type Format = 'poster' | 'sticker' | 'remix';
type Source = { author: number; id: number; digest: string };
const limits = { poster: 220, sticker: MOMENT_STICKER_MAX, remix: 110 };
type Quote = { text: string; digest: string; author: User; id: number };
type Pending = { chat: number; author: number; requester: number; sources: Source[]; approved: Set<number>; format: Format;
  expires: number; threadId?: number; prompt?: number; palette?: true };
type Outcome =
  | { status: 'denied' | 'declined' | 'expired' | 'changed'; text: string }
  | { status: 'palette'; token: string; view: View }
  | { status: 'waiting'; view: View }
  | { status: 'approved'; quote: string; secondQuote?: string; format: Format; theme: MomentTheme; threadId?: number };

export const MOMENT_PREFIX = 'pampa:moment:';
const TTL = 5 * 60_000;
const MAX_PENDING = 128;
const privateKinds = new Set(['mention', 'text_mention', 'url', 'text_link', 'email', 'phone_number', 'bank_card']);
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const human = (user: Message['sender']): user is User =>
  user.type === 'user' && !user.isBot && !user.isDeleted && Number.isSafeInteger(user.id) && user.id > 0;

function cleanQuote(text: string, entities: Message['entities'], limit: number): string | undefined {
  if (text.length > 2048 || entities.some(entity => entity.kind === 'spoiler')) return;
  const ranges = Array.from(entities).filter(entity => privateKinds.has(entity.kind) && Number.isSafeInteger(entity.offset) &&
    Number.isSafeInteger(entity.length) && entity.offset >= 0 && entity.length > 0 && entity.offset + entity.length <= text.length)
    .map(entity => [entity.offset, entity.offset + entity.length] as const)
    .sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let masked = '', end = 0;
  for (const [start, stop] of ranges) {
    if (start >= end) masked += text.slice(end, start) + ' ';
    end = Math.max(end, stop);
  }
  const display = (masked + text.slice(end))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
    .replace(/(?:\bhttps?:\/\/|\bwww\.|\bt\.me\/|\btg:\/\/)[^\s]+/giu, ' ')
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|@[A-Za-z0-9_]{3,32}\b/g, ' ')
    .replace(/\s+/gu, ' ').trim();
  if (!display || !/[^\p{P}\p{S}\s]/u.test(display) || Array.from(graphemes.segment(display)).length > limit) return;
  return display;
}

function asQuote(chat: Chat, original: Message | null | undefined, id: number, limit: number): Quote | undefined {
  if (!original || original.id !== id || original.chat.id !== chat.id || original.isService ||
      original.isContentProtected || (original.chat.type === 'chat' && original.chat.hasContentProtection) || original.forward || original.viaBot || original.richMessage ||
      original.media || !human(original.sender)) return;
  const display = cleanQuote(original.text, original.entities, limit);
  if (!display) return;
  return { text: display, author: original.sender, id, digest: createHash('sha256')
    .update(JSON.stringify([original.text, display, original.editDate?.getTime() ?? null])).digest('base64url') };
}

const notice = (featured: string): View => ({
  title: 'Pampa Moment', quote: 'Quote poster', iconEmoji: '💬', icon: 'guide', featured,
});

const topic = (message: Message) => message.replyToMessage?.threadId || 1;
function consentButtons(token: string, asset: string): View['buttons'] {
  return [[
    { label: 'Approve ' + asset, callback: MOMENT_PREFIX + 'yes:' + token, style: 'success', iconEmoji: '✅' },
    { label: 'Decline', callback: MOMENT_PREFIX + 'no:' + token, style: 'danger', iconEmoji: '✖️' },
  ]];
}

export class MomentRequests {
  private readonly pending = new Map<string, Pending>();
  private readonly cooldowns = new Map<string, number>();
  constructor(private readonly now = Date.now) {}

  private prune() {
    const time = this.now();
    for (const [token, request] of this.pending) if (request.expires <= time) this.pending.delete(token);
    for (const [key, until] of this.cooldowns) if (until <= time) this.cooldowns.delete(key);
  }

  async request(tg: Client, chat: Chat, message: Message, args: string):
    Promise<{ view: View; token?: string }> {
    if (chatMode(chat) !== 'group' || !human(message.sender)) return { view: notice('Use /moment from your own account in a group.') };
    if (chat.hasContentProtection) return { view: notice('Quote posters are off in groups with protected content.') };
    const mode = args.trim().toLowerCase();
    const format: Format = mode === 'remix' ? 'remix' : mode === 'sticker' ? 'sticker' : 'poster';
    const reply = explicitReply(message);
    if ((mode && format === 'poster') || reply?.origin !== 'same_chat' || !reply.id || reply.isScheduled) {
      return { view: notice('Reply to a short text with /moment or /moment sticker. For /moment remix, reply to a punchline that replies to its setup.') };
    }
    const key = `${chat.id}:${message.sender.id}`;
    this.prune();
    if ((this.cooldowns.get(key) ?? 0) > this.now()) return { view: notice('Wait a minute between poster requests.') };
    const original = await tg.getReplyTo(message).catch(error => {
      log.debug('Moment reply lookup failed', error);
      return null;
    });
    const quote = asQuote(chat, original, reply.id, limits[format]);
    if (!quote) return { view: notice(`Choose a short original text message (up to ${limits[format]} characters), without media or spoilers. Protected and forwarded messages cannot be used.`) };
    const quotes: Quote[] = [quote];
    if (format === 'remix') {
      const back = original && explicitReply(original);
      if (back?.origin !== 'same_chat' || !back.id || back.isScheduled || back.id >= quote.id) {
        return { view: notice('The punchline must reply to its original setup in this topic.') };
      }
      const earlier = await tg.getReplyTo(original!).catch(error => {
        log.debug('Moment setup reply lookup failed', error);
        return null;
      });
      const setup = asQuote(chat, earlier, back.id, limits.remix);
      if (!setup || (chat.isForum &&
          (topic(message) !== topic(original!) || topic(original!) !== topic(earlier!)))) {
        return { view: notice('The setup must be original short text in the same topic, without media or spoilers.') };
      }
      quotes.unshift(setup);
    }
    this.prune();
    if ((this.cooldowns.get(key) ?? 0) > this.now()) return { view: notice('Wait a minute between poster requests.') };
    if (this.pending.size >= MAX_PENDING ||
        Array.from(this.pending.values()).some(item => item.chat === chat.id && item.sources.some(source => quotes.some(q => q.author.id === source.author)))) {
      return { view: notice('There is already a request for this author, or the queue is full. Try again in a few minutes.') };
    }
    const requester = message.sender;
    if (Array.from(this.pending.values()).some(item => item.chat === chat.id && item.requester === requester.id)) {
      return { view: notice('Finish your current poster request before starting another.') };
    }
    const threadId = chat.isForum ? message.replyToMessage?.threadId ?? undefined : undefined;
    if (this.cooldowns.size >= 1024) {
      const oldest = this.cooldowns.keys().next().value;
      if (oldest !== undefined) this.cooldowns.delete(oldest);
    }
    this.cooldowns.set(key, this.now() + 60_000);
    const token = randomBytes(12).toString('base64url');
    this.pending.set(token, { chat: chat.id, author: quote.author.id, requester: requester.id,
      sources: quotes.map(q => ({ id: q.id, author: q.author.id, digest: q.digest })), approved: new Set(), format,
      expires: this.now() + TTL, threadId: threadId && threadId > 1 ? threadId : undefined });
    const asset = format === 'remix' ? 'comic' : format;
    return { token, view: {
      ...notice(format === 'remix' ? (quotes[0]!.author.id === quote.author.id ?
        'The author must approve both quotes together, then choose a color.' :
        'Both quoted authors must approve. The punchline author chooses the color.') :
        `Only the original author can approve this ${asset} and choose its color.`),
      rows: [...(format === 'remix' ? [['Setup author', profileMention(quotes[0]!.author)], ['Punchline author', profileMention(quote.author)]] as const :
        [['Author', profileMention(quote.author)]] as const), ['Requested by', profileMention(requester)]],
      noteLines: ['The result can be shared. Author and group labels are omitted. Handles and contact links in the quote are removed.',
        'This request expires in five minutes.'],
      buttons: consentButtons(token, asset),
    } };
  }

  bind(token: string, prompt: number) {
    const request = this.pending.get(token);
    if (request && !request.prompt && Number.isSafeInteger(prompt) && prompt > 0) request.prompt = prompt;
  }

  cancel(token: string) { this.pending.delete(token); }

  async resolve(tg: Client, chat: Chat, actor: User, prompt: number, data: string): Promise<Outcome> {
    this.prune();
    const [action, token] = data.startsWith(MOMENT_PREFIX) ? data.slice(MOMENT_PREFIX.length).split(':') : [];
    const request = token ? this.pending.get(token) : undefined;
    if (!request || !token || data !== MOMENT_PREFIX + action + ':' + token ||
        (action !== 'yes' && action !== 'no' && !isMomentTheme(action))) {
      return { status: 'expired', text: 'This poster request expired.' };
    }
    if (request.chat !== chat.id || request.prompt !== prompt || !human(actor) || !request.sources.some(source => source.author === actor.id)) {
      return { status: 'denied', text: 'Only the quoted author can decide on the original request.' };
    }
    if (action === 'no') {
      this.pending.delete(token);
      return { status: 'declined', text: 'Poster declined. Nothing was shared.' };
    }
    if (chat.hasContentProtection) {
      this.pending.delete(token);
      return { status: 'changed', text: 'Content protection is on. No poster was created.' };
    }
    if (action === 'yes') {
      if (request.palette) return { status: 'denied', text: 'Choose a color on the poster card.' };
      if (request.approved.has(actor.id)) return { status: 'denied', text: 'Your approval was already recorded.' };
      request.approved.add(actor.id);
      const total = new Set(request.sources.map(source => source.author)).size;
      if (request.approved.size < total) {
        return { status: 'waiting', view: {
          ...notice('One author approved. Waiting for the other author before choosing a color.'),
          quote: 'Remix approval',
          rows: [['Approvals', `${request.approved.size} / ${total}`]],
          buttons: consentButtons(token, 'comic'),
        } };
      }
      request.palette = true;
      const buttons = momentThemeRows.map(row => row.map(key => {
        const theme = momentThemes[key];
        return { label: theme.label, iconEmoji: theme.icon, style: theme.style, callback: MOMENT_PREFIX + key + ':' + token };
      }));
      return { status: 'palette', token, view: {
        ...notice(request.format === 'remix' ? 'Both quotes were approved. The punchline author can choose a color to post the comic.' : 'Choose a color to post your Moment.'),
        quote: 'Poster colors',
        buttons: [...buttons, [{ label: 'Cancel poster', iconEmoji: '✖️', style: 'danger', callback: MOMENT_PREFIX + 'no:' + token }]],
      } };
    }
    if (!request.palette) return { status: 'denied', text: 'All authors must approve before choosing a color.' };
    if (request.author !== actor.id) return { status: 'denied', text: 'Only the punchline author can choose a color.' };
    // Consume before the live reread to prevent duplicate publishing.
    this.pending.delete(token);
    const ids = request.sources.map(source => source.id);
    const messages = await tg.getMessages(chat.inputPeer, ids.length === 1 ? ids[0]! : ids).catch(error => {
      log.warn('Moment source messages could not be reloaded', error);
      return [];
    });
    const quotes = request.sources.map(source => {
      const message = messages.find(item => item?.id === source.id);
      const quote = asQuote(chat, message, source.id, limits[request.format]);
      return quote && quote.author.id === source.author && quote.digest === source.digest &&
        (request.format !== 'remix' || !chat.isForum || topic(message!) === (request.threadId ?? 1)) ? quote : undefined;
    });
    if (request.format === 'remix') {
      const punchline = messages.find(item => item?.id === ids[1]);
      const reply = punchline && explicitReply(punchline);
      if (!reply || reply.origin !== 'same_chat' || reply.isScheduled || reply.id !== ids[0]) quotes[1] = undefined;
    }
    if (!quotes[0] || quotes.some(quote => !quote) || this.now() >= request.expires) {
      return { status: 'changed', text: 'The quote changed, disappeared, or expired. Send /moment again if needed.' };
    }
    return { status: 'approved', quote: quotes[0].text, ...(quotes[1] ? { secondQuote: quotes[1].text } : {}),
      format: request.format, theme: action, threadId: request.threadId };
  }
}

export function momentResult(text: string): View { return notice(text); }
