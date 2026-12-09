import { createHmac, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chat, InputPeerLike, TelegramClient, User } from '@mtcute/node';
import { bounded } from '../../bot/time.js';
import type { RoomEvent } from '../../playback/rooms.js';
import type { EmojiPalette, Icon } from '../../ui/emoji.js';
import { buttonRow, escape, quote, table, title } from '../../ui/layout.js';
import { renderUi } from '../../ui/telegram-rich.js';
import type { Settings } from '../settings/store.js';
import { linkedTrack, trackUrl } from '../../ui/track-link.js';

const phases = {
  started: 'Playback started', queued: 'Added to queue', paused: 'Playback paused', resumed: 'Playback resumed',
  skipped: 'Track skipped', ended: 'Playback ended', finished: 'Track finished', interrupted: 'Playback interrupted',
  failed: 'Playback failed', seeked: 'Playback position changed', reconnected: 'Playback reconnected',
} as const;
export type PlaybackEvent = RoomEvent & { at?: number };
const failureNotes = {
  'source-failed': 'Media lookup or source validation failed',
  'slots-full': 'All playback slots were busy',
  'call-not-available': 'Voice chat was unavailable or the assistant could not access it',
  'call-connection-failed': 'Voice chat connection failed; check assistant speaking rights',
  'media-prepare-failed': 'Audio preparation failed; check the media source, media API and FFmpeg',
  'start-failed': 'Could not start playback',
  'voice-interrupted': 'Voice connection or stream was interrupted',
} as const;
const loopLabels = { off: 'Off', track: 'Current track', queue: 'Entire queue' } as const;
type Context = { chatId: number; actorId: number };
type CallbackContext = Context & { messageId: number };
type LoggerClient = Pick<TelegramClient, 'getFullChat' | 'getChat' | 'getChatMember' | 'sendRichMessage' | 'sendText'>;
type LoggerOptions = {
  tg: LoggerClient; stateDir: string; ownerId?: number; destination?: number; emoji: EmojiPalette;
  sharing?: Pick<Settings, 'logShareOwner' | 'setLogShare'>;
  signal: AbortSignal; clock?: () => number; warn?: (message: string) => void;
};
type Ticket = Context & { messageId?: number; expires: number };
const destinationId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value < 0;
const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

function time(value: number) {
  const total = Math.floor(value);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}
function finiteCount(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= maximum;
}
const labelText = (value: string) =>
  escape(Array.from(value.replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim()).slice(0, 120).join(''));

type SourceGroup = { ref: string; identity?: { id: number; name: string; username?: string } };
const publicHandle = (value?: string | null) => value && /^[a-z][a-z0-9_]{2,31}$/i.test(value) ? value : undefined;

function sourceMarkup(group?: SourceGroup) {
  if (!group) return '';
  const identity = group.identity;
  if (!identity) return 'Private or unresolved group';
  const handle = publicHandle(identity.username);
  const name = labelText(identity.name);
  return handle ? (name ? name + ' · ' : '') + '<a href="https://t.me/' + handle + '">@' + handle + '</a>'
    : name || 'Private group';
}

export function playbackLogCard(event: PlaybackEvent, palette: EmojiPalette, now = Date.now(), destination?: number) {
  const track = event.track;
  const link = track && trackUrl(track);
  // The same verified private chat already has access to its own playback
  // metadata. Never include identifying details in a cross-chat log.
  const sameChat = destinationId(destination) && event.chatId === destination;
  const at = finiteCount(event.at, 8_640_000_000_000_000) ? event.at : now;
  const icon: Icon = event.phase === 'failed' || event.phase === 'interrupted' ? 'WARN' :
    event.phase === 'queued' ? 'QUEUE' : event.phase === 'ended' ? 'STOP' : 'MUSIC';
  const source = link ? 'YouTube' : track?.source === 'telegram' ? 'Telegram attachment' :
    track?.source === 'sample' ? 'Local sample' : 'Not available';
  const rows: Array<readonly [string, string, Icon]> = [['Source', escape(source), 'SOURCE']];
  if (link && track) {
    rows.push(['Track', linkedTrack(track), 'MUSIC']);
    if (track.artist) rows.push(['Artist', escape(track.artist.slice(0, 100)), 'INFO']);
  }
  if (!link && sameChat && track?.source === 'telegram' && track.telegram?.chat === destination) {
    const name = labelText(track.title);
    if (name) rows.push(['Track', name, 'MUSIC']);
  }
  if (sameChat && track && positiveId(track.requestedBy)) {
    rows.push(['Requested by', '<a href="tg://user?id=' + track.requestedBy + '">' +
      (labelText(track.label ?? '') || 'Open profile') + '</a>', 'USER']);
  }
  if (track) rows.push(['Format', track.video ? 'Video and audio' : 'Audio', track.video ? 'PLAY' : 'MUSIC']);
  if (finiteCount(track?.seconds, 86_400)) rows.push(['Duration', time(track.seconds), 'CLOCK']);
  const timeline: Array<readonly [string, string, Icon]> = [];
  if (event.phase === 'seeked' && finiteCount(event.previousPosition, 86_400))
    timeline.push(['Previous position', time(event.previousPosition), 'CLOCK']);
  if (finiteCount(event.elapsed, 86_400)) {
    timeline.push([event.phase === 'seeked' ? 'New position' : 'Position', time(event.elapsed), 'CLOCK']);
    if (['started', 'paused', 'resumed', 'seeked', 'reconnected'].includes(event.phase) && finiteCount(track?.seconds, 86_400))
      timeline.push(['Remaining', time(Math.max(0, track.seconds - event.elapsed)), 'CLOCK']);
  }
  if (event.phase === 'queued' && finiteCount(event.added, 30) && Number.isInteger(event.added) && event.added >= 1)
    timeline.push(['Added tracks', String(event.added), 'QUEUE']);
  if (finiteCount(event.queue, 1_000)) timeline.push(['Upcoming', String(Math.trunc(event.queue)), 'QUEUE']);
  if (event.phase === 'ended' && finiteCount(event.cleared, 30) && Number.isInteger(event.cleared))
    timeline.push(['Cleared from queue', String(event.cleared), 'QUEUE']);
  if (event.phase === 'skipped' && finiteCount(event.votes, 3) && event.votes === 3)
    timeline.push(['Skipped by votes', '3 / 3', 'VOTES']);
  if (event.loop && Object.hasOwn(loopLabels, event.loop)) timeline.push(['Loop', loopLabels[event.loop], 'UPDATE']);
  if ((event.phase === 'failed' || event.phase === 'interrupted') && event.cause && Object.hasOwn(failureNotes, event.cause))
    timeline.push(['Reason', escape(failureNotes[event.cause]), 'WARN']);
  if (finiteCount(event.startedMs, 600_000)) timeline.push(['Startup time', (event.startedMs / 1_000).toFixed(2) + ' s', 'CLOCK']);
  timeline.push(['Time (UTC)', new Date(at).toISOString().slice(0, 19).replace('T', ' '), 'CLOCK']);
  return title(phases[event.phase], palette, icon) + quote('Playback logger', palette) +
    table(rows, palette, ['Track details', 'Value']) +
    quote('Playback event', palette, 'CLOCK') + table(timeline, palette, ['Metric', 'Value']) +
    (link ? buttonRow([{ text: 'Open video', icon: 'PLAY', symbol: '↗', url: link }], palette) : '');
}

/** Keep exact destination and owner bound to the persisted opt-in. */
export class PlaybackLogger {
  private readonly state: string;
  private readonly refKey = randomBytes(32);
  private readonly clock: () => number;
  private readonly warn: (message: string) => void;
  private enabled = false;
  private generation = 0;
  private busy = false;
  private waiting = 0;
  private tail = Promise.resolve();
  private readonly tickets = new Map<string, Ticket>();

  constructor(private readonly options: LoggerOptions) {
    this.state = join(options.stateDir, 'playback-logger.state');
    this.clock = options.clock ?? Date.now;
    this.warn = options.warn ?? console.warn;
    this.enabled = this.readEnabled();
  }

  private expectedMarker() {
    return `v1 ${this.options.destination} ${this.options.ownerId}\n`;
  }

  private readEnabled() {
    if (!destinationId(this.options.destination) || !positiveId(this.options.ownerId)) return false;
    let fd: number | undefined;
    try {
      fd = openSync(this.state, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      const stat = fstatSync(fd);
      if (!stat.isFile() || stat.size > 64) return false;
      const bytes = Buffer.alloc(65);
      const size = readSync(fd, bytes, 0, bytes.length, 0);
      return bytes.subarray(0, size).toString('utf8') === this.expectedMarker();
    } catch { return false; }
    finally { if (fd !== undefined) closeSync(fd); }
  }

  private save(value: boolean) {
    const temporary = this.state + '.' + randomBytes(8).toString('hex');
    try {
      writeFileSync(temporary, value ? this.expectedMarker() : 'off\n', { flag: 'wx', mode: 0o600 });
      renameSync(temporary, this.state);
      this.enabled = value;
      ++this.generation;
    } finally { try { unlinkSync(temporary); } catch { /* renamed or never created */ } }
  }

  private owns(context: Context) {
    return !this.options.signal.aborted && positiveId(context.actorId) && context.actorId === this.options.ownerId &&
      (context.chatId === context.actorId || destinationId(context.chatId));
  }

  reference(chatId: number) {
    return 'VM-' + createHmac('sha256', this.refKey).update(String(chatId)).digest('hex').slice(0, 10).toUpperCase();
  }

  private async membership(chatId: InputPeerLike, userId: InputPeerLike, expected: number, creator = false) {
    try {
      const member = await bounded(this.options.tg.getChatMember({ chatId, userId }), 4000);
      return !!member && member.user.id === expected && !member.user.isBot && !member.user.isDeleted &&
        (creator ? member.status === 'creator' : ['creator', 'admin', 'member'].includes(member.status));
    } catch { return false; }
  }

  async shareGroup(chat: Chat, actor: User, arg: string) {
    const id = this.options.destination;
    const settings = this.options.sharing;
    if (!settings || !destinationId(id)) return 'A private playback logger is not configured.';
    if (this.options.signal.aborted || !destinationId(chat.id) || actor.isBot || actor.isDeleted || !positiveId(actor.id) ||
        !await this.membership(chat.inputPeer, actor.inputPeer, actor.id, true))
      return 'Only this group’s verified owner can change playback sharing.';
    const mode = arg.trim().toLowerCase();
    if (mode === 'off') {
      settings.setLogShare(chat.id, id);
      return 'Group name and ID sharing is off. Public group details may still be shown.';
    }
    if (mode !== 'on') return settings.logShareOwner(chat.id, id)
      ? 'Group name and ID sharing is on. Use /playlogshare off to revoke.'
      : 'Group name and ID sharing is off. /playlogshare on shares this group’s name and ID with the configured private logger.';
    const peer = await this.target();
    if (!peer || !await this.membership(peer, actor.inputPeer, actor.id))
      return 'To share details, you must also be a member of the configured private logger.';
    if (this.options.signal.aborted) return 'Bot is shutting down.';
    settings.setLogShare(chat.id, id, actor.id);
    return 'Group name and ID sharing is on. Requester and private track details are not shared across groups.';
  }

  private async source(chatId: number, target: InputPeerLike): Promise<SourceGroup | undefined> {
    if (!destinationId(chatId)) return;
    const ref = this.reference(chatId);
    try {
      const chat = await bounded(this.options.tg.getChat(chatId), 2500);
      if (chat.id !== chatId || chat.isMin || !['group', 'supergroup', 'gigagroup', 'community'].includes(chat.chatType)) return { ref };
      const username = publicHandle(chat.username);
      const id = this.options.destination;
      if (username || chatId === id) return { ref, identity: { id: chatId, name: chat.title, username } };
      if (destinationId(id)) {
        const shareOwner = this.options.sharing?.logShareOwner(chatId, id);
        if (positiveId(shareOwner)) {
          const [groupOwner, loggerMember] = await Promise.all([
            this.membership(chat.inputPeer, shareOwner, shareOwner, true),
            this.membership(target, shareOwner, shareOwner),
          ]);
          if (groupOwner && loggerMember && this.options.sharing?.logShareOwner(chatId, id) === shareOwner)
            return { ref, identity: { id: chatId, name: chat.title } };
        }
      }
    } catch { /* keep the correlation reference without chat identity */ }
    return { ref };
  }

  private async target(): Promise<InputPeerLike | undefined> {
    const id = this.options.destination;
    if (!destinationId(id) || this.options.signal.aborted) return;
    try {
      const chat = await bounded(this.options.tg.getFullChat(id), 4_500);
      // Verify each delivery so changing a logger to public is respected.
      // Any linked discussion is conservatively disallowed.
      if (chat.id !== id || !chat.isMember || chat.isMin ||
          !chat.full || !['group', 'supergroup', 'channel'].includes(chat.chatType) ||
          chat.username || chat.usernames?.some(name => name.active) ||
          ('linkedChatId' in chat.full && !!chat.full.linkedChatId) ||
          ('hasLink' in chat.raw && !!chat.raw.hasLink) ||
          (chat.chatType === 'channel' && !chat.isCreator && !chat.adminRights?.postMessages)) return;
      return chat.inputPeer;
    } catch { return; }
  }

  private async toggle(on: boolean): Promise<string> {
    if (this.busy) return 'Another logger change is in progress.';
    this.busy = true;
    try {
      if (on && !await this.target()) return 'Use an accessible private logger group or channel with no public username or linked discussion.';
      if (this.options.signal.aborted) return 'Bot is shutting down.';
      if (this.enabled === on) return on ? 'Playback logging is already on.' : 'Playback logging is already off.';
      this.save(on);
      return on ? 'Playback logging enabled.' : 'Playback logging disabled.';
    } catch {
      this.warn('Playback logger state could not be saved.');
      return 'Could not save the logger setting.';
    } finally { this.busy = false; }
  }

  private card(token: string, notice?: string) {
    const ids = this.options.emoji;
    return title('Playback logger', ids, 'SETTINGS') + quote('Owner controls · Playback events', ids) +
      table([
        ['Status', this.enabled ? 'On' : 'Off', this.enabled ? 'OK' : 'WARN'],
        ['Destination', destinationId(this.options.destination) ? 'Configured logger; private access required' : 'Not configured', 'GROUP'],
        ['Event details', 'Source group, track, timing, queue and outcome', 'MUSIC'],
        ['Privacy', 'Private group name/ID requires /playlogshare. Requesters and Telegram track names stay in their own chat.', 'INFO'],
      ], ids) + (notice ? quote(notice, ids) : '') +
      buttonRow([
        { text: 'Enable', icon: 'OK', style: 'success', data: 'vmlog:' + token + ':on' },
        { text: 'Disable', icon: 'STOP', style: 'danger', data: 'vmlog:' + token + ':off' },
      ], ids);
  }

  async command(context: Context, arg: string, send: (markup: string) => Promise<number>) {
    if (!this.owns(context)) return;
    const value = arg.trim().toLowerCase();
    const notice = value === '' ? undefined : value === 'enable' || value === 'disable'
      ? await this.toggle(value === 'enable') : 'Use /logger, /logger enable or /logger disable.';
    const now = this.clock();
    for (const [key, ticket] of this.tickets) if (ticket.expires < now) this.tickets.delete(key);
    if (this.tickets.size >= 64) this.tickets.delete(this.tickets.keys().next().value!);
    const token = randomBytes(8).toString('hex');
    const ticket: Ticket = { ...context, expires: now + 10 * 60_000 };
    this.tickets.set(token, ticket);
    try {
      const messageId = await send(this.card(token, notice));
      if (positiveId(messageId)) ticket.messageId = messageId;
      else this.tickets.delete(token);
    } catch {
      this.tickets.delete(token);
      this.warn('Playback logger control card could not be sent.');
    }
  }

  async callback(context: CallbackContext, data: string, edit: (markup: string) => Promise<void>): Promise<string | undefined> {
    if (!this.owns(context)) return;
    const match = /^vmlog:([a-f0-9]{16}):(on|off)$/.exec(data);
    if (!match) return;
    const ticket = this.tickets.get(match[1]!);
    if (!ticket || ticket.expires <= this.clock() || ticket.chatId !== context.chatId ||
        ticket.actorId !== context.actorId || ticket.messageId !== context.messageId) return 'Open a fresh /logger card.';
    const result = await this.toggle(match[2] === 'on');
    try { await edit(this.card(match[1]!, result)); }
    catch { /* Do not retry an unconfirmed edit. */ }
    return result;
  }

  log(event: PlaybackEvent): Promise<void> {
    if (!this.enabled || this.options.signal.aborted || this.waiting >= 12 || !Object.hasOwn(phases, event.phase))
      return Promise.resolve();
    const admitted = this.clock();
    const generation = this.generation;
    const markup = playbackLogCard(event, this.options.emoji, admitted, this.options.destination);
    const chatId = event.chatId;
    this.waiting++;
    const deliverable = () => this.enabled && this.generation === generation && !this.options.signal.aborted && this.clock() - admitted < 45_000;
    this.tail = this.tail.then(async () => {
      if (!deliverable()) return;
      const target = await this.target();
      if (!target || !deliverable()) return;
      const group = await this.source(chatId, target);
      if (!deliverable()) return;
      const context = group ? quote('Playback source', this.options.emoji, 'GROUP') + table([
        ['Source group', sourceMarkup(group), 'GROUP'],
        ...(group.identity ? [['Group ID', String(group.identity.id), 'INFO'] as const] : []),
        ['Group reference', escape(group.ref), 'INFO'],
      ], this.options.emoji) : '';
      const result = context ? markup.replace('</table>', '</table>' + context) : markup;
      const options = () => ({ silent: true, abortSignal: AbortSignal.any([this.options.signal, AbortSignal.timeout(6_000)]) });
      await bounded(renderUi(result,
        content => this.options.tg.sendRichMessage(target, { content, ...options() }),
        text => this.options.tg.sendText(target, text, options())), 13_000);
    }).catch(() => this.warn('Playback logger delivery was not confirmed.')).finally(() => { this.waiting--; });
    return this.tail;
  }
}
