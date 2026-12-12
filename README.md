<p align="center">
  <img src="docs/assets/venommusic-next.svg" width="960" alt="VenomMusic Next — Music for Telegram Voice Chat">
</p>

<h1 align="center">VenomMusic Next</h1>

<p align="center"><strong>Run the soundtrack and the group from the same Telegram bot.</strong></p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#music-commands">Commands</a> ·
  <a href="#group-tools">Group tools</a> ·
  <a href="#deployment-and-updates">Deploy</a> ·
  <a href="#architecture">Architecture</a>
</p>

<p align="center"><code>Node.js 24</code> · <code>TypeScript</code> · <code>MTProto / mtcute</code> · <code>NTgCalls</code> · <code>FFmpeg</code></p>

A TypeScript rebuild of [VenomMusic](https://github.com/venombolteop/VenomMusic) with PampaRobot group tools built in. The bot handles commands and rich cards over MTProto; a separate Telegram account joins the call and plays the audio. No HTTP Bot API or Python playback worker.

## What makes Next different

| 🎧 Live player | 🎶 Music for the group | 🛡️ Group tools |
| --- | --- | --- |
| Queue, seek or loop without the assistant leaving and rejoining a healthy call. | Turn recent plays into a **Mixtape**, or guess a seven-second clip in **Blindbeat**. | Moderate, share notes and filters, and manage sticker or custom emoji packs without another bot. |
| **Try:** `/play Mann Mera` → `/queue` → `/seek 0:45` | **Try:** `/mixtape Friday Night` or `/blindbeat Bollywood` | **Try:** `/grouphelp` |

The player card keeps the song title linked inside the table, covers hidden behind a native spoiler, and playback progress on its own button. [See how the Telegram UI works →](#telegram-ui)

## Quick start

**You need:** Linux, Node.js 24, FFmpeg (including FFprobe), Git and access to this private repo. On Telegram, bring an application API ID/hash, a BotFather test token, and a separate user account for the playback assistant.

> [!IMPORTANT]
> Start in a private test group and use dedicated credentials. The bot token handles commands; it does not replace the assistant account.

```sh
git clone https://github.com/venombolteop/VenomMusic-Next.git
cd VenomMusic-Next
npm ci
npm test
npm run smoke:native
cp -n .env.example .env
chmod 600 .env
```

1. Edit `.env` on the host. Set `VM_API_ID`, `VM_API_HASH` and `VM_BOT_TOKEN`. Point `VM_TEST_AUDIO` at an absolute path to a local audio file. Clear `VM_MEDIA_URL` if you are testing without the media service.
2. Add the bot and assistant to your private test group. Start a Voice Chat manually and make sure the assistant can speak.
3. Authorize the assistant in your local terminal, then start the bot:

   ```sh
   npm run assistant:login
   npm start
   ```

4. Try `/ping` in Telegram, then `/play sample` in the test group. Join the call from another account to confirm the audio is audible. See the [live test checklist](docs/voice-test.md) before deploying over an existing service.

### Optional: assistant mtcute string session

By default, `npm run assistant:login` authorizes the assistant into
`assistant.session` under the state directory. To use an existing **mtcute
string session** instead:

1. Export a session for a dedicated user account you control with [mtcute's local
   session export](https://mtcute.dev/guide/topics/storage#session-strings).
   Don't use a bot token, a Pyrogram/Telethon string, or your personal account.
2. Save the single-line string to a regular file outside the checkout. Make
   the file readable only by the service user (`chmod 600` and appropriate
   ownership). Keep the file and its contents out of Git, logs, and chat.
3. Set `VM_ASSISTANT_SESSION_FILE=/absolute/path/to/assistant-string.txt` in the
   deployment environment. In Docker, mount the file read-only and use its
   container path. Start Next directly; skip `npm run assistant:login`.
4. Check `/ping` for assistant readiness, then try playback in a private test
   group.

Project companion: [@stringapp](https://t.me/stringapp) lists an mtcute generator.
Use the local export above to keep your login credentials on your own device.

The bot token still authorizes the bot separately. In string mode, the assistant
imports into memory; it never replaces the existing `assistant.session`. If the
configured string is invalid or revoked, the assistant stays offline rather
than silently connecting as another account. Unset the option and restart to
return to the existing SQLite session. A string is an account credential:
never enter OTPs, 2FA passwords, or session strings into a Telegram bot.

### Configuration

<details>
<summary>Environment variables and what they control</summary>

See [`.env.example`](.env.example) for the full template. Keep tokens, login codes, sessions, media keys and SQLite state off Git and out of chat.

| Setting | When to use it |
| --- | --- |
| `VM_API_ID`, `VM_API_HASH`, `VM_BOT_TOKEN` | Required for the Next bot and assistant setup. |
| `VM_ASSISTANT_SESSION_FILE` | Optional absolute path to a private mtcute string-session file. Leave unset to use the default SQLite assistant login. |
| `VM_MEDIA_MODE` | `auto` (configured API first, installed yt-dlp on outages or when no API is configured), `api` (API only), or `local` (yt-dlp first). See [standalone YouTube setup](docs/local-youtube.md). |
| `VM_MEDIA_URL`, `VM_MEDIA_KEY` | Optional [Venom media API](https://github.com/venombolteop/venom-media-api) for search, playback, playlists and lyrics. HTTP is loopback-only; other hosts require HTTPS. |
| `VM_STATE_DIR` | Persistent state directory. Standalone YouTube tools, quality settings and optional credentials live in its private `youtube/` subdirectory. |
| `VM_TEST_AUDIO`, `VM_FFMPEG` | Local smoke-test file and FFmpeg executable path. |
| `VM_MAX_ACTIVE_GROUPS` | Simultaneous Voice Chat sessions, default `4`. `0` removes the configurable cap. |
| `VM_IDLE_LEAVE_SECONDS` | Keep the Voice Chat session available after the queue empties, default `60`. Range: `0`–`600` seconds; `0` leaves immediately. |
| `VM_LOG_LEVEL` | Level for structured host diagnostics: `debug`, `info` (default), `warn`, or `error`. Use `debug` to see successful native-worker handshake checks. |
| `VM_NTGCALLS_LOG` | Native worker verbosity: `DEBUG`, `INFO`, `WARNING`, `ERROR` (default), or `SILENT`. Native stderr is redacted in host logs; use both log levels to enable native debug output. |
| `VM_SMART_EMOJI_FILE`, `VM_CLEAN_COMMANDS` | Local PampaRobot-format emoji catalogue; set cleanup to `0` to keep every command message. |
| `VM_LOGGER_CHAT_ID` (or `LOGGER_ID`), `VM_START_LOGGER` | Explicit logger group/channel; set the second variable to `0` to turn off DM start logging. |
| `VM_OWNER_PROFILE`, `VM_SUPPORT_CHANNEL`, `VM_SUPPORT_GROUP` | Override the public Telegram links on `/start`. |
| `VM_OWNER_ID`, `VM_ENABLE_UPDATES`, `VM_AUTO_UPDATE` | Owner identity and opt-in systemd updates. The systemd backend must be installed first. |

</details>

## Music commands

Start with `/help`, or open an exact guide such as `/help seek`. The bot works across supported groups it has joined; there is no chat-ID allowlist. In **DMs**, `/search`, `/play <query>` and `/playlist` are previews and never change a group call. In **broadcast channels**, supported help, status and search/playlist previews are read-only and require the bot to receive and post messages there.

| I want to… | Command |
| --- | --- |
| Play a song | `/play <title or YouTube link>`; reply with `/play` to accessible Telegram audio or a voice note (up to 64 MiB / 12 minutes). |
| Pick a search result | `/search <title>`, then tap a numbered choice. |
| Add a YouTube playlist | `/playlist <link>` queues up to 15 playable tracks from the first page. |
| Play a short video | `/vplay <title or YouTube link>`; up to 3 minutes at up to 1080p, 15 fps. Lower resolutions are accepted without upscaling. |
| See what’s playing | `/now` or `/np`; `/queue` or `/q`. |
| Control the current track | `/pause`, `/resume` (`/unpause`), `/skip` (`/next`), `/seek 0:45`, `/end`. These controls are for the requester or eligible admins. |
| Manage the queue | `/loop track`, `/loop queue`, `/loop off`, `/shuffle`, `/remove <position>`, `/clearqueue`. Manual Skip advances even when loop is on. |
| Vote to skip | `/voteskip`; three distinct verified members can skip the current track. |
| Resume an interrupted track | `/reconnect`; Next retains the interrupted track and its position in memory rather than repeatedly rejoining. |
| Look up lyrics or restrict requests | `/lyrics` (`/lyricsget`), `/settings`, `/playmode open` or `/playmode admins`. |

**Sources:** YouTube playback uses either the configured media API or local yt-dlp; eligible Telegram audio is read from the original chat. Spotify, Apple Music, SoundCloud, JioSaavn and legacy Resso single-track links are resolved to **YouTube match choices**, not direct streams. The requester picks a match. Live broadcasts, private media and external catalogue playlists are not supported. Local mode supports public YouTube playlists; lyrics still need the media API.

Catalogue matching uses title, artist and duration where available; covers and remixes rank lower unless requested. Run `npm run setup:youtube:full` for the full local stack. See the [local YouTube guide](docs/local-youtube.md) for prerequisites and component-only setup.

### Mixtape and Blindbeat

| Feature | Try this |
| --- | --- |
| **Mixtape** | A group admin runs `/mixtape Friday Night` to publish up to 12 distinct public YouTube tracks that actually started in the group in the past 24 hours. Recent history survives restarts. Open `/mixtape <code>` in DM or another group; a verified admin there can play it. Codes expire after seven days. Shared mixes contain no group IDs, requesters or Telegram uploads. |
| **Blindbeat** | An admin starts `/blindbeat Bollywood` in an idle Voice Chat. The assistant plays seven seconds, then members pick one of four answers. The winning reveal offers **Play Full Track** subject to group permissions. A failed or incomplete clip doesn’t reveal the answer. Quiz clips never enter the music queue. |

Live queues and interrupted tracks are **in memory**. Group play mode, Mixtape history and group-tool settings use local persistent state.

## Group tools

Open `/grouphelp` for the full directory, or use `/grouphelp ban` or `/grouphelp sticker` to jump to a topic. Grant required moderation rights to the **Next bot**, not to the playback assistant.

| Category | Examples |
| --- | --- |
| **Moderation** | `/ban`, `/mute`, `/warn`, `/purge`, `/fixgroup`, Undo where supported; `/dban` and `/dmute` moderate a replied user and delete the original message when confirmed. |
| **Protection** | Locks, antiflood, blacklist, force-subscribe, reports and `/setlog`. |
| **Community** | `/groupsettings`, `/rules`, notes, text/media filters, AFK, karma, FAQ packs, Rewind and goodbye. |
| **Profiles and media** | `/info`, `/chatinfo`, `/adminlist`, `/moment`, anime, Pokédex and SFW art. |
| **Stickers and custom emoji** | `/kang`, `/packkang`, `/emojikang`, `/emojipackkang`, `/convert`, `/reverse`. |
| **Diagnostics** | `/stats`, plus the owner-only `/logs file` in a private chat. |

> **Different commands on purpose:** `/end` ends music and clears the queue. `/stop <keyword>` and `/stopfilter <keyword>` remove a group filter. `/settings` is for music; `/groupsettings` is for group tools.

Next does not import the standalone PampaRobot database, permissions, sessions or report destinations. See [migration coverage](docs/coverage.md#pampa-group-tools).

## Telegram UI

- **Now Playing:** the linked title sits inside the table. A dedicated button shows the ten-segment playback bar and elapsed/total time. YouTube cover art is a native spoiler when available. Local audio and voice notes don’t get a fabricated YouTube link or thumbnail.
- **Bot identity:** Welcome, Now Playing and group stats use the signed-in Telegram bot’s display name. Other group-tool labels describe their feature, not the original project.
- **Command cards:** small-cap labels, centered italic quotes, tables and rich buttons leave song titles, usernames and links unchanged. Cards edit in place and keep their reply attachment. If the original has disappeared, Next can use a recent real message in the same chat and topic; it doesn’t post a standalone replacement or delete and resend the card. Optional command cleanup only runs in non-forum groups after Telegram confirms the reply to a separate message: the original replied-to message or a recent stable message in the same group. With no safe alternative or no delete permission, the command stays.
- **Artwork and emoji:** a 15-second preparation limit for the shared SFW gallery keeps missing images from blocking usable cards. Configure a readable local PampaRobot-format JSON catalogue, for example `{"🎧":{"ids":["5170245200409644210"]}}`. Next can also read `smart_emoji_db.json` from its working directory. Use a path outside `/home` for the managed systemd service, such as `/var/lib/venommusic-next/smart_emoji_db.json`. If an icon is unavailable or rejected, the card can use standard emoji.
- **Welcome:** `/start` greets the requester and introduces the bot, with Help, Owner, Support and Repo buttons. The Repo button points to the original public VenomMusic.

## Deployment and updates

| Your setup | Use this path |
| --- | --- |
| Throwaway test host | Follow [Quick start](#quick-start); no systemd updater needed. |
| Docker on Linux (amd64 or arm64) | Use the [Docker setup](#docker) with a state volume and separate temp media storage. |
| First managed Next deployment | Follow the [one-time Next test VPS setup](docs/update.md#one-time-setup-on-the-next-test-vps). |
| Existing Next service using Ubuntu/NVM | Follow the [standalone migration](docs/update.md#migrate-the-existing-ubuntunvm-vps-once), not the first-deployment instructions. |
| Bot cannot answer | Use [Next-only recovery](docs/update.md#recover-when-the-bot-cannot-answer); don’t reset the working tree or restart the original bot. |

After setup, the owner can use `/update` and `/updatestatus`. Check the exact running revision in the bot’s DM. The updater builds and tests before promoting, waits for Telegram readiness, and rolls back if the new release cannot start. Active, queued or interrupted playback blocks updates. The [optional timer](docs/update.md#enable-automatic-checks) checks private `main` and requests an update only when idle. The bot process does not need sudo or a GitHub deploy key.

### Docker

The image bundles the same checksum-pinned yt-dlp release as the Linux installer
and uses its existing Node 24 runtime for YouTube extraction. You don't need to
install a second JavaScript runtime for the image. Optional yt-dlp cookie/proxy and player
settings remain private under `/state/youtube/`.

Build and authorize the separate test assistant once. Use the same named state
volume for login and the bot so their sessions survive a container replacement.

```sh
docker build -t venommusic-next:test .
docker volume create venommusic-next-state
docker run --rm -it --env-file .env -e VM_STATE_DIR=/state \
  --mount source=venommusic-next-state,target=/state \
  venommusic-next:test node dist/tools/login.js
```

Start the bot with an explicit temp mount. `TMPDIR` is
`/tmp/venommusic-media` in this image. Use a volume for disk-backed storage or
a size-limited tmpfs when the host has enough RAM; don't omit the mount if you
want downloads kept off the container layer.

```sh
docker run -d --name venommusic-next --init --restart unless-stopped \
  --env-file .env -e VM_STATE_DIR=/state -e TMPDIR=/tmp/venommusic-media \
  --mount source=venommusic-next-state,target=/state \
  --tmpfs /tmp/venommusic-media:rw,nosuid,nodev,mode=0700,uid=1000,gid=1000,size=2g \
  venommusic-next:test
```

For disk-backed temp storage, replace the `--tmpfs` line with
`--mount source=venommusic-next-media,target=/tmp/venommusic-media` and
monitor free space. Media is cleaned up when released; after an unclean shutdown
check for stale files in that temp volume before reusing it. Do not remove state.
The image runs as the unprivileged `node` user (UID/GID 1000); any bind mount
must allow that user access.

`docker inspect --format '{{.State.Health.Status}}' venommusic-next` reports
whether the initialized bot is still writing its private readiness heartbeat.
The health check runs locally and does not contact Telegram. It is not an assistant
login or playback check: use `/ping` and a test Voice Chat for that. The managed
systemd updater is not a Docker dependency.

### Logging and troubleshooting

| If you need to… | Do this |
| --- | --- |
| Check bot vs. assistant readiness | Use `/ping`. The bot owner can use `/status` in DM for detailed host checks. The startup card reports both identities separately; bot commands can still work if the playback assistant is offline. |
| Enable playback logging | Use `/logger enable`, `/logger disable`, or the buttons on `/logger`. It defaults to off and requires the configured verified private logger with no public username or linked discussion. Reports cover /play source failures, startup and queue outcomes only, including a track picked from a /play result. Playback controls and automatic track changes do not post to the logger. Reports include verified source group name/ID, public track metadata, outcomes and timing, not private requesters, invite links or message contents. |
| Manage startup, DM start or group report logs | The service startup diagnostic uses the configured destination. The separate DM start logger records each `/start` and basic Telegram profile fields only in a verified private logger. If Telegram exposes a separately set **public** profile photo or video, it may be sent as a spoiler. Set `VM_START_LOGGER=0` to disable DM start logging. Group reports use their own `/setlog`. |
| Investigate an update or playback failure | In the owner’s DM, use `/updatestatus` or `/logs file`. Match its playback reference and timing to the service logs. The updater's Telegram readiness marker is more specific than systemd “active.” |
| Investigate a native worker startup failure | Use `journalctl -u venommusic-next.service -n 100 --no-pager` or `docker logs --tail 100 venommusic-next`. Look for `"scope":"ntgcalls"`: an enum mismatch or missing handshake rejects that worker before playback. Use the pinned dependencies and run `npm run smoke:native` under the same Node 24 runtime. |

Logger event cards use Telegram-native date/time when supported. Plain-text
Telegram cards and exports use **IST**; JSON host diagnostics use UTC ISO timestamps.
Do not post raw system journals, credentials, or state files in a public chat.

## Architecture

```text
Telegram commands  →  mtcute bot  →  per-group queue
API / yt-dlp / Telegram audio  →  FFprobe + FFmpeg
Compact source file  →  streamed audio / video  →  NTgCalls worker
NTgCalls worker + assistant account  →  Telegram Voice Chat
```

**Voice session lifecycle.** The mtcute bot receives commands; the separate
assistant account joins the group's existing Telegram Voice Chat. Each active
group has its own queue and isolated NTgCalls worker. The worker verifies its
native enum contract before the parent sends an operation. Queue advance, loop,
and seek swap streams inside the same healthy Voice Chat session. The worker
and session are released on `/end`, departure, shutdown, fatal failure, or an
empty queue reaching the idle timeout. Late stream-end events from an old track
cannot advance the current one.

**Media pipeline.** A YouTube request resolves through the configured API or
local yt-dlp route. Telegram audio is read from the accessible original message.
Playback downloads a bounded source file and probes it with FFprobe before
starting FFmpeg. PCM streams to the worker; short video is fed over a FIFO on
Linux rather than written as raw frames to disk. Seeking reopens FFmpeg on the
retained source instead of downloading it again while it remains available.
Download limits, preview duration, and source access checks still apply.

## Project map

| Path | Responsibility |
| --- | --- |
| [`src/bot/`](src/bot), [`src/config/`](src/config) | Telegram handlers, startup, reply routing and configuration. |
| [`src/modules/`](src/modules) | Music, lyrics, Mixtape, Blindbeat, settings, logging, updates and PampaRobot modules. |
| [`src/playback/`](src/playback), [`src/voice/`](src/voice) | Per-group player state and a supervised native Voice Chat worker. |
| [`src/media/`](src/media), [`src/ui/`](src/ui) | Media providers, bounded preparation and Telegram cards. |
| [`deploy/`](deploy), [`test/`](test) | Next-only systemd deployment and automated checks. |

`npm run check` type-checks; `npm test` builds and runs the suite; `npm run smoke:native` exercises the native addon without connecting to Telegram. Use [Voice Chat acceptance checks](docs/voice-test.md) for live audio, mobile card rendering and permissions. See [PampaRobot attribution](docs/third-party/PampaRobot-NOTICE) and [its included license](docs/third-party/PampaRobot-LICENSE).

<p align="center">
  <a href="https://t.me/TomatoFist">Support channel</a> ·
  <a href="https://t.me/venom_chatting">Support group</a> ·
  <a href="https://github.com/venombolteop/VenomMusic">Original VenomMusic</a>
</p>
