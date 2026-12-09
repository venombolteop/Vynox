import { canonicalMusicCommand, type MusicCommand } from '../modules/music/access.js';
import type { Icon } from './emoji.js';

export type HelpTopic = 'play' | 'queue' | 'control' | 'sources' | 'settings' | 'owner';
type HelpCommand = MusicCommand | 'update' | 'updatestatus' | 'logger';
export type DetailPage = `cmd_${HelpCommand}`;
export type CommandGuide = Readonly<{
  topic: HelpTopic; title: string; icon: Icon; syntax: string; where: string; permissions: string;
  what: string; examples: readonly (readonly [command: string, usage: string])[]; notes: readonly string[];
}>;
const voice = 'Group playback session';
const controllers = 'Current track requester or verified group admin';
const request = 'Group members in Open mode; only verified admins in Admins mode';
const previews = 'Group Voice Chat; DM and channel preview only';
const open = 'Anyone who can message the bot in that chat';
const guide = (topic: HelpTopic, title: string, icon: Icon, syntax: string, where: string, permissions: string,
  what: string, examples: CommandGuide['examples'], ...notes: string[]): CommandGuide =>
  ({ topic, title, icon, syntax, where, permissions, what, examples, notes });

export const guides: Record<HelpCommand, CommandGuide> = {
  start: guide('settings', 'Start here', 'HOME', '/start', 'DM or supported group', open,
    'Introduces the bot and opens Help, status, support links and the group invite button in DM.',
    [['/start', 'Open the main menu and check whether the assistant is online.']],
    'Add both the bot and the playback assistant before trying music.'),
  help: guide('settings', 'Find command help', 'HELP', '/help [command or topic]', 'DM, group or channel', open,
    'Opens the music guide or jumps directly to a command’s syntax and examples.',
    [['/help end', 'See exactly what stopping playback clears.'], ['/help ban', 'Jump to the group moderation guide.']],
    'Use /grouphelp for the complete group tools directory. Channel help has no interactive controls.'),
  ping: guide('settings', 'Check bot response', 'OK', '/ping', 'DM, group or channel', open,
    'Checks whether the bot responds and reports the playback assistant’s status.',
    [['/ping', 'If the bot responds but the assistant is offline, music cannot start.']],
    'Use /status for media and queue information.'),
  status: guide('settings', 'Music status', 'STATUS', '/status', 'DM, group or channel', open,
    'Shows bot, assistant and media source status; in groups it also shows the current player state.',
    [['/status', 'Check this group for playing, paused, interrupted or idle state.']],
    'DM and channel status do not reveal another group’s queue.'),
  play: guide('play', 'Play audio', 'PLAY', '/play <song or link> · /play as a reply', previews, request,
    'Starts audio if the player is idle, or adds it to this group’s queue.',
    [['/play Dil Shreya', 'Search for a song by name.'], ['/play', 'Reply to an accessible Telegram audio file or voice note.']],
    'Open Voice Chat and make sure the assistant has joined the group and can speak.',
    'Telegram audio must be 64 MiB or less and up to 12 minutes. Protected or disappearing audio is not copied.',
    'Spotify, Apple Music and other supported catalogue links suggest YouTube matches; they are not direct streams.'),
  vplay: guide('play', 'Play a video', 'PLAY', '/vplay <YouTube link or search>', previews, request,
    'Plays a short on-demand YouTube clip in the current group Voice Chat.',
    [['/vplay <YouTube link>', 'Replace the placeholder with a link to a clip up to three minutes.']],
    'Live streams are not supported here. The assistant must be online and able to speak.'),
  search: guide('play', 'Find a track', 'SEARCH', '/search <song or supported link>', 'DM, group or channel', open,
    'Lists up to five matches. In a group, the person who searched can pick a result to queue it.',
    [['/search Dil Shreya', 'Choose the right version from the results.']],
    'The selection expires after two minutes. DM and channel results are preview links only.',
    'Admin play mode can block queueing, even when search itself is available.'),
  playlist: guide('play', 'Play a YouTube playlist', 'QUEUE', '/playlist <YouTube playlist link or ID>', previews, request,
    'Previews or queues up to 15 playable tracks from the first page.',
    [['/playlist <YouTube playlist link>', 'Replace the placeholder with a playlist link that contains a list ID.']],
    'A batch that exceeds the queue limit does not partly enqueue. This is not a saved personal playlist manager.'),
  mixtape: guide('queue', 'Share a mixtape', 'QUEUE', '/mixtape [name or share code]', 'Group; DM previews a share code',
    'Group admins publish listening history and replay mixes in their own group',
    'Makes a shareable setlist from recent public tracks played in this Voice Chat. No private group or requester details are copied.',
    [['/mixtape Late Night Drive', 'Publish a shareable setlist with that name.'], ['/mixtape <share code>', 'Preview a shared setlist; an admin can tap Play This Mix.']],
    'Unavailable tracks are skipped on replay. The bot does not replace a track with a different video.'),
  blindbeat: guide('play', 'Guess the song', 'MUSIC', '/blindbeat [genre or search]', 'Idle group Voice Chat',
    'Group admins start a round; current members can guess',
    'Plays a seven-second mystery clip and gives four song choices. A reveal shows the track and offers full playback.',
    [['/blindbeat', 'Start a round with the default search.'], ['/blindbeat Bollywood', 'Start a round with that theme.']],
    'The clip will not interrupt or replace an existing queue. The playback assistant must be online and able to speak.'),
  queue: guide('queue', 'See the queue', 'QUEUE', '/queue', voice, open,
    'Shows the current track and the next ten upcoming tracks.',
    [['/q', 'Short form of /queue. Check the position before removing a track.']],
    'Queue positions refer to upcoming tracks, not the current one. The list can change when a track finishes.'),
  now: guide('queue', 'Now Playing', 'MUSIC', '/now', voice, open,
    'Opens a live card with the track, requester, progress, next item and playback controls.',
    [['/np', 'Open Now Playing in this group.']],
    'YouTube covers appear when available. A missing thumbnail does not stop playback.',
    'The control buttons check the current track and permissions before acting.'),
  loop: guide('queue', 'Repeat tracks', 'UPDATE', '/loop off | track | queue', voice, controllers,
    'Repeats the current track or cycles finished tracks to the end of the queue.',
    [['/loop track', 'Repeat the current track.'], ['/loop queue', 'Cycle tracks in order.'], ['/loop off', 'Return to normal playback.']],
    'A manual skip does not repeat the track being skipped.'),
  shuffle: guide('queue', 'Shuffle upcoming tracks', 'QUEUE', '/shuffle', voice, controllers,
    'Changes the order of upcoming tracks without interrupting the current one.',
    [['/shuffle', 'Mix the current queue, then check the new order with /queue.']],
    'Loop and current playback are left unchanged.'),
  remove: guide('queue', 'Remove one queued track', 'QUEUE', '/remove <position>', voice, controllers,
    'Removes one upcoming track by its current queue position.',
    [['/remove 2', 'Remove the second upcoming track shown in /queue.']],
    'This does not stop the current track. Recheck /queue if the order changed.'),
  clearqueue: guide('queue', 'Clear upcoming tracks', 'QUEUE', '/clearqueue', voice, controllers,
    'Clears queued tracks but lets the current track finish.',
    [['/clearqueue', 'Remove only the upcoming tracks.']],
    'Use /end instead if you also want to stop the current track.'),
  pause: guide('control', 'Pause playback', 'PAUSE', '/pause', voice, controllers,
    'Pauses the current track without dropping it or changing the queue.',
    [['/pause', 'Pause now; use /resume to continue.']],
    'A paused track still occupies the current playback slot.'),
  resume: guide('control', 'Resume playback', 'PLAY', '/resume', voice, controllers,
    'Continues a paused stream from its last position.',
    [['/resume', 'Use after /pause. /unpause is a shortcut.']],
    'If playback is interrupted rather than paused, use /reconnect.'),
  skip: guide('control', 'Skip a track', 'SKIP', '/skip', voice, controllers,
    'Moves past the current or interrupted track, then tries the next queued item.',
    [['/next', 'Skip one track. The rest of the queue stays in place.']],
    'Use /voteskip if you are a member without direct controls.'),
  end: guide('control', 'End music playback', 'STOP', '/end', voice, controllers,
    'Stops music in this group and clears its queue. It does not end the group’s Voice Chat for other participants.',
    [['/end', 'Stop the current or interrupted music session and clear queued tracks.']],
    'This clears the group’s music queue. For queue-only cleanup use /clearqueue.',
    '/stop <keyword> belongs to group filters, not music.'),
  seek: guide('control', 'Jump to a position', 'CLOCK', '/seek <seconds or m:ss>', voice, controllers,
    'Restarts the current track at an absolute position without changing the queue.',
    [['/seek 45', 'Jump to 45 seconds.'], ['/seek 1:30', 'Jump to one minute, 30 seconds.']],
    'The position must be before the track ends. Seeking needs a known track duration.'),
  voteskip: guide('control', 'Vote to skip', 'VOTES', '/voteskip', voice, 'Verified current group members',
    'Three different members must vote on the same track to skip it.',
    [['/voteskip', 'Cast your vote. Repeating it does not add another vote.']],
    'Votes reset when the track changes.'),
  reconnect: guide('control', 'Recover interrupted playback', 'UPDATE', '/reconnect', voice, controllers,
    'Retries the interrupted track from its saved position and keeps the pending queue.',
    [['/reconnect', 'Try after reopening Voice Chat or restoring the assistant’s access.']],
    'This does not join the assistant to the group automatically. Make sure it is already a member.'),
  lyrics: guide('sources', 'Find lyrics', 'LYRICS', '/lyrics', voice, open,
    'Looks up text lyrics for the track currently playing from the media provider.',
    [['/lyricsget', 'Read available lyrics for the current song.']],
    'It can return no result for local files, voice notes, or tracks without lyrics.',
    'Shows text, not synced karaoke.'),
  settings: guide('settings', 'Music settings', 'SETTINGS', '/settings', 'Group', open,
    'Shows who may start or queue music in this group.',
    [['/settings', 'Check whether music requests are open to members or admin-only.']],
    'Use /groupsettings for group moderation, not playback.'),
  playmode: guide('settings', 'Set who can request music', 'GROUP', '/playmode [open | admins]', 'Group',
    'Anyone can view; only a verified group admin can change it.',
    'Changes the request policy for this group only.',
    [['/playmode admins', 'Restrict new play requests to admins.'], ['/playmode open', 'Let group members queue music again.']],
    'The selected mode is saved across restarts. Search and read-only player commands stay available.'),
  logger: guide('owner', 'Playback logger', 'SETTINGS', '/logger [enable | disable]', 'Owner DM or supported group',
    'Configured numeric bot owner only',
    'Opens the playback logger control card and can enable or disable logging.',
    [['/logger enable', 'Enable playback event cards in the configured private logger.'], ['/logger disable', 'Stop sending playback events.']],
    'The card has Enable and Disable buttons. Playback timings and outcomes go to the private logger. Requester and Telegram track names stay in their own chat. Startup and group-report logging are separate.'),
  update: guide('owner', 'Update this Next instance', 'UPDATE', '/update', 'Owner DM or supported group',
    'Configured numeric bot owner only', 'Queues the configured systemd updater for the private main branch when the bot is idle.',
    [['/update', 'Queue an update with no arguments. Then check /updatestatus.']],
    'Active, queued or interrupted playback blocks the update. Use /end only if you mean to clear the queue.',
    'This never changes the original VenomMusic service.'),
  updatestatus: guide('owner', 'Check deployment status', 'STATUS', '/updatestatus', 'Owner DM or supported group',
    'Configured numeric bot owner only', 'Shows whether the last update was queued, building, ready, failed or rolled back.',
    [['/updatestatus', 'Run in DM to include the running build when available.']],
    'The build identifier is not posted in group reports.'),
};

export function isHelpCommand(value: string): value is HelpCommand {
  return Object.hasOwn(guides, value);
}
export function detailCommand(page: string) {
  const value = page.startsWith('cmd_') ? page.slice(4) : '';
  return isHelpCommand(value) ? value : undefined;
}
export function requestedDetail(value: string, owner: boolean): DetailPage | undefined {
  const input = value.trim().replace(/^\//, '').toLowerCase();
  const word = canonicalMusicCommand(input) ?? input;
  return isHelpCommand(word) && (guides[word].topic !== 'owner' || owner) ? `cmd_${word}` : undefined;
}
