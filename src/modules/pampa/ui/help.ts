// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { formatIst } from '../../../ui/clock.js';
import type { ButtonRow, CardCell, View } from './cards.js';
import { botDisplayCell, escapeHtml, renderBotDisplay, telegramUsername } from './cards.js';
import { ageSourceLabel } from '../media/age.js';
import type { AgeStatus } from '../media/age.js';
import { pemoji } from './emoji-db.js';
import type { SystemInfo } from '../diagnostics/sysinfo.js';
import { groupGuideContext } from './guide-context.js';
import { helpExamples } from './help-examples.js';

type Usage = readonly [string, string];
type HelpSection = Readonly<{ title: string; emoji: string; rows: readonly Usage[] }>;
type HelpModule = Readonly<{ id: string; label: string; emoji: string; sections: readonly HelpSection[] }>;

const section = (title: string, emoji: string, rows: readonly Usage[]): HelpSection => ({ title, emoji, rows });
const module = (id: string, label: string, emoji: string, ...sections: HelpSection[]): HelpModule =>
  ({ id, label, emoji, sections });

const helpPages: readonly { title: string; modules: readonly HelpModule[] }[] = [
  { title: 'Moderation & safety', modules: [
    module('admin', 'Bans & kicks', '🛡',
      section('Remove members', '🛡', [
        ['/ban [@user]', 'Reply to a member or name them to ban permanently.'],
        ['/dban', 'Reply to ban the sender and delete only that message. Undo reverses the ban only.'],
        ['/tban [@user] <time>', 'Ban temporarily. Example: reply with /tban 1h.'],
        ['/kick [@user]', 'Remove a member without blocking rejoin.'],
      ]),
      section('Allow rejoining', '✅', [['/unban [@user]', 'Lift a ban; the member can rejoin.']])),
    module('mutes', 'Mutes', '🔇',
      section('Restrict messaging', '🔇', [
        ['/mute [@user]', 'Reply or name a member to stop them from messaging.'],
        ['/dmute', 'Reply to mute the sender and delete only that message. Undo reverses the mute only.'],
        ['/tmute [@user] <time> · /tempmute', 'Time-limited mute. Example: reply with /tmute 30m.'],
      ]),
      section('Restore messaging', '✅', [['/unmute [@user]', 'Remove a standard mute.']])),
    module('warnings', 'Warnings', '⚠️',
      section('Issue a warning', '⚠️', [['/warn <reply> [reason]', 'Add a warning without automatically banning the member.']]),
      section('Review or clear warnings', '📋', [
        ['/warns <reply>', 'View warning history.'], ['/resetwarn <reply>', 'Clear the warning record.'],
      ])),
    module('messages', 'Pins & cleanup', '📌',
      section('Pinned messages', '📌', [
        ['/pin · /unpin', 'Reply to the message.'],
        ['/unpinall confirm', 'Clear all pins. Run /unpinall first to preview.'],
      ]),
      section('Delete messages', '🗑', [
        ['/del <reply>', 'Delete the replied message.'],
        ['/purge · /spurge', 'Reply to the first message in a range of up to 100 message IDs. In forums, only the same topic is affected.'],
      ])),
    module('roles', 'Admin tools', '👑',
      section('Roles & titles', '👑', [
        ['/promote [@user] · /fullpromote [@user]', 'Give standard or shared admin rights, capped by permissions held by you and the bot.'],
        ['/demote <reply>', 'Remove admin rights.'],
        ['/title <reply> <rank>', 'Give an admin a title (up to 16 characters).'],
      ]),
      section('Directory & invites', '👥', [
        ['/adminlist', 'List visible group admins.'], ['/invitelink', 'Get the primary group invite link.'],
      ])),
    module('protection', 'Content locks', '🔒',
      section('Lock or unlock a content type', '🔒', [
        ['/lock <type> · /unlock <type>', 'Toggle removal by content type. Example: /lock sticker.'],
      ]),
      section('Inspect locks', '📋', [['/locks · /locktypes', 'See active locks or all supported types.']])),
    module('flood', 'Antiflood', '🌊',
      section('Set a threshold', '🌊', [
        ['/setflood <4…100|off>', 'Set the message threshold or disable antiflood.'],
      ]),
      section('Action & status', '🛡', [
        ['/setfloodmode <ban|kick|mute|tban|tmute> [time]', 'Set the action. For a timed mute, try /setfloodmode tmute 10m.'],
        ['/flood', 'Show current antiflood settings.'],
      ])),
    module('blacklist', 'Blacklist', '🚫',
      section('Manage triggers', '🚫', [
        ['/addblacklist <words>', 'Add up to 20 lines of triggers.'],
        ['/unblacklist <words> · /blacklist', 'Remove triggers or see the list.'],
      ]),
      section('Choose the action', '⚙', [
        ['/blacklistmode <off|del|warn|mute|kick|ban|tban|tmute> [time]', 'Set the action on a match. Use off to disable enforcement.'],
      ])),
    module('access', 'Group access', '🔑',
      section('Require a channel subscription', '📢', [
        ['/fsub @channel|off · /forcesubscribe · /forcesub', 'Require channel membership, or turn the gate off.'],
      ]),
      section('Approved members', '✅', [
        ['/approve [@user] · /unapprove [@user]', 'Add or remove an exemption from automatic moderation.'],
        ['/approval · /approved', 'Check a member or list all approvals.'],
        ['/unapproveall confirm', 'Group creator: clear the approval list.'],
      ])),
  ]},
  { title: 'Group tools & community', modules: [
    module('filters', 'Filters', '🧲',
      section('Save an automatic reply', '🧲', [
        ['/filter <name> [text]', 'Use inline text or reply to media. HTTPS URL buttons can go on separate lines.'],
      ]),
      section('List or remove filters', '📋', [
        ['/filters · /stop <name>', 'List triggers or remove one. /stopfilter is an equivalent command.'],
        ['/stopfilter <name>', 'Same as /stop <name>. For music use /end.'],
        ['/removeallfilters confirm', 'Group creator: remove all filters.'],
      ])),
    module('reports', 'Reports & logs', '🚨',
      section('Member reports', '🚨', [
        ['/reports on|off', 'Enable or disable reporting (admin).'],
        ['/report [reason]', 'Reply to a message in this group. Details go to the linked logger, or are visible in this chat if no logger is set.'],
      ]),
      section('Logger destination', '🧾', [
        ['/setlog <@username|chat ID>', 'Link a separate logger group or channel, or reply to a forwarded logger post. Then use /reports on in the source group.'],
        ['/logchannel · /unsetlog', 'Check the linked logger’s access or unlink it.'],
      ])),
    module('notes', 'Notes', '📔',
      section('Save or open a note', '📔', [
        ['/save <name> [text]', 'Save inline text or reply to a text message.'],
        ['/get <name> · #<name>', 'Open a saved note.'],
      ]),
      section('Browse or remove notes', '📋', [
        ['/notes [page] · /saved', 'Browse the notes saved in this group (pages 1–10).'],
        ['/clear <name>', 'Delete one note (admin).'],
      ])),
    module('faq', 'FAQ packs', '📦',
      section('Share selected notes', '📦', [
        ['/faqpack export <notes>', 'Preview selected notes and confirm to get a share code (admin).'],
      ]),
      section('Import or revoke a pack', '🔑', [
        ['/faqpack import <code>', 'Preview in the destination group. Existing notes will not be overwritten.'],
        ['/faqpack revoke <code>', 'Disable future imports from the source group.'],
      ])),
    module('rules', 'Rules & setup', '📖',
      section('Group rules', '📖', [
        ['/rules', 'Read the group rules.'], ['/setrules <text> · /clearrules confirm', 'Publish or clear your group rules.'],
      ]),
      section('Settings & presets', '⚙', [
        ['/groupsettings', 'View the current settings in this group.'],
        ['/fixgroup', 'Check this group’s protection permissions and logger access without changing settings (admin).'],
        ['/setup <public|support|private>', 'Preview a preset before applying it. The admin who applied it can undo for five minutes.'],
      ])),
    module('welcome', 'AFK & goodbye', '👋',
      section('Away status', '💤', [
        ['/afk [reason]', 'Mark yourself away. Your next normal group message clears it.'],
        ['/back · /unafk · /afk off', 'Clear your own away status manually.'],
      ]),
      section('Departure messages', '👋', [
        ['/goodbye on|off', 'Toggle departure messages.'],
        ['/setgoodbye <text> · /resetgoodbye', 'Customize with {first} and {chat}, or reset.'],
      ])),
    module('karma', 'Karma & recap', '💗',
      section('Votes & scores', '💗', [
        ['/karma on|off', 'Toggle karma (admin).'],
        ['/karma +1 · /karma -1', 'Reply to a member to vote. Short replies like +, ++, thanks, -, -- and noob also work when delivered by Telegram.'],
        ['/karmastat', 'See the leaderboard, or reply to view one member’s score.'],
      ]),
      section('Seven-day recap', '📅', [
        ['/rewind · /rewind share', 'View the recap or create a share card without member names.'],
        ['/rewind on|off', 'Enable or clear recap statistics (admin).'],
      ])),
    module('moment', 'Moments', '✨',
      section('Quote posters & stickers', '✨', [
        ['/moment <reply>', 'The quote’s author approves and picks a poster color.'],
        ['/moment sticker <reply>', 'Turn a short approved quote into a sticker.'],
      ]),
      section('Two-message comics', '🖼', [
        ['/moment remix <reply>', 'Reply to the punchline. Both authors approve if they are different.'],
      ])),
  ]},
  { title: 'Media, fun & bot tools', modules: [
    module('stickers', 'Stickers & emoji', '🎨',
      section('Create a sticker or custom emoji', '🎨', [
        ['/kang [title]', 'Reply to a sticker, image, GIF or short video.'],
        ['/emojikang [title]', 'Fit supported replied media into a custom emoji.'],
      ]),
      section('Copy whole packs', '📦', [
        ['/packkang [title]', 'Reply to a sticker or give a public pack link and optional title. Preview and confirm.'],
        ['/emojipackkang [title]', 'Clone an emoji pack, or convert a regular sticker pack into custom emoji.'],
      ]),
      section('Inspect, export & rotate', '🔧', [
        ['/getstid · /getstickerid', 'Show the replied sticker’s or emoji’s Telegram document ID.'],
        ['/convert', 'Reply to export as PNG, GIF or MP4.'],
        ['/rotate 90 · /reverse 90', 'Reply to rotate by 0–360°. /reverse is an alias, not backwards playback.'],
      ])),
    module('media', 'Image drops', '🌸',
      section('Find artwork', '🌸', [
        ['/waifu · /neko · /husbando · /kitsune', 'Get an SFW image category. Tap Another one to re-roll.'],
      ]),
      section('Spoilers & verification', '🖼', [
        ['/age', 'See Telegram’s age-verification status if available. Revealing a spoiler does not verify your age.'],
      ])),
    module('lookup', 'Anime & Pokémon', '🔍',
      section('AniList searches', '🔍', [
        ['/anime <name> · /manga <name>', 'Find anime or manga.'], ['/character <name>', 'Look up an AniList character.'],
      ]),
      section('Pokédex', '⚡', [['/pokedex <name|id>', 'Look up a Pokémon by name or number.']])),
    module('profiles', 'Profile lookup', '👤',
      section('Telegram profiles', '👤', [
        ['/info [@username|ID]', 'Inspect a visible user, public group or channel. Also works on replies.'],
        ['/chatinfo [@username]', 'Inspect this group or a public group or channel.'],
      ]),
      section('Telegram IDs', '🆔', [['/id [@username|ID]', 'Show user and chat IDs.']])),
    module('fun', 'Games & fun', '🎲',
      section('Decisions & games', '🎲', [
        ['/roll [6|20|100] · /toss · /decide', 'Roll dice, flip a coin, or ask for yes/no/maybe.'],
        ['/pickwinner <a, b, c>', 'Select a random name from a list.'],
        ['/truth · /dare · /joke · /flirt', 'Get a party prompt or joke.'],
      ]),
      section('Couple of the day', '💗', [
        ['/couple · /couples · /shipping', 'Find today’s pair in this group, once per UTC day.'],
      ])),
    module('text', 'Text effects', '💬',
      section('Quick reactions', '💬', [['/shrug · /bluetext · /rlg', 'Send a quick text reaction or meme.']]),
      section('Format or link', '✨', [
        ['/weebify <text>', 'Convert your text to bold lettering.'], ['/hyperlink <text> <link>', 'Create a link button.'],
      ])),
    module('bot', 'Bot & status', '🤖',
      section('Getting started', '🤖', [
        ['/start · /grouphelp', 'Open the main menu or this guide.'],
        ['/ping · /signal · /alive', 'Check whether the bot is online or measure Telegram latency.'],
        ['/stats', 'See server, version and storage information.'],
      ]),
      section('Deployment (owner only)', '🧰', [
        ['/update · /updatestatus', 'Queue an update on configured hosts, or check the last deployment result.'],
        ['/logs · /logs file · /logs 10', 'Download the retained diagnostics or view 1–15 events in a private chat (owner only).'],
        ['/logs private', 'Owner DM only: recent playback stages and in-memory requester, group, and safe song details.'],
      ])),
  ]},
];

export const helpModules = helpPages.flatMap(page => page.modules);
const namesIn = (syntax: string) => [...syntax.matchAll(/(?:^|\s)\/([a-z]+)\b/g)].map(match => match[1]!);
const moduleNames = (item: HelpModule) => item.sections.flatMap(part => part.rows.flatMap(([syntax]) => namesIn(syntax)));
const commandIndex = new Map(helpModules.flatMap(item => moduleNames(item).map(name => [name, item] as const)));

const SMALL_CAPS: Record<string, string> = {
  a: 'ᴀ', b: 'ʙ', c: 'ᴄ', d: 'ᴅ', e: 'ᴇ', f: 'ꜰ', g: 'ɢ', h: 'ʜ', i: 'ɪ', j: 'ᴊ',
  k: 'ᴋ', l: 'ʟ', m: 'ᴍ', n: 'ɴ', o: 'ᴏ', p: 'ᴘ', q: 'ǫ', r: 'ʀ', s: 'ꜱ', t: 'ᴛ',
  u: 'ᴜ', v: 'ᴠ', w: 'ᴡ', x: 'x', y: 'ʏ', z: 'ᴢ',
};

/** VenomMusic-style small-caps lettering for headings and buttons. */
export function smallCaps(text: string): string {
  return [...text.toLowerCase()].map(char => SMALL_CAPS[char] ?? char).join('');
}

const HELP = 'pampa:help:';
const menuTarget = (page: number) => page === 0 ? HELP + 'menu' : HELP + 'page:' + page;
const moduleTarget = (id: string) => HELP + 'module:' + id;
const pageIndex = (page: number, count: number) =>
  Number.isSafeInteger(page) ? ((page % count) + count) % count : 0;

function helpButton(label: string, iconEmoji: string, callback: string, style: 'primary' | 'success' | 'danger' = 'primary') {
  const symbols: Record<string, string> = { Prev: '‹', Next: '›', Back: '‹', Mutes: '◌' };
  const symbol = symbols[label];
  return { label, symbol, iconEmoji: symbol ? undefined : iconEmoji,
    icon: 'guide' as const, callback, style };
}
const backButton = (page = 0) => helpButton('Back', '↩️', menuTarget(page));
const homeButton = () => helpButton('Home', '🏠', menuTarget(0), 'success');
const closeButton = () => helpButton('Close', '❌', HELP + 'close', 'danger');
const statsButton = () => helpButton('Stats', '📊', HELP + 'stats');
const prevNext = (prev: string, next: string): ButtonRow =>
  [helpButton('Prev', '⬅️', prev), helpButton('Next', '➡️', next)];

export function helpMenuView(page = 0): View {
  const current = pageIndex(page, helpPages.length);
  const { title, modules } = helpPages[current]!;
  const grid = moduleGrid(modules);
  return {
    titleHtml: `${pemoji('📚')} ${smallCaps('Group Tools Help')}`,
    quote: `${title} · ${current + 1} / ${helpPages.length}`,
    lines: ['Pick a topic or use /grouphelp packkang. For music, use /help.'],
    buttons: [...grid,
      prevNext(menuTarget(pageIndex(current - 1, helpPages.length)), menuTarget(pageIndex(current + 1, helpPages.length))),
      [homeButton(), statsButton(), closeButton()]],
  };
}

function moduleGrid(modules: readonly HelpModule[]): ButtonRow[] {
  const cells = modules.map(item => helpButton(item.label, item.emoji, moduleTarget(item.id)));
  return Array.from({ length: Math.ceil(cells.length / 2) }, (_, i) => cells.slice(i * 2, i * 2 + 2));
}

function examplesFor(rows: readonly Usage[], command?: string): [string, CardCell][] {
  const names = command ? [command] : [...new Set(rows.flatMap(([syntax]) => namesIn(syntax)))];
  const examples = names.flatMap(name => {
    const sample = helpExamples.get(name);
    if (!sample) return [];
    // Keep fixed subcommands next to their own usage, not another section with the same root command.
    const fixed = sample[0].split(' ').slice(0, 2).join(' ');
    if ((name === 'faqpack' || name === 'moment') && !rows.some(([syntax]) => syntax.includes(fixed))) return [];
    return [{ type: 'code' as const, text: sample[0], context: sample[1] }];
  });
  return examples.slice(0, command ? 1 : 2).map(example => ['Example', example]);
}

export function helpQueryView(input: string): View {
  const query = input.trim().toLowerCase().replace(/^\//, '').replace(/\s+/g, ' ');
  if (!input.trim()) return helpMenuView();
  const exact = commandIndex.get(query);
  if (exact) return helpModuleView(exact.id, query);
  const words = query.length <= 64 && /^[a-z0-9 -]+$/.test(query) ? query.split(/[ -]+/).filter(Boolean) : [];
  const matches = words.length ? helpModules.map(item => {
    const title = item.label.toLowerCase();
    const searchable = [title, item.id, ...item.sections.map(part => part.title.toLowerCase()), ...moduleNames(item)];
    return { item, rank: words.every(word => searchable.some(term => term.includes(word)))
      ? title.includes(query) || item.id === query ? 2 : 1 : 0 };
  }).filter(match => match.rank > 0).sort((a, b) => b.rank - a.rank) : [];
  return {
    title: 'Help search', iconEmoji: '🔍', icon: 'guide',
    quote: matches.length ? `${matches.length} matching topic${matches.length === 1 ? '' : 's'}` : 'No matching topics',
    lines: [matches.length > 8 ? 'Showing the first eight. Narrow the search with a longer keyword.'
      : matches.length ? 'Open a topic to see its commands and examples.'
      : 'Try /grouphelp packkang for a command or /grouphelp sticker for related topics.'],
    buttons: [...moduleGrid(matches.slice(0, 8).map(result => result.item)), [homeButton(), closeButton()]],
  };
}

function guideContextSection(id: string): NonNullable<View['detailSections']> {
  const guide = groupGuideContext[id];
  if (!guide) return [];
  return [{ title: 'Before you run it', iconEmoji: 'ℹ️', titleStyle: 'quote', columns: ['DETAIL', 'CHECK'],
    rows: [['Works in', guide[0]], ['Permissions', guide[1]], ['Good to know', guide[2]]] }];
}

export function helpModuleView(id: string, command?: string): View {
  // Old help cards still open a relevant topic after the menu is reorganized.
  const index = helpModules.findIndex(entry => entry.id === (id === 'community' ? 'karma' : id));
  if (index < 0) return helpMenuView();
  const item = helpModules[index]!;
  const menuPage = helpPages.findIndex(page => page.modules.includes(item));
  const prev = helpModules[pageIndex(index - 1, helpModules.length)]!;
  const next = helpModules[pageIndex(index + 1, helpModules.length)]!;
  return {
    titleHtml: `${pemoji(item.emoji)} ${smallCaps(item.label)}`,
    lines: [command ? `Usage for /${command}` : `${helpPages[menuPage]!.title} · ${index + 1} / ${helpModules.length}`],
    detailSections: [...item.sections.flatMap(({ title, emoji, rows }) => {
      const visible = command ? rows.filter(([syntax]) => namesIn(syntax).includes(command)) : rows;
      if (!visible.length) return [];
      return [{ title, iconEmoji: emoji, titleStyle: 'quote' as const, columns: ['COMMAND', 'USAGE'] as const,
        rows: [...visible, ...examplesFor(visible, command)] }];
    }), ...guideContextSection(item.id)],
    buttons: [
      ...(command ? [[helpButton('Full topic', '📚', moduleTarget(item.id))]] : []),
      prevNext(moduleTarget(prev.id), moduleTarget(next.id)),
      [backButton(menuPage), homeButton(), closeButton()],
    ],
  };
}

export type StartLinks = Readonly<{
  support?: string; channel?: string; repo?: string; owner?: string;
  botUsername?: string;
  botId?: number;
}>;

function communityRows(links: StartLinks): ButtonRow[] {
  const rows: ButtonRow[] = [];
  const support: ButtonRow[number][] = [];
  if (links.channel) support.push({ label: `${pemoji('📢')} ${smallCaps('Channel')}`, url: links.channel });
  if (links.support) support.push({ label: `${pemoji('💬')} ${smallCaps('Support')}`, url: links.support });
  if (support.length) rows.push(support);
  if (links.botUsername) {
    rows.push([{ label: `${pemoji('🧲')} ${smallCaps('Add me to your group')}`,
      url: `https://t.me/${links.botUsername}?startgroup=true` }]);
  }
  const owner: ButtonRow[number][] = [];
  if (links.owner) owner.push({ label: `${pemoji('👑')} ${smallCaps('Owner')}`, url: links.owner });
  if (links.repo) owner.push({ label: `${pemoji('🖥')} ${smallCaps('Git repo')}`, url: links.repo });
  if (owner.length) rows.push(owner);
  return rows;
}

/** VenomMusic's private_start_card(): image, heading, tagline, panel rows. */
export function startView(name: string, links: StartLinks, startImgUrl?: string): View {
  const linkedName = renderBotDisplay({ id: links.botId, displayName: name, username: links.botUsername });
  const rows: ButtonRow[] = [
    [
      { label: `${pemoji('⭐')} ${smallCaps('Help')}`, callback: 'pampa:help:menu' },
      statsButton(),
    ],
    [{ label: `${pemoji('🌸')} ${smallCaps('Image drop')}`, callback: 'pampa:waifu:waifu' }],
    ...communityRows(links),
  ];
  return {
    img: startImgUrl,
    imgSpoiler: true,
    titleHtml: linkedName, titleIsData: true, titleLevel: 3, icon: 'core',
    quote: 'Premium group management with a next-gen rich UI.',
    noteLines: [
      `${pemoji('👋')} Hey, I am ${linkedName}. I keep your group tidy — bans, mutes, warnings, locks, antiflood, blacklists, filters, force-subscribe, notes and karma.`,
      `${pemoji('🌸')} New: SFW image drops with hidden artwork, artist credit and one-tap re-rolls.`,
      `${pemoji('✨')} Everything works inside each group only, straight over MTProto.`,
    ],
    columns: ['AT A GLANCE', 'TRY'],
    rows: [
      ['Live stats', '/stats · server, versions and storage'],
      ['Media drops', '/waifu · /neko · /husbando · /kitsune'],
    ],
    buttons: rows,
  };
}

export type StartupSnapshot = Readonly<{
  username?: string;
  displayName?: string;
  botId?: number;
  startedAt: Date;
  bootMs: number;
  pingMs?: number;
  info?: SystemInfo;
  stats?: BotStats;
  image?: string;
}>;

const bootTimestamp = (date: Date) => formatIst(date, 'minute');

/** Detailed, unique card delivered to the logger group on every boot. */
export function startupView(snapshot: StartupSnapshot): View {
  const bootId = `BOOT-${snapshot.startedAt.getTime().toString(36).slice(-6).toUpperCase()}`;
  const total = commandIndex.size;
  const sessionRows: [string, CardCell][] = [
    ['Status', '<b>● Online</b>'],
    ['Bot', snapshot.displayName ? botDisplayCell({ id: snapshot.botId, displayName: snapshot.displayName, username: snapshot.username }) :
      snapshot.username ? telegramUsername(snapshot.username) : 'This bot'],
    ['Boot ID', bootId],
    ['Started', bootTimestamp(snapshot.startedAt)],
    ['Handshake', `${snapshot.bootMs} ms`],
    ...(snapshot.pingMs === undefined
      ? [] : [['Telegram ping', `${snapshot.pingMs} ms`] as [string, string]]),
  ];
  const hostRows: [string, string][] = snapshot.info ? [
    ['Platform', escapeHtml(snapshot.info.platform)],
    ['Kernel', escapeHtml(snapshot.info.kernel)],
    ['CPU', snapshot.info.coresPhysical === null
      ? `${snapshot.info.coresLogical} vCPU`
      : `${snapshot.info.coresPhysical} / ${snapshot.info.coresLogical} cores`],
    ['RAM', `${snapshot.info.ramUsedGiB} / ${snapshot.info.ramTotalGiB} GiB`],
    ['Node.js', escapeHtml(snapshot.info.nodeVersion)],
    ['mtcute', escapeHtml(snapshot.info.mtCuteVersion)],
  ] : [];
  return {
    img: snapshot.image,
    imgSpoiler: true,
    titleHtml: smallCaps('Bot online'),
    iconEmoji: '⚡',
    quote: 'Connected to Telegram over MTProto.',
    sections: [
      {
        titleHtml: `${pemoji('🛰')} ${smallCaps('Session report')}`,
        columns: ['CHECK', 'VALUE'] as const,
        rows: sessionRows,
      },
      ...(hostRows.length ? [{
        titleHtml: `${pemoji('🖥')} ${smallCaps('Host')}`,
        columns: ['RESOURCE', 'VALUE'] as const,
        rows: hostRows,
      }] : []),
      {
        titleHtml: `${pemoji('📚')} ${smallCaps('Bot details')}`,
        columns: ['FEATURE', 'DETAIL'] as const,
        rows: [
          ['Modules', String(helpModules.length)],
          ['Commands', String(total)],
          ['Media drops', 'waifu · neko · husbando · kitsune'],
          ['Storage', 'per-group SQLite · no cross-group tracking'],
        ],
      },
    ],
    noteLines: [
      `${pemoji('🧭')} /help lists commands. Use /stats for server info or /ping for latency.`,
    ],
  };
}

export type SettingsSnapshot = Readonly<{
  goodbye: boolean; fsub?: string;
  locks: number; flood?: string; blacklist: number; filters: number;
  approved: number; karma: boolean; rewind?: boolean; reports: boolean; log?: string;
}>;
export function settingsView(snapshot: SettingsSnapshot): View {
  return {
    titleHtml: `${pemoji('⚙')} ${smallCaps('Group settings')}`,
    quote: 'Onboarding and protection in this group.',
    columns: ['SETTING', 'VALUE'],
    rawRows: [
      [`${pemoji('🚪')} ${smallCaps('Goodbye')}`, snapshot.goodbye ? 'On' : 'Off'],
      [`${pemoji('📡')} ${smallCaps('Force-subscribe')}`, snapshot.fsub ? telegramUsername(snapshot.fsub) : 'Off'],
      [`${pemoji('🔐')} ${smallCaps('Locks')}`, String(snapshot.locks)],
      [`${pemoji('🌊')} ${smallCaps('Antiflood')}`, escapeHtml(snapshot.flood ?? 'Off')],
      [`${pemoji('🚫')} ${smallCaps('Blacklist')}`, String(snapshot.blacklist)],
      [`${pemoji('🧲')} ${smallCaps('Filters')}`, String(snapshot.filters)],
      [`${pemoji('✅')} ${smallCaps('Approved')}`, String(snapshot.approved)],
      [`${pemoji('💗')} ${smallCaps('Karma')}`, snapshot.karma ? 'On' : 'Off'],
      [`${pemoji('📅')} ${smallCaps('Rewind')}`, snapshot.rewind ? 'On' : 'Off'],
      [`${pemoji('🚨')} ${smallCaps('Reports')}`, snapshot.reports ? 'On' : 'Off'],
      [`${pemoji('🧾')} ${smallCaps('Report log')}`, escapeHtml(snapshot.log ?? 'Not set')],
    ],
    buttons: [[backButton(), closeButton()]],
  };
}

/** Explains the platform age gate and what this deployment can read. */
export function ageView(status: AgeStatus): View {
  const reported = status.source === 'unknown' ? 'Unknown' : status.required ? 'Required' : 'Not required';
  const featured = status.source === 'operator'
    ? `Operator setting: ${reported.toLowerCase()} (display only)`
    : status.source === 'unknown'
      ? 'Telegram age-verification status is unavailable to this bot'
      : `Telegram reports age verification: ${reported.toLowerCase()}`;
  return {
    titleHtml: `${smallCaps('Age verification')}`,
    iconEmoji: '🔞',
    quote: 'How Telegram gates sensitive media, and what this bot can read.',
    featured,
    columns: ['CHECK', 'VALUE'],
    rawRows: [
      [`${pemoji('📡')} ${smallCaps('Reported status')}`, reported],
      [`${pemoji('🧭')} ${smallCaps('Source')}`, escapeHtml(ageSourceLabel(status))],
      [`${pemoji('🌍')} ${smallCaps('Region')}`, escapeHtml(status.country ?? 'Not reported')],
      [`${pemoji('🎂')} ${smallCaps('Minimum age')}`, status.minAge ? `${status.minAge}+` : 'Not reported'],
      [`${pemoji('🤖')} ${smallCaps('Verify bot')}`,
        status.botUsername ? telegramUsername(status.botUsername) : 'Not reported'],
    ],
    noteLines: [
      `${pemoji('🔐')} ${escapeHtml(status.detail)}`,
      `${pemoji('🖼')} SFW artwork uses a tap-to-reveal spoiler. Revealing it does not verify your age.`,
      `${pemoji('🧩')} PAMPA_AGE_VERIFY changes this notice only, not how Telegram verifies age.`,
    ],
    buttons: [
      ...(status.botUsername
        ? [[{
          label: `${pemoji('🔞')} ${smallCaps('Open verification')}`,
          url: `https://t.me/${status.botUsername}`,
        }]]
        : []),
      [
        { label: `${pemoji('🌸')} ${smallCaps('Try an image drop')}`, callback: 'pampa:waifu:waifu' },
        closeButton(),
      ],
    ],
  };
}

export function formatUptime(ms: number): string {
  const total = Math.floor(ms / 1000);
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  const parts = [days && `${days}d`, hours && `${hours}h`, minutes && `${minutes}m`, seconds && `${seconds}s`]
    .filter(Boolean);
  return parts.join(' ') || '0s';
}

export function pingView(latencyMs: number, uptimeMs: number, rssMb: number): View {
  return {
    titleHtml: `${pemoji('⏱')} ${smallCaps('Pong')}`,
    quote: 'Measured against Telegram itself.',
    columns: ['METRIC', 'VALUE'],
    rawRows: [
      [`${pemoji('⚡')} ${smallCaps('Latency')}`, `${Math.max(1, Math.round(latencyMs))} ms`],
      [`${pemoji('⏳')} ${smallCaps('Uptime')}`, formatUptime(uptimeMs)],
      [`${pemoji('🧠')} ${smallCaps('Memory')}`, `${rssMb} MB`],
    ],
  };
}

export type BotStats = Readonly<{
  chats: number; notes: number; warnings: number; filters: number;
  approvals: number; karma: number; afk: number;
  username?: string; displayName?: string; botId?: number; uptimeMs: number; rssMb: number;
}>;

/** VenomMusic-style stats: server, versions and bot overview sections. */
export function statsView(info: SystemInfo, stats: BotStats): View {
  return {
    titleHtml: `${pemoji('🖥')} ${smallCaps('Bot stats')}`,
    quote: 'Live overview of the bot, database and server.',
    sections: [
      {
        titleHtml: `${pemoji('💻')} ${smallCaps('Server')}`,
        columns: ['METRIC', 'VALUE'],
        rows: [
          [`${pemoji('🛡')} ${smallCaps('Platform')}`, escapeHtml(info.platform)],
          [`${pemoji('🧠')} ${smallCaps('Kernel')}`, escapeHtml(info.kernel)],
          [`${pemoji('🧬')} ${smallCaps('Architecture')}`, escapeHtml(info.arch)],
          [`${pemoji('💾')} ${smallCaps('RAM (used / total)')}`, `${info.ramUsedGiB} / ${info.ramTotalGiB} GiB`],
          [`${pemoji('⚙')} ${smallCaps('Cores (physical / logical)')}`,
            info.coresPhysical === null
              ? `${info.coresLogical} vCPU`
              : `${info.coresPhysical} / ${info.coresLogical}`],
          ...(info.cpuGhz === null ? [] : [[`${pemoji('⏩')} ${smallCaps('CPU')}`, `${info.cpuGhz} GHz`] as [string, string]]),
          [`${pemoji('🌩')} ${smallCaps('Disk (used / total)')}`, `${info.diskUsedGiB} / ${info.diskTotalGiB} GiB`],
        ],
      },
      {
        titleHtml: `${pemoji('🧩')} ${smallCaps('Versions')}`,
        columns: ['COMPONENT', 'VERSION'],
        rows: [
          [`${pemoji('🌐')} ${smallCaps('Node.js')}`, escapeHtml(info.nodeVersion)],
          [`${pemoji('📡')} ${smallCaps('mtcute')}`, escapeHtml(info.mtCuteVersion)],
          ...(stats.displayName && stats.username ? [[`${pemoji('🔗')} ${smallCaps('Username')}`, telegramUsername(stats.username)] as [string, CardCell]] : []),
          [`${pemoji('🤖')} ${smallCaps('Bot')}`, stats.displayName ? botDisplayCell({ id: stats.botId, displayName: stats.displayName, username: stats.username }) : stats.username ? telegramUsername(stats.username) : 'This bot'],
        ],
      },
      {
        titleHtml: `${pemoji('👥')} ${smallCaps('Bot overview')}`,
        columns: ['GROUP DATA', 'COUNT'],
        rows: [
          [`${pemoji('⏳')} ${smallCaps('Uptime')}`, formatUptime(stats.uptimeMs)],
          [`${pemoji('👥')} ${smallCaps('Groups seen')}`, String(stats.chats)],
          [`${pemoji('📔')} ${smallCaps('Notes')}`, String(stats.notes)],
          [`${pemoji('⚠')} ${smallCaps('Warnings')}`, String(stats.warnings)],
          [`${pemoji('🧲')} ${smallCaps('Filters')}`, String(stats.filters)],
          [`${pemoji('✅')} ${smallCaps('Approved')}`, String(stats.approvals)],
          [`${pemoji('💗')} ${smallCaps('Karma entries')}`, String(stats.karma)],
          [`${pemoji('💤')} ${smallCaps('AFK members')}`, String(stats.afk)],
          [`${pemoji('🧠')} ${smallCaps('Process RAM')}`, `${stats.rssMb} MB`],
        ],
      },
    ],
    buttons: [[closeButton()]],
  };
}
