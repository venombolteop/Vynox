import type { AutoMediaStage } from '../modules/update/media-setup.js';
import type { MediaToolsStatus } from '../config/media-status.js';
import { buttonRow, escape, quote, table, title } from './layout.js';
import { canonicalMusicCommand, musicAliases } from '../modules/music/access.js';
import { detailCommand, guides, isHelpCommand, requestedDetail, type DetailPage, type HelpTopic } from './music-help.js';
import { premiumIcon, type EmojiPalette, type Icon } from './emoji.js';
import type { WelcomeLinks } from '../config/welcome-links.js';
import { displayName, type StartupIdentity } from './startup-card.js';

const pages = {
  play: { label: 'Play & Search', icon: 'PLAY', description: 'Find a track and start a group Voice Chat.',
    commands: [['/play <song or link>', 'Search for a song or play a supported link.'], ['/play', 'Reply to Telegram audio or a voice note.'],
      ['/vplay <link>', 'Play a short YouTube video in Voice Chat.'], ['/search <song>', 'Preview matches in DM/channel, or select a track in a group.'],
      ['/playlist <link>', 'Preview YouTube tracks or queue them from a group.'],
      ['/blindbeat [theme]', 'Guess a seven-second mystery track in an idle Voice Chat.']] },
  queue: { label: 'Queue & Loop', icon: 'QUEUE', description: 'See what is next or change the order.',
    commands: [['/queue', 'See the current track and next ten tracks.'], ['/now', 'Open the live Now Playing card.'],
      ['/loop off | track | queue', 'Choose what to repeat.'], ['/shuffle', 'Shuffle upcoming tracks.'],
      ['/remove <position>', 'Remove one upcoming track.'], ['/clearqueue', 'Clear upcoming tracks only.'],
      ['/mixtape [name]', 'Share a mix of recent public tracks.']] },
  control: { label: 'Playback Controls', icon: 'SETTINGS', description: 'Admins and the current requester control playback. Members can vote to skip.',
    commands: [['/pause · /resume', 'Pause or continue the track.'], ['/skip · /end', 'Skip one track or stop and clear the queue.'],
      ['/seek <m:ss>', 'Jump to a position, e.g. /seek 1:30.'], ['/voteskip', 'Three unique member votes skip the current track.'],
      ['/reconnect', 'Retry an interrupted track from its saved position.']] },
  sources: { label: 'Sources & Lyrics', icon: 'LYRICS', description: 'What the bot searches and plays.',
    commands: [['/lyrics', 'Read available lyrics for the current track.'], ['YouTube', 'Play links or tracks found through your media API.'],
      ['Spotify · Apple Music · SoundCloud', 'Use track links to choose a matching YouTube result.'],
      ['JioSaavn · Resso', 'Use public metadata when available, then choose a matching result.'],
      ['Telegram audio', 'Reply to an accessible audio file or voice note.']] },
  lab: { label: 'Music Lab', icon: 'MUSIC', description: 'Creative tools for your own authorized uploaded audio.',
    commands: [['/remix own','Choose a remix effect.'], ['/visualizer own [dedication]','Render a vertical waveform clip.'],
      ['/beatdrop · /beatboard','Play a mystery clip quiz and see scores.'], ['/capsule own <date> <message>','Schedule audio delivery.'],
      ['/mashup own','Combine two uploads with optional CPU Demucs.'], ['/room own','Start the configured Mini App room.']] },
  settings: { label: 'Group Settings', icon: 'GROUP', description: 'Check bot health and choose who can request new tracks.',
    commands: [['/ping', 'Check whether the bot and playback assistant are online.'],
      ['/settings', 'Show the group play mode.'], ['/playmode open | admins', 'Admins choose who can queue music.'],
      ['Voice Chat', 'Add the playback assistant to the group and let it speak.']] },
  owner: { label: 'Owner Tools', icon: 'UPDATE', description: 'Maintains this bot only.',
    commands: [['/update', 'Queue an update when the player is idle.'],
      ['/updatestatus', 'Check the host updater and release status.'],
      ['/status', 'View detailed music and host diagnostics in the owner DM.'],
      ['/logger enable | disable', 'Control playback logging in the private logger group.'],
      ['Auto-update', 'Checks main and applies changes only when no playback or queue is active.']] },
} as const satisfies Record<string, { label: string; icon: Icon; description: string; commands: readonly (readonly [string, string])[] }>;
type Topic = HelpTopic;
export type MenuPage = Topic | DetailPage | 'home' | 'help' | 'status' | 'grouphelp';
export type MenuContext = {
  groupPrivacy?: boolean; botUsername?: string; assistantOnline: boolean; mediaConfigured: boolean; localYoutube?: boolean; fallbackYoutube?: boolean; fastYoutubeSearch?: 'local' | 'fallback'; mediaTools?: MediaToolsStatus; autoMediaStage?: AutoMediaStage; owner: boolean; inGroup: boolean; privateStatus?: boolean;
  welcome?: {
    actor: Pick<StartupIdentity, 'id' | 'displayName'>;
    bot: Pick<StartupIdentity, 'id' | 'displayName'>;
    links: WelcomeLinks;
  };
  queue?: { upcoming: number; playing: boolean; paused: boolean; interrupted: boolean };
};
const topics = (owner: boolean) => (Object.keys(pages) as Topic[]).filter(page => page !== 'owner' || owner);
const helpRoutes: Readonly<Record<string, Topic>> = {
  play: 'play', search: 'play', playlist: 'play', vplay: 'play', queue: 'queue', now: 'queue',
  loop: 'queue', shuffle: 'queue', remove: 'queue', clearqueue: 'queue', control: 'control', controls: 'control',
  pause: 'control', resume: 'control', skip: 'control', end: 'control', seek: 'control',
  voteskip: 'control', reconnect: 'control', sources: 'sources', lyrics: 'sources',
  spotify: 'sources', youtube: 'sources', apple: 'sources', status: 'owner', ping: 'settings', settings: 'settings', playmode: 'settings',
  lab: 'lab', owner: 'owner', update: 'owner', updatestatus: 'owner',
};
export const validPage = (value: string): value is MenuPage =>
  value === 'home' || value === 'help' || value === 'status' || value === 'grouphelp' || Object.hasOwn(pages, value) || detailCommand(value) !== undefined;
export function ownerOnlyPage(page: MenuPage) {
  const command = detailCommand(page);
  return page === 'status' || page === 'owner' || (!!command && guides[command].topic === 'owner');
}
export function mayOpenMenuPage(page: MenuPage, context: { owner: boolean; privateStatus?: boolean }) {
  if (page === 'status' || page === 'cmd_status') return context.owner && context.privateStatus === true;
  return !ownerOnlyPage(page) || context.owner;
}
export function helpTopic(value: string, owner: boolean): Topic | undefined {
  const key = value.trim().replace(/^\//, '').toLowerCase().split(/\s+/, 1)[0] ?? '';
  const command = canonicalMusicCommand(key) ?? key;
  const topic = isHelpCommand(command) ? guides[command].topic : Object.hasOwn(helpRoutes, command) ? helpRoutes[command] : undefined;
  return topic === 'owner' && !owner ? undefined : topic;
}
const navGlyphs: Partial<Record<Icon, string>> = { GROUP: '◉', BACK: '‹', NEXT: '›' };
const nav = (token: string, page: MenuPage, label: string, icon: Icon) =>
  ({ text: label, icon, symbol: navGlyphs[icon], data: `vmnav:${token}:${page}` });
const username = (input?: string) => input && /^[a-z][a-z0-9_]{2,31}$/i.test(input) ? input : undefined;
const code = (input: string) => input.startsWith('/') ? '<code>' + escape(input) + '</code>' : escape(input);
export function statusCard(ctx: MenuContext, ids: EmojiPalette, token?: string) {
  if (!mayOpenMenuPage('status', ctx)) return title('Not available', ids, 'WARN');
  const stats = ctx.queue && ctx.inGroup ? [
    ['Player', ctx.queue.playing ? (ctx.queue.paused ? 'Paused' : 'Playing') : ctx.queue.interrupted ? 'Interrupted' : 'Idle', 'PLAY'],
    ['Up next', String(ctx.queue.upcoming), 'QUEUE'],
  ] as const : [];
  const backend = ctx.localYoutube ? 'Local yt-dlp' :
    ctx.mediaConfigured ? (ctx.fallbackYoutube ? 'Venom Media API · local yt-dlp fallback ready' : 'Venom Media API') : 'Local files and Telegram audio only';
  const api = ctx.mediaConfigured ? (ctx.localYoutube ? 'Configured · lyrics' : 'Configured · playback and lyrics') : 'Not configured';
  const tools = ctx.mediaTools;
  const detected = (ready: boolean) => ready ? 'Detected' : 'Not detected';
  const wpc = tools?.wpc === 'enabled' ? 'Enabled · not live-tested' :
    tools?.wpc === 'detected' ? 'Detected · inactive' :
      tools?.wpc === 'setup incomplete' ? 'Enabled · setup incomplete' : 'Not detected';
  const diagnostics = tools ? quote('Local media tools · host checks', ids, 'SOURCE') + table([
    ['yt-dlp', detected(tools.ytDlp), 'SOURCE'],
    ...(ctx.fastYoutubeSearch ? [['Key-free search', ctx.fastYoutubeSearch === 'local'
      ? 'Last fallback after yt-dlp' : 'Last fallback after API and yt-dlp', 'SOURCE'] as const] : []),
    ['JS runtimes', tools.runtimes.join(' · '), 'SETTINGS'],
    ['FFmpeg', detected(tools.ffmpeg), 'SETTINGS'],
    ['aria2c', detected(tools.aria2), 'SOURCE'],
    ['WPC', wpc, 'SOURCE'],
    ...(ctx.autoMediaStage ? [['Auto setup', ({
      preparing: 'Installing in background', verified: 'Verified on this host',
      partial: 'Core ready · optional setup incomplete', unavailable: 'Setup not verified',
    } as const)[ctx.autoMediaStage], 'SETTINGS'] as const] : []),
  ], ids) : '';
  return title('Music status', ids, 'STATUS') + quote('Bot and playback assistant', ids, 'BOT') +
    table([['Bot', 'Online', 'OK'], ['Assistant', ctx.assistantOnline ? 'Online' : 'Offline · local login required', ctx.assistantOnline ? 'OK' : 'WARN'],
      ...(ctx.groupPrivacy === undefined ? [] : [['Telegram group privacy', ctx.groupPrivacy
        ? 'On at login · bot admins still receive group messages' : 'Off at login', 'INFO'] as const]),
      ['YouTube source', backend, 'SOURCE'], ['Media API', api, 'SOURCE'], ...stats], ids) + diagnostics +
    (token ? buttonRow([nav(token,'home','Home','HOME'), nav(token,'help','Help','HELP')], ids) : '');
}
export function homeCard(ctx: MenuContext, ids: EmojiPalette, token: string) {
  const bot = username(ctx.botUsername);
  const welcome = ctx.welcome;
  const introduction = welcome
    ? '<h4>' + premiumIcon('HOME', ids) + ' Hey ' + displayName(welcome.actor) + '!</h4>' +
      '<aside><i>' + premiumIcon('MUSIC', ids) + ' I am ' + displayName(welcome.bot) +
      '. I play music in Telegram Voice Chats and help manage your groups.</i></aside>' +
      quote('Queue songs, find lyrics, moderate chats and make sticker packs.', ids, 'INFO')
    : title('Music and group tools', ids, 'MUSIC') + quote('Voice Chat music · Group tools', ids);
  return introduction +
    table([
      ['Start', ctx.inGroup ? 'Open Voice Chat · ' + code('/play <song>') : 'Add the bot and assistant to your group.', 'PLAY'],
      ['Assistant', ctx.assistantOnline ? 'Online' : 'Offline · playback unavailable', ctx.assistantOnline ? 'OK' : 'WARN'],
      ['Try', code(ctx.inGroup ? '/play <song>' : '/search <song>') + ' · ' + code('/grouphelp'), 'HELP'],
    ], ids) + buttonRow([nav(token,'help','Help','HELP')], ids) +
    (welcome ? buttonRow([
      { text: 'Owner', icon: 'USER', url: welcome.links.owner, style: 'success' },
      { text: 'Repo', icon: 'SOURCE', url: welcome.links.repository },
    ], ids) + buttonRow([
      { text: 'Support Channel', icon: 'INFO', url: welcome.links.channel },
      { text: 'Support Group', icon: 'GROUP', url: welcome.links.group },
    ], ids) : '') +
    buttonRow([...(mayOpenMenuPage('status', ctx) ? [nav(token,'status','Status','STATUS')] : []),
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
        ['Music Lab', code('/help lab'), 'MUSIC'], ['Group Settings', code('/help settings'), 'GROUP'], ...(ctx?.owner ? [['Owner Tools', code('/help update'), 'UPDATE'] as const] : [])], ids,
      ['TOPIC', 'SHORTCUT']) +
      (token ? navRows.join('') + buttonRow([nav(token,'home','Home','HOME'),nav(token,'grouphelp','Group Tools','GROUP')], ids) : '');
  }
  const item = pages[topic];
  const page = list.indexOf(topic);
  const commandsHere = Object.entries(guides).filter(([name, guide]) => guide.topic === topic && (name !== 'status' || !!ctx && mayOpenMenuPage('status', ctx)))
    .map(([name, guide]) => nav(token ?? '', `cmd_${name}` as DetailPage, '/' + name, guide.icon));
  const commandRows = [];
  for (let i = 0; i < commandsHere.length; i += 2)
    commandRows.push(buttonRow(commandsHere.slice(i, i + 2), ids));
  return title(item.label, ids, item.icon) + quote(item.description, ids) +
    table(item.commands.filter(([cmd]) => cmd !== '/status' || !!ctx && mayOpenMenuPage('status', ctx)).map(([cmd, desc]) => {
      const names = [...cmd.matchAll(/\/([a-z]+)/g)].map(match => match[1]);
      const matching = Object.entries(musicAliases).filter(([, primary]) => names.includes(primary));
      const shortcut = matching.length ? '<br/><i>Also:</i> ' + matching.map(([word]) => code('/' + word)).join(' · ') : '';
      return [cmd, escape(desc) + shortcut, item.icon];
    }), ids, ['COMMAND', 'WHAT IT DOES']) +
    quote(`Music Help · ${page + 1} / ${list.length}`, ids, 'HELP') +
    (token ? commandRows.join('') + buttonRow([
      ...(page > 0 ? [nav(token,list[page - 1]!,'Previous','BACK')] : []),
      ...(page + 1 < list.length ? [nav(token,list[page + 1]!,'Next','NEXT')] : []),
    ], ids) + buttonRow([nav(token,'help','All Topics','HELP'),nav(token,'home','Home','HOME')], ids) : '');
}
export function commandGuide(page: DetailPage, ctx: MenuContext, ids: EmojiPalette, token?: string) {
  const command = detailCommand(page);
  if (!command || !mayOpenMenuPage(page, ctx)) return helpCard(ids, ctx, token);
  const guide = guides[command];
  const names = Object.keys(guides).filter((name) => isHelpCommand(name) && guides[name].topic === guide.topic && (name !== 'status' || mayOpenMenuPage('status', ctx)));
  const offset = names.indexOf(command);
  const siblings = (direction: -1 | 1) => names[offset + direction];
  const aliases = Object.entries(musicAliases).filter(([, target]) => target === command).map(([alias]) => code('/' + alias));
  return title(guide.title, ids, guide.icon) + quote(guide.what, ids) +
    table([['Syntax', code(guide.syntax), 'HELP'], ['Works in', escape(guide.where), 'GROUP'],
      ['Permissions', escape(guide.permissions), 'USER'], ...(aliases.length ? [['Aliases', aliases.join(' · '), 'INFO'] as const] : [])],
    ids, ['DETAIL', 'USAGE']) +
    quote('Copy & try', ids, 'PLAY') +
    table(guide.examples.map(([line, reason], i) => [String(i + 1).padStart(2, '0'), code(line) + '<br/>' + escape(reason), 'INFO']), ids, ['#', 'EXAMPLE']) +
    quote('Good to know', ids, 'INFO') +
    table(guide.notes.map((note, i) => [String(i + 1).padStart(2, '0'), escape(note), 'INFO']), ids, ['#', 'NOTES']) +
    (token ? buttonRow([
      ...(siblings(-1) ? [nav(token, `cmd_${siblings(-1)}` as DetailPage, 'Previous', 'BACK')] : []),
      ...(siblings(1) ? [nav(token, `cmd_${siblings(1)}` as DetailPage, 'Next', 'NEXT')] : []),
    ], ids) + buttonRow([nav(token,guide.topic,'Back to Topic','BACK'), nav(token,'home','Home','HOME')], ids) : '');
}

export function helpForInput(ids: EmojiPalette, ctx: MenuContext, arg: string, token?: string) {
  const requested = canonicalMusicCommand((arg.trim().replace(/^\//, '').toLowerCase().split(/\s+/, 1)[0] ?? ''));
  if (requested === 'status' && !mayOpenMenuPage('status', ctx)) return helpCard(ids, ctx, token, undefined, true);
  const detail = requestedDetail(arg, ctx.owner);
  if (detail) return commandGuide(detail, ctx, ids, token);
  const topic = helpTopic(arg, ctx.owner);
  return helpCard(ids, ctx, token, topic, !!arg.trim() && !topic);
}

export function menuCard(page: MenuPage, ctx: MenuContext, ids: EmojiPalette, token: string) {
  if (page === 'home') return homeCard(ctx, ids, token);
  if (page === 'status') return statusCard(ctx, ids, token);
  if (detailCommand(page)) return commandGuide(page as DetailPage, ctx, ids, token);
  return helpCard(ids, ctx, token, Object.hasOwn(pages, page) ? page as Topic : undefined);
}
