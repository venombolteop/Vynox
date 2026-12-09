import { buttonRow, escape, quote, table, title } from './layout.js';
import { canonicalMusicCommand, musicAliases } from '../modules/music/access.js';
import type { EmojiPalette, Icon } from './emoji.js';

const pages = {
  play: { label: 'Play & Search', icon: 'PLAY', description: 'Find a track and start a group Voice Chat.',
    commands: [['/play <song or link>', 'Search for a song or play a supported link.'], ['/play', 'Reply to Telegram audio or a voice note.'],
      ['/vplay <link>', 'Play a short YouTube video in Voice Chat.'], ['/search <song>', 'Preview matches in DM/channel, or select a track in a group.'],
      ['/playlist <link>', 'Preview YouTube tracks or queue them from a group.']] },
  queue: { label: 'Queue & Loop', icon: 'QUEUE', description: 'See what is next or change the order.',
    commands: [['/queue', 'See the current track and next ten tracks.'], ['/now', 'Open the live Now Playing card.'],
      ['/loop off | track | queue', 'Choose what to repeat.'], ['/shuffle', 'Shuffle upcoming tracks.'],
      ['/remove <position>', 'Remove one upcoming track.'], ['/clearqueue', 'Clear upcoming tracks only.']] },
  control: { label: 'Playback Controls', icon: 'SETTINGS', description: 'Admins and the current requester control playback. Members can vote to skip.',
    commands: [['/pause · /resume', 'Pause or continue the track.'], ['/skip · /end', 'Skip one track or stop and clear the queue.'],
      ['/seek <m:ss>', 'Jump to a position, e.g. /seek 1:30.'], ['/voteskip', 'Three unique member votes skip the current track.'],
      ['/reconnect', 'Retry an interrupted track from its saved position.']] },
  sources: { label: 'Sources & Lyrics', icon: 'LYRICS', description: 'What VenomMusic searches and plays.',
    commands: [['/lyrics', 'Read available lyrics for the current track.'], ['YouTube', 'Play links or tracks found through your media API.'],
      ['Spotify · Apple Music · SoundCloud', 'Use track links to choose a matching YouTube result.'],
      ['JioSaavn · Resso', 'Use public metadata when available, then choose a matching result.'],
      ['Telegram audio', 'Reply to an accessible audio file or voice note.']] },
  settings: { label: 'Group Settings', icon: 'GROUP', description: 'Check bot health and choose who can request new tracks.',
    commands: [['/status · /ping', 'Check whether the bot and playback assistant are online.'],
      ['/settings', 'Show the group play mode.'], ['/playmode open | admins', 'Admins choose who can queue music.'],
      ['Voice Chat', 'Add the playback assistant to the group and let it speak.']] },
  owner: { label: 'Owner Tools', icon: 'UPDATE', description: 'Maintains VenomMusic Next only.',
    commands: [['/update', 'Queue an update when the player is idle.'],
      ['/updatestatus', 'Check the host updater and release status.'],
      ['Auto-update', 'Checks main and applies changes only when no playback or queue is active.']] },
} as const satisfies Record<string, { label: string; icon: Icon; description: string; commands: readonly (readonly [string, string])[] }>;
type Topic = keyof typeof pages;
export type MenuPage = Topic | 'home' | 'help' | 'status' | 'grouphelp';
export type MenuContext = {
  botUsername?: string; assistantOnline: boolean; mediaConfigured: boolean; owner: boolean; inGroup: boolean;
  queue?: { upcoming: number; playing: boolean; paused: boolean; interrupted: boolean };
};
const topics = (owner: boolean) => (Object.keys(pages) as Topic[]).filter(page => page !== 'owner' || owner);
const helpRoutes: Readonly<Record<string, Topic>> = {
  play: 'play', search: 'play', playlist: 'play', vplay: 'play', queue: 'queue', now: 'queue',
  loop: 'queue', shuffle: 'queue', remove: 'queue', clearqueue: 'queue', control: 'control', controls: 'control',
  pause: 'control', resume: 'control', skip: 'control', end: 'control', seek: 'control',
  voteskip: 'control', reconnect: 'control', sources: 'sources', lyrics: 'sources',
  spotify: 'sources', youtube: 'sources', apple: 'sources', status: 'settings', ping: 'settings', settings: 'settings', playmode: 'settings',
  owner: 'owner', update: 'owner', updatestatus: 'owner',
};
export const validPage = (value: string): value is MenuPage =>
  value === 'home' || value === 'help' || value === 'status' || value === 'grouphelp' || Object.hasOwn(pages, value);
export function helpTopic(value: string, owner: boolean): Topic | undefined {
  const key = value.trim().replace(/^\//, '').toLowerCase().split(/\s+/, 1)[0] ?? '';
  const command = canonicalMusicCommand(key) ?? key;
  const topic = Object.hasOwn(helpRoutes, command) ? helpRoutes[command] : undefined;
  return topic === 'owner' && !owner ? undefined : topic;
}
const navGlyphs: Partial<Record<Icon, string>> = { GROUP: '◉', BACK: '‹', NEXT: '›' };
const nav = (token: string, page: MenuPage, label: string, icon: Icon) =>
  ({ text: label, icon, symbol: navGlyphs[icon], data: `vmnav:${token}:${page}` });
const username = (input?: string) => input && /^[a-z][a-z0-9_]{2,31}$/i.test(input) ? input : undefined;
const code = (input: string) => input.startsWith('/') ? '<code>' + escape(input) + '</code>' : escape(input);
export function statusCard(ctx: MenuContext, ids: EmojiPalette, token?: string) {
  const stats = ctx.queue && ctx.inGroup ? [
    ['Player', ctx.queue.playing ? (ctx.queue.paused ? 'Paused' : 'Playing') : ctx.queue.interrupted ? 'Interrupted' : 'Idle', 'PLAY'],
    ['Up next', String(ctx.queue.upcoming), 'QUEUE'],
  ] as const : [];
  return title('Music status', ids, 'STATUS') + quote('Bot and playback assistant', ids, 'BOT') +
    table([['Bot', 'Online', 'OK'], ['Assistant', ctx.assistantOnline ? 'Online' : 'Offline · local login required', ctx.assistantOnline ? 'OK' : 'WARN'],
      ['Media sources', ctx.mediaConfigured ? 'Media API configured' : 'Local and Telegram audio only', 'SOURCE'], ...stats], ids) +
    (token ? buttonRow([nav(token,'home','Home','HOME'), nav(token,'help','Help','HELP')], ids) : '');
}
export function homeCard(ctx: MenuContext, ids: EmojiPalette, token: string) {
  const bot = username(ctx.botUsername);
  return title('VenomMusic Next', ids, 'MUSIC') + quote('Voice Chat music · Group tools', ids) +
    table([
      ['Start', ctx.inGroup ? 'Open Voice Chat · ' + code('/play <song>') : 'Add the bot and assistant to your group.', 'PLAY'],
      ['Assistant', ctx.assistantOnline ? 'Online' : 'Offline · playback unavailable', ctx.assistantOnline ? 'OK' : 'WARN'],
      ['Try', code(ctx.inGroup ? '/play <song>' : '/search <song>') + ' · ' + code('/grouphelp'), 'HELP'],
    ], ids) + buttonRow([nav(token,'help','Music Help','HELP'), nav(token,'grouphelp','Group Tools','GROUP')], ids) +
    buttonRow([nav(token,'status','Status','STATUS'),
      ...(!ctx.inGroup && bot ? [{ text: 'Add to Group', icon: 'GROUP' as const, symbol: '+', url: `https://t.me/${bot}?startgroup=music` }] : []),
    ], ids);
}
export function helpCard(ids: EmojiPalette, ctx?: MenuContext, token?: string, topic?: Topic, notFound = false) {
  const list = topics(ctx?.owner ?? false);
  if (!topic || !list.includes(topic)) {
    const choices = list.map(key => nav(token ?? '', key, pages[key].label, pages[key].icon));
    const navRows = [];
    for (let i = 0; i < choices.length; i += 2) navRows.push(buttonRow(choices.slice(i,i+2), ids));
    return title('Music Help', ids, 'HELP') +
      quote(notFound ? 'Topic not found. Choose a section below.' : 'Pick a topic or send /help play.', ids, notFound ? 'WARN' : 'HELP') +
      table([['Play & Search', code('/help play'), 'PLAY'], ['Queue & Loop', code('/help queue'), 'QUEUE'],
        ['Playback Controls', code('/help seek'), 'SETTINGS'], ['Sources & Lyrics', code('/help lyrics'), 'LYRICS'],
        ['Group Settings', code('/help settings'), 'GROUP'], ...(ctx?.owner ? [['Owner Tools', code('/help update'), 'UPDATE'] as const] : [])], ids,
      ['TOPIC', 'SHORTCUT']) +
      (token ? navRows.join('') + buttonRow([nav(token,'home','Home','HOME'),nav(token,'grouphelp','Group Tools','GROUP')], ids) : '');
  }
  const item = pages[topic];
  const page = list.indexOf(topic);
  return title(item.label, ids, item.icon) + quote(item.description, ids) +
    table(item.commands.map(([cmd, desc]) => {
      const names = [...cmd.matchAll(/\/([a-z]+)/g)].map(match => match[1]);
      const matching = Object.entries(musicAliases).filter(([, primary]) => names.includes(primary));
      const shortcut = matching.length ? '<br/><i>Also:</i> ' + matching.map(([word]) => code('/' + word)).join(' · ') : '';
      return [cmd, escape(desc) + shortcut, item.icon];
    }), ids, ['COMMAND', 'WHAT IT DOES']) +
    quote(`Music Help · ${page + 1} / ${list.length}`, ids, 'HELP') +
    (token ? buttonRow([
      ...(page > 0 ? [nav(token,list[page - 1]!,'Previous','BACK')] : []),
      ...(page + 1 < list.length ? [nav(token,list[page + 1]!,'Next','NEXT')] : []),
    ], ids) + buttonRow([nav(token,'help','All Topics','HELP'),nav(token,'home','Home','HOME')], ids) : '');
}
export function menuCard(page: MenuPage, ctx: MenuContext, ids: EmojiPalette, token: string) {
  return page === 'home' ? homeCard(ctx, ids, token) : page === 'status' ? statusCard(ctx, ids, token) :
    helpCard(ids, ctx, token, page === 'help' || page === 'grouphelp' ? undefined : page);
}
