# VenomMusic Next

A separate TypeScript rebuild of VenomMusic for Telegram Voice Chat. Uses **mtcute for MTProto** and **NTgCalls for native audio**. It does not use the HTTP Bot API or a Python playback worker.

Now Playing uses a Telegram-native YouTube thumbnail when available. Its ten text segments stay readable without a custom emoji pack. Local files and Telegram voice notes have no YouTube thumbnail.

Music command replies show the current player state, queue counts or vote totals as appropriate. Command cards reply to the requesting message so later edits retain the same reply. If it has already disappeared, the bot can use a recent real message from the same chat and topic; it does not silently post a standalone replacement. There are no temporary or delete-and-resend anchors. For music commands that reply to an existing message in a non-forum group, optional cleanup can remove the command only after the card retains a confirmed reply to that original message. Set `VM_CLEAN_COMMANDS=0` to always keep the command itself. Group Tools keeps short results in matching rich cards and retains native media, sticker and file outputs where the command calls for them.

Cards use small-cap UI labels while keeping usernames, links, commands, track titles and original content unmodified. YouTube tracks are linked by their validated video ID throughout the playback, queue, search and lyrics cards. Local or Telegram audio does not get a fabricated video link.

For playback logging, the owner can use `/logger enable` or `/logger disable`, or tap Enable/Disable on `/logger`. This is separate from startup and group-report logging and remains off until enabled. It needs the configured private `VM_LOGGER_CHAT_ID` (or `LOGGER_ID`) with no public username or linked discussion. Playback event cards automatically include the verified source group name and ID, clickable public track titles, spoiler thumbnails for YouTube, timing, queue and playback outcomes. Live logger timestamps use Telegram’s native day/date/time format in centered quotes; plain-text and exported timestamps use IST. If the group cannot be verified, the card shows its per-boot reference instead. Across chats, the logger never includes invite links, member identities, message contents or Telegram attachment names.

## Where commands work

- **Groups:** playback and group tools. Works in all supported groups where the bot is a member. For `/play`, start a Voice Chat and make sure the assistant is a member and can speak. Moderation still requires the relevant Telegram permissions and a named admin.
- **DM:** search or preview with `/search`, `/play <name>`, or `/playlist`; open Music Help, Group Tools or status. DM previews never join or change another group's Voice Chat.
- **Broadcast channels:** read-only search/playlist previews, help and status if the bot can see and post in the channel. Playback, group moderation, and owner updates are not executed as channel posts.

Set `VM_LOGGER_CHAT_ID` (or existing `LOGGER_ID`) to the negative ID of a group/channel where the bot can post. The startup card and bot **added, left, or removed** cards use that exact destination. Private chat names, IDs, invite links and user details are not forwarded. Test by adding and removing the bot in a separate test group. Use a real group Voice Chat for playback testing.

## Music + group tools

Open `/start` and choose **Music Help** or **Group Tools**. Use `/help` for music or `/grouphelp` for PampaRobot features (`/grouphelp ban`, `/grouphelp sticker`). Both use the same local premium emoji catalogue, `VM_SMART_EMOJI_FILE`.

| Group tools | Examples |
| --- | --- |
| Moderation, Undo, and protection | `/ban`, `/mute`, `/warn`, `/purge`, `/fixgroup`, locks, antiflood, `/filter`, `/stop <name>` (also `/stopfilter`), force-subscribe |
| Group setup and community | `/groupsettings`, `/rules`, notes, AFK, karma, FAQs, Rewind, goodbye, reports and `/setlog` |
| Profiles and cards | `/info`, `/chatinfo`, `/adminlist`, `/moment`, anime, Pokédex and SFW art |
| Stickers and emoji | `/kang`, `/packkang`, `/emojikang`, `/emojipackkang`, `/convert`, `/reverse` |
| Diagnostics | `/stats`; owner-only `/logs file` in a private chat |

`/settings` is for music; `/groupsettings` is for group tools. Admin rights must be granted to **the Next bot**, not the playback assistant. Settings, notes, filters and packs start under Next's state and Telegram identity; the standalone PampaRobot data, session, permissions and log links are not moved. Use the Next updater only. [Full coverage and test checklist](docs/coverage.md#pampa-group-tools).

Use **`/end`** to stop music and clear its queue. **`/stop <keyword>`** is for group filters, as is `/stopfilter <keyword>`. Other music shortcuts include `/next` (skip), `/np` (Now Playing), `/q` (queue), `/unpause`, `/repeat`, and `/lyricsget`. Open `/help <command>` (for example `/help end` or `/help np`) for syntax, permissions, copyable examples, and limitations. `/help ban` jumps to group moderation; `/grouphelp` opens the full group directory. They keep the same permissions and never control a different chat.

## Test build

| Command | What it does |
| --- | --- |
| `/play <song or YouTube link>` | Resolves a track or adds it to the group queue. |
| `/play sample` | Plays the operator's local test file without an external media API. |
| `/search <song>` | Gives up to five tracks; the requester can tap a numbered button. |
| `/play` as a reply | Queues an accessible Telegram audio file or voice note (up to 64 MiB / 12 minutes). |
| `/vplay <song or YouTube link>` | Prepares a short audio/video clip (up to 3 minutes) for the same Voice Chat. |
| `/playlist <YouTube playlist>` | Queues up to 15 playable tracks from the first page. |
| `/now`, `/queue` | Shows an MTProto rich player card or the next ten tracks. |
| `/pause`, `/resume`, `/skip`, `/end` | Current requester or group admins; the same controls appear as rich buttons. |
| `/loop off\|track\|queue` | Sets the loop mode. Manual Skip always moves on. |
| `/shuffle`, `/remove <position>`, `/clearqueue` | Changes queued tracks without replacing the current track. |
| `/seek <seconds or m:ss>`, `/reconnect` | Restarts a track at the requested or saved offset. Reconnect is opt-in, not a retry loop. |
| `/voteskip` | Three unique verified members can vote to skip the current track. |
| `/settings`, `/playmode open\|admins` | Group admins can restrict new play requests. The setting persists per group. |
| `/lyrics` | Shows an available lyric response from the existing API. |
| `/help` | Shows the full command card. |

Each group has an independent, bounded queue. The player advances after a confirmed track-end event. On a connection failure it preserves the interrupted track, its position, and queued tracks in memory. An admin or the track requester may reconnect or skip.

Spotify, Apple Music and SoundCloud track links use public catalogue endpoints. JioSaavn and legacy Resso track links use public page metadata when available. These links open **YouTube match picks**; they do not directly stream from those services or automatically choose a substitute. The requester must pick a match. Redirect-only, private, DRM-protected, and catalogue playlist links are not bypassed or silently substituted. YouTube and Telegram are the playback sources.

## Layout

```text
src/
  bot/                Wiring, startup and Telegram handlers
  config/             Local configuration
  modules/music/      Music command and permission policy
  modules/lyrics/     Lyrics command
  modules/settings/   Persistent per-group request policy
  playback/           Playback state, queue and generation guards
  voice/              mtcute ↔ NTgCalls bridge
  media/              Existing API adapter and bounded FFmpeg preparation
    platforms/        Telegram media and public catalogue adapters
  ui/                 Rich cards, tables, quotes and buttons
  tools/              Local assistant login
```

## Start on an isolated Linux test host

Install Node.js 24 and FFmpeg. Use a separate test bot and an account you control for the playback assistant. Do not copy either production session.

```sh
npm ci
npm test
npm run smoke:native
cp .env.example .env
chmod 600 .env
# Edit .env locally before the next steps.
npm run assistant:login
npm start
```

Fill in the Telegram application API ID/hash and the Next bot token. For testing, add the separate test bot only to your test chats. Add the test bot and test assistant to the test group **before** login so the account can resolve the group. Start a Voice Chat manually and allow the assistant to speak. Do not paste login codes, credentials or session files into chat.

For the first check, point `VM_TEST_AUDIO` at a local audio file and try `/play sample`. For search/playlists/lyrics, configure the existing Venom media API URL and optional key. If only testing local media, clear the API URL. See [the live verification checklist](docs/voice-test.md).

All supported groups where the bot is a member can use commands. `/start`, `/help`, `/ping` and `/status` also work in DMs. Telegram Voice Chat playback still requires the assistant to be a group member. Queue state is in memory; play mode uses local SQLite. This is not a drop-in production replacement. See the [migration coverage list](docs/coverage.md). No production rollout is performed by this repo.

## Owner-only updates

On the isolated systemd deployment, the owner can run `/update` and `/updatestatus` in DM or an allowed test group. Install the [Next-only systemd updater](docs/update.md) once. The bot has no sudo or Git credentials, refuses updates during playback, and never restarts original VenomMusic. Enable the optional automatic checker to update only while idle.

## Premium emoji catalogue

Point `VM_SMART_EMOJI_FILE` at the same JSON format used by PampaRobot, e.g. `{"🎧":{"ids":["5170245200409644210"]}}`. Reuse a local copy readable by the Next bot user; do not commit the catalogue or put it into an image. The Next systemd service uses `ProtectHome=yes`, so use a Next-owned location outside `/home`, e.g. `/var/lib/venommusic-next/smart_emoji_db.json`. If unspecified, the bot also checks for a local `smart_emoji_db.json` in its working directory.

Titles, table fields and buttons prefer matching catalogue icons, then a nearby icon, then an optional manual ID or catalogue fallback. If the catalogue is absent or Telegram rejects a custom emoji, the bot can still send its cards with standard emoji. Telegram permissions and rendering still need a live check.

## Mixtape and Blindbeat

- **`/mixtape [name]`**: a group admin can publish up to 12 distinct public YouTube tracks that actually started in that group over the last 24 hours, including across restarts. The bot records history from this version onward; older in-memory history cannot be recovered. Save the code or share the card. `/mixtape <code>` opens it in DM or in another group; a verified admin in the destination group can tap **Play This Mix** from their preview. Codes expire after seven days. Unavailable tracks are skipped rather than replaced. Shared mixes contain public track metadata and the chosen name, not group names, IDs, requesters, or Telegram audio.
- **`/blindbeat [theme]`**: a group admin starts a seven-second music quiz in an idle Voice Chat. After the assistant’s clip finishes, group members guess with four buttons. A failed join, muted assistant or incomplete clip shows a reason instead of revealing the song. The reveal offers **Play Full Track**, subject to that group’s normal playback request settings. The clip does not enter or interrupt the queue.

Both features require the configured media API for playback. Blindbeat also needs an online playback assistant that can speak in the group’s Voice Chat.

## Welcome card

`/start` greets the requester by name and introduces the running bot. Its Owner, Support Channel and Support Group buttons use the original VenomMusic public links by default. Override them with `VM_OWNER_PROFILE`, `VM_SUPPORT_CHANNEL` and `VM_SUPPORT_GROUP` using public Telegram handles or `https://t.me/<handle>` links. Repo points to the original public VenomMusic, not this private migration.

## Command artwork

Music and Group Tools cards share the existing PampaRobot SFW gallery. New cards and callback edits use a native Telegram spoiler photo when available. Track thumbnails, profile photos and explicitly returned media take precedence. The gallery is cached, media preparation has a fifteen-second limit, and cards still work without artwork if the service is unavailable. System startup announcements and diagnostic file attachments keep their existing formats.

## DM start logger

With a verified private logger configured, each incoming DM `/start` creates a card, including repeat starts. It lists the Telegram name, username, ID, Premium status, available app language, whether an argument was supplied, and the event time. It never includes the argument itself, phone, bio, or message contents. If Telegram exposes an avatar separately set with **Set Public Photo**, the bot automatically attaches its photo or supported video as a spoiler in a reply to the log. It never copies a normal or private avatar merely because the bot can see it. No media is sent when public visibility cannot be verified. Set `VM_START_LOGGER=0` to disable DM start reporting and sharing.

## Startup logger and troubleshooting

Set `VM_LOGGER_CHAT_ID` to the **same existing negative logger ID**, or leave it unset and reuse your existing `LOGGER_ID` variable in Next's config. The startup card reports the bot and assistant separately. An assistant login failure no longer blocks help or status. Give the Next bot access to that logger; if it cannot resolve a private logger yet, send one ordinary message in that chat so the bot learns its peer.

For playback, the native engine runs in a supervised Node child. Its exit or timeout fails only that playback attempt. Use `/ping` to distinguish bot uptime from assistant readiness. If the previous build is unresponsive, see [manual Next-only recovery](docs/update.md#recover-when-the-bot-cannot-answer).
