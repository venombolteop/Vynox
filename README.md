<p align="center">
  <img src="docs/assets/vynox.png" width="960" alt="Vynox — Music for Telegram Voice Chat">
</p>

<h1 align="center">🎧 Vynox</h1>

<p align="center">
  <b>Run the soundtrack <i>and</i> the group from one Telegram bot.</b><br>
  <sub>Crystal-clear Voice Chat music · rich player cards · built-in group tools · pure MTProto</sub>
</p>

<p align="center">
  <img alt="Node.js 24" src="https://img.shields.io/badge/Node.js-24-339933?style=for-the-badge&logo=nodedotjs&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white">
  <img alt="mtcute" src="https://img.shields.io/badge/MTProto-mtcute-2AABEE?style=for-the-badge&logo=telegram&logoColor=white">
  <img alt="NTgCalls" src="https://img.shields.io/badge/Voice-NTgCalls-8A2BE2?style=for-the-badge">
  <img alt="FFmpeg" src="https://img.shields.io/badge/FFmpeg-required-007808?style=for-the-badge&logo=ffmpeg&logoColor=white">
</p>

<p align="center">
  <a href="https://github.com/venombolteop/Vynox/stargazers"><img alt="Stars" src="https://img.shields.io/github/stars/venombolteop/Vynox?style=flat-square&logo=github&color=f5c542"></a>
  <a href="https://t.me/TomatoFist"><img alt="Support channel" src="https://img.shields.io/badge/Telegram-Channel-2AABEE?style=flat-square&logo=telegram&logoColor=white"></a>
  <a href="https://t.me/venom_chatting"><img alt="Support group" src="https://img.shields.io/badge/Telegram-Support%20Group-2AABEE?style=flat-square&logo=telegram&logoColor=white"></a>
</p>

<p align="center">
  <a href="#-quick-start">🚀 Quick start</a> ·
  <a href="#-music-commands">🎵 Commands</a> ·
  <a href="#-mixtape--blindbeat">🎲 Games</a> ·
  <a href="#-group-tools">🛡️ Group tools</a> ·
  <a href="#-deployment--updates">🚢 Deploy</a> ·
  <a href="#-architecture">🧠 Architecture</a>
</p>

---

A TypeScript rebuild of [the original Python bot](https://github.com/venombolteop/VenomMusic) with PampaRobot group tools built in. The bot handles commands and rich cards over **MTProto**; a separate Telegram account joins the call and plays the audio. **No HTTP Bot API. No Python playback worker.**

## ✨ Why Vynox?

| 🎧 Live player | 🎶 Music for the group | 🛡️ Group tools |
| --- | --- | --- |
| Queue, seek or loop without the assistant leaving and rejoining a healthy call. | Turn recent plays into a **Mixtape**, or guess a seven-second clip in **Blindbeat**. | Moderate, share notes and filters, and manage sticker or custom emoji packs without another bot. |
| **Try:** `/play Mann Mera` → `/queue` → `/seek 0:45` | **Try:** `/mixtape Friday Night` or `/blindbeat Bollywood` | **Try:** `/grouphelp` |

> [!TIP]
> The player card keeps the song title linked inside the table, hides covers behind a native spoiler, and shows playback progress on its own button. [See how the Telegram UI works →](#-telegram-ui)

---

## 🚀 Quick start

**You need:** Linux, Node.js 24, FFmpeg (including FFprobe) and Git. On Telegram: an application API ID/hash, a BotFather test token, and a **separate** user account for the playback assistant.

> [!IMPORTANT]
> Start in a private test group and use dedicated credentials. The bot token handles commands; it does not replace the assistant account.

```sh
git clone https://github.com/venombolteop/Vynox.git
cd Vynox
npm ci
npm test
npm run smoke:native
cp -n .env.example .env
chmod 600 .env
```

**Then:**

1. ✏️ Edit `.env` on the host. Set `VM_API_ID`, `VM_API_HASH` and `VM_BOT_TOKEN`. Point `VM_TEST_AUDIO` at an absolute path to a local audio file. Clear `VM_MEDIA_URL` if you are testing without the media service.
2. 👥 Add the bot and the assistant to your private test group. Start a Voice Chat manually and make sure the assistant can speak.
3. 🔑 Authorize the assistant in your local terminal, then start the bot:

   ```sh
   npm run assistant:login
   npm start
   ```

4. ✅ Send `/ping` in Telegram, then `/play sample` in the test group. Join the call from another account to confirm the audio is audible. Read the [live test checklist](docs/voice-test.md) before deploying over an existing service.

<details>
<summary><b>🔐 Optional: assistant mtcute string session</b></summary>

<br>

By default, `npm run assistant:login` authorizes the assistant into `assistant.session` under the state directory. To use an existing **mtcute string session** instead:

1. Export a session for a dedicated user account you control with [mtcute's local session export](https://mtcute.dev/guide/topics/storage#session-strings). Don't use a bot token, a Pyrogram/Telethon string, or your personal account.
2. Save the single-line string to a regular file outside the checkout. Make the file readable only by the service user (`chmod 600` and appropriate ownership). Keep the file and its contents out of Git, logs, and chat.
3. Set `VM_ASSISTANT_SESSION_FILE=/absolute/path/to/assistant-string.txt` in the deployment environment. In Docker, mount the file read-only and use its container path. Start Vynox directly; skip `npm run assistant:login`.
4. Check `/ping` for assistant readiness, then try playback in a private test group.

Project companion: [@stringapp](https://t.me/stringapp) lists an mtcute generator. Use the local export above to keep your login credentials on your own device.

The bot token still authorizes the bot separately. In string mode, the assistant imports into memory; it never replaces the existing `assistant.session`. If the configured string is invalid or revoked, the assistant stays offline rather than silently connecting as another account. Unset the option and restart to return to the existing SQLite session.

> [!CAUTION]
> A string is an account credential: never enter OTPs, 2FA passwords, or session strings into a Telegram bot.

</details>

<details>
<summary><b>⚙️ Configuration: environment variables and what they control</b></summary>

<br>

See [`.env.example`](.env.example) for the full template. Keep tokens, login codes, sessions, media keys and SQLite state off Git and out of chat.

| Setting | When to use it |
| --- | --- |
| `VM_API_ID`, `VM_API_HASH`, `VM_BOT_TOKEN` | Required for the Vynox bot and assistant setup. |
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

---

## 🎵 Music commands

Start with `/help`, or open an exact guide such as `/help seek`. The bot works across supported groups it has joined; there is no chat-ID allowlist.

- 💬 In **DMs**, `/search`, `/play <query>` and `/playlist` are previews and never change a group call.
- 📢 In **broadcast channels**, supported help, status and search/playlist previews are read-only and require the bot to receive and post messages there.

| I want to… | Command |
| --- | --- |
| ▶️ Play a song | `/play <title or YouTube link>`; reply with `/play` to accessible Telegram audio or a voice note (up to 64 MiB / 12 minutes). |
| 🔍 Pick a search result | `/search <title>`, then tap a numbered choice. |
| 📃 Add a YouTube playlist | `/playlist <link>` queues up to 15 playable tracks from the first page. |
| 🎬 Play a short video | `/vplay <title or YouTube link>`; up to 3 minutes at up to 1080p, 15 fps. Lower resolutions are accepted without upscaling. |
| 👀 See what's playing | `/now` or `/np`; `/queue` or `/q`. |
| 🎛️ Control the current track | `/pause`, `/resume` (`/unpause`), `/skip` (`/next`), `/seek 0:45`, `/end`. These controls are for the requester or eligible admins. |
| 🔁 Manage the queue | `/loop track`, `/loop queue`, `/loop off`, `/shuffle`, `/remove <position>`, `/clearqueue`. Manual Skip advances even when loop is on. |
| 🗳️ Vote to skip | `/voteskip`; three distinct verified members can skip the current track. |
| 🔌 Resume an interrupted track | `/reconnect`; Vynox retains the interrupted track and its position in memory rather than repeatedly rejoining. |
| 📝 Lyrics, permissions | `/lyrics` (`/lyricsget`), `/settings`, `/playmode open` or `/playmode admins`. |

### 🌐 Sources

YouTube playback uses either the configured media API or local yt-dlp; eligible Telegram audio is read from the original chat.

Spotify, Apple Music, SoundCloud, JioSaavn and legacy Resso single-track links are resolved to **YouTube match choices**, not direct streams. The requester picks a match. Live broadcasts, private media and external catalogue playlists are not supported. Local mode supports public YouTube playlists; lyrics still need the media API.

Catalogue matching uses title, artist and duration where available; covers and remixes rank lower unless requested. Run `npm run setup:youtube:full` for the full local stack. See the [local YouTube guide](docs/local-youtube.md) for prerequisites and component-only setup.

---

## 🎲 Mixtape & Blindbeat

| Feature | How it works |
| --- | --- |
| 📼 **Mixtape** | A group admin runs `/mixtape Friday Night` to publish up to 12 distinct public YouTube tracks that actually started in the group in the past 24 hours. Recent history survives restarts. Open `/mixtape <code>` in DM or another group; a verified admin there can play it. Codes expire after seven days. Shared mixes contain no group IDs, requesters or Telegram uploads. |
| 🎯 **Blindbeat** | An admin starts `/blindbeat Bollywood` in an idle Voice Chat. The assistant plays seven seconds, then members pick one of four answers. The winning reveal offers **Play Full Track** subject to group permissions. A failed or incomplete clip doesn't reveal the answer. Quiz clips never enter the music queue. |

> [!NOTE]
> Live queues and interrupted tracks are **in memory**. Group play mode, Mixtape history and group-tool settings use local persistent state.

---

## 🛡️ Group tools

Open `/grouphelp` for the full directory, or use `/grouphelp ban` or `/grouphelp sticker` to jump to a topic. Grant required moderation rights to the **Vynox bot**, not to the playback assistant.

| Category | Examples |
| --- | --- |
| 🔨 **Moderation** | `/ban`, `/mute`, `/warn`, `/purge`, `/fixgroup`, Undo where supported; `/dban` and `/dmute` moderate a replied user and delete the original message when confirmed. |
| 🧱 **Protection** | Locks, antiflood, blacklist, force-subscribe, reports and `/setlog`. |
| 🏘️ **Community** | `/groupsettings`, `/rules`, notes, text/media filters, AFK, karma, FAQ packs, Rewind and goodbye. |
| 🪪 **Profiles & media** | `/info`, `/chatinfo`, `/adminlist`, `/moment`, anime, Pokédex and SFW art. |
| 🎨 **Stickers & custom emoji** | `/kang`, `/packkang`, `/emojikang`, `/emojipackkang`, `/convert`, `/reverse`. |
| 📊 **Diagnostics** | `/stats`, plus the owner-only `/logs file` in a private chat. |

> [!WARNING]
> **Different commands on purpose:** `/end` ends music and clears the queue. `/stop <keyword>` and `/stopfilter <keyword>` remove a group filter. `/settings` is for music; `/groupsettings` is for group tools.

Vynox does not import the standalone PampaRobot database, permissions, sessions or report destinations. See [migration coverage](docs/coverage.md#pampa-group-tools).

---

## 🎨 Telegram UI

- 🎵 **Now Playing:** the linked title sits inside the table. A dedicated button shows the ten-segment playback bar and elapsed/total time. YouTube cover art is a native spoiler when available. Local audio and voice notes don't get a fabricated YouTube link or thumbnail.
- 🏷️ **Bot identity:** Welcome, Now Playing and group stats use the signed-in Telegram bot's display name. Other group-tool labels describe their feature, not the original project.
- 🃏 **Command cards:** small-cap labels, centered italic quotes, tables and rich buttons leave song titles, usernames and links unchanged. Cards edit in place and keep their reply attachment.

  <details>
  <summary>How reply recovery and command cleanup work</summary>

  If the original message has disappeared, Vynox can use a recent real message in the same chat and topic; it doesn't post a standalone replacement or delete and resend the card. Optional command cleanup only runs in non-forum groups after Telegram confirms the reply to a separate message: the original replied-to message or a recent stable message in the same group. With no safe alternative or no delete permission, the command stays.

  </details>

- 🖼️ **Artwork & emoji:** a 15-second preparation limit for the shared SFW gallery keeps missing images from blocking usable cards. Configure a readable local PampaRobot-format JSON catalogue, for example `{"🎧":{"ids":["5170245200409644210"]}}`. Vynox can also read `smart_emoji_db.json` from its working directory. Use a path outside `/home` for the managed systemd service, such as `/var/lib/venommusic-next/smart_emoji_db.json`. If an icon is unavailable or rejected, the card can use standard emoji.
- 👋 **Welcome:** `/start` greets the requester and introduces the bot, with Help, Owner, Support and Repo buttons. The Repo button points to the original public Python bot.

---

## 🚢 Deployment & updates

| Your setup | Use this path |
| --- | --- |
| 🧪 Throwaway test host | Follow [Quick start](#-quick-start); no systemd updater needed. |
| 🐳 Docker on Linux (amd64 or arm64) | Use the [Docker setup](#-docker) with a state volume and separate temp media storage. |
| 🖥️ First managed Vynox deployment | Follow the [one-time Vynox test VPS setup](docs/update.md#one-time-setup-on-the-vynox-test-vps). |
| 🔄 Existing Vynox service using Ubuntu/NVM | Follow the [standalone migration](docs/update.md#migrate-the-existing-ubuntunvm-vps-once), not the first-deployment instructions. |
| 🆘 Bot cannot answer | Use [Vynox-only recovery](docs/update.md#recover-when-the-bot-cannot-answer); don't reset the working tree or restart the original bot. |

After setup, the owner can use `/update` and `/updatestatus`. Check the exact running revision in the bot's DM. The updater builds and tests before promoting, waits for Telegram readiness, and rolls back if the new release cannot start. Active, queued or interrupted playback blocks updates. The [optional timer](docs/update.md#enable-automatic-checks) checks `main` and requests an update only when idle. The bot process does not need sudo or a GitHub deploy key.

### 🐳 Docker

The image bundles the same checksum-pinned yt-dlp release as the Linux installer and uses its existing Node 24 runtime for YouTube extraction, so you don't need a second JavaScript runtime. Optional yt-dlp cookie/proxy and player settings remain private under `/state/youtube/`.

**1. Build and authorize the separate test assistant once.** Use the same named state volume for login and the bot so their sessions survive a container replacement.

```sh
docker build -t venommusic-next:test .
docker volume create venommusic-next-state
docker run --rm -it --env-file .env -e VM_STATE_DIR=/state \
  --mount source=venommusic-next-state,target=/state \
  venommusic-next:test node dist/tools/login.js
```

**2. Start the bot with an explicit temp mount.** `TMPDIR` is `/tmp/venommusic-media` in this image. Use a volume for disk-backed storage or a size-limited tmpfs when the host has enough RAM; don't omit the mount if you want downloads kept off the container layer.

```sh
docker run -d --name venommusic-next --init --restart unless-stopped \
  --env-file .env -e VM_STATE_DIR=/state -e TMPDIR=/tmp/venommusic-media \
  --mount source=venommusic-next-state,target=/state \
  --tmpfs /tmp/venommusic-media:rw,nosuid,nodev,mode=0700,uid=1000,gid=1000,size=2g \
  venommusic-next:test
```

<details>
<summary><b>Docker notes: disk-backed temp, health check, permissions</b></summary>

<br>

- For disk-backed temp storage, replace the `--tmpfs` line with `--mount source=venommusic-next-media,target=/tmp/venommusic-media` and monitor free space. Media is cleaned up when released; after an unclean shutdown check for stale files in that temp volume before reusing it. Do not remove state.
- The image runs as the unprivileged `node` user (UID/GID 1000); any bind mount must allow that user access.
- `docker inspect --format '{{.State.Health.Status}}' venommusic-next` reports whether the initialized bot is still writing its private readiness heartbeat. The health check runs locally and does not contact Telegram. It is not an assistant login or playback check: use `/ping` and a test Voice Chat for that.
- The managed systemd updater is not a Docker dependency.

</details>

---

## 🩺 Logging & troubleshooting

| If you need to… | Do this |
| --- | --- |
| Check bot vs. assistant readiness | Use `/ping`. The bot owner can use `/status` in DM for detailed host checks. The startup card reports both identities separately; bot commands can still work if the playback assistant is offline. |
| Enable playback logging | Use `/logger enable`, `/logger disable`, or the buttons on `/logger`. It defaults to off and requires the configured verified private logger with no public username or linked discussion. Reports cover `/play` and `/vplay` source failures, startup and queue outcomes only, including a track picked from their search results. Playback controls and automatic track changes do not post to the logger. Reports include verified source group name/ID, public track metadata, outcomes and timing, not private requesters, invite links or message contents. |
| Manage startup, DM start or group report logs | The service startup diagnostic uses the configured destination. The separate DM start logger records each `/start` and basic Telegram profile fields only in a verified private logger. If Telegram exposes a separately set **public** profile photo or video, it may be sent as a spoiler. Set `VM_START_LOGGER=0` to disable DM start logging. Group reports use their own `/setlog`. |
| Investigate an update or playback failure | In the owner's DM, use `/updatestatus` or `/logs file`. Match its playback reference and timing to the service logs. The updater's Telegram readiness marker is more specific than systemd "active." |
| Investigate a native worker startup failure | Use `journalctl -u venommusic-next.service -n 100 --no-pager` or `docker logs --tail 100 venommusic-next`. Look for `"scope":"ntgcalls"`: an enum mismatch or missing handshake rejects that worker before playback. Use the pinned dependencies and run `npm run smoke:native` under the same Node 24 runtime. |

Logger event cards use Telegram-native date/time when supported. Plain-text Telegram cards and exports use **IST**; JSON host diagnostics use UTC ISO timestamps. Do not post raw system journals, credentials, or state files in a public chat.

---

## 🧠 Architecture

```mermaid
flowchart LR
    A["💬 Telegram commands"] --> B["🤖 mtcute bot"]
    B --> C["📋 Per-group queue"]
    S["🌐 API / yt-dlp / Telegram audio"] --> F["🎞️ FFprobe + FFmpeg"]
    C --> F
    F --> W["⚙️ NTgCalls worker"]
    W --> V["🎙️ Assistant account → Voice Chat"]
```

**Voice session lifecycle.** The mtcute bot receives commands; the separate assistant account joins the group's existing Telegram Voice Chat. Each active group has its own queue and isolated NTgCalls worker. The worker verifies its native enum contract before the parent sends an operation. Queue advance, loop, and seek swap streams inside the same healthy Voice Chat session. The worker and session are released on `/end`, departure, shutdown, fatal failure, or an empty queue reaching the idle timeout. Late stream-end events from an old track cannot advance the current one.

**Media pipeline.** A YouTube request resolves through the configured API or local yt-dlp route. Telegram audio is read from the accessible original message. Playback downloads a bounded source file and probes it with FFprobe before starting FFmpeg. PCM streams to the worker; short video is fed over a FIFO on Linux rather than written as raw frames to disk. Seeking reopens FFmpeg on the retained source instead of downloading it again while it remains available. Download limits, preview duration, and source access checks still apply.

### 🗺️ Project map

| Path | Responsibility |
| --- | --- |
| [`src/bot/`](src/bot), [`src/config/`](src/config) | Telegram handlers, startup, reply routing and configuration. |
| [`src/modules/`](src/modules) | Music, lyrics, Mixtape, Blindbeat, settings, logging, updates and PampaRobot modules. |
| [`src/playback/`](src/playback), [`src/voice/`](src/voice) | Per-group player state and a supervised native Voice Chat worker. |
| [`src/media/`](src/media), [`src/ui/`](src/ui) | Media providers, bounded preparation and Telegram cards. |
| [`deploy/`](deploy), [`test/`](test) | Vynox-only systemd deployment and automated checks. |

### 🧪 Development

| Command | What it does |
| --- | --- |
| `npm run check` | Type-checks the project. |
| `npm test` | Builds and runs the suite. |
| `npm run smoke:native` | Exercises the native addon without connecting to Telegram. |

Use the [Voice Chat acceptance checks](docs/voice-test.md) for live audio, mobile card rendering and permissions.

---

## 🙏 Credits

See [PampaRobot attribution](docs/third-party/PampaRobot-NOTICE) and [its included license](docs/third-party/PampaRobot-LICENSE).

<p align="center">
  <a href="https://t.me/TomatoFist">📣 Support channel</a> ·
  <a href="https://t.me/venom_chatting">💬 Support group</a> ·
  <a href="https://github.com/venombolteop/VenomMusic">🕰️ Original Python bot</a>
</p>

<p align="center"><sub>Made with 🍅 by <a href="https://github.com/venombolteop">Venom</a> · TomatoFist</sub></p>

## 🎛 Remix Lab

Reply to **your own authorized, non-forwarded** audio (up to 32 MiB / five minutes) with `/remix own`. Choose Slowed + reverb, Nightcore, 8D or Bass boost. The bot returns an audio file and keeps scoped rendered outputs in VM_STATE_DIR for up to 24 hours (256 MiB limit). Use only your own audio or material you have permission to process and share in the current chat. No external lookup or download is used by this feature.

One CPU media job runs at a time, with up to eight waiting and one active request per user, a 20-second submission cooldown and six Lab commands per user per ten seconds; tasks expire after three minutes, temporary input/output files are removed and the updater waits for the queue to drain. FFmpeg must include libmp3lame.

## 🎬 Visualizer Clip

Reply to your authorized audio with `/visualizer own` or `/visualizer own Happy birthday`. A 720×1280, 15-second MP4 includes the embedded album art (or a local abstract graphic), an animated waveform, title, optional dedication and bot username. Uses the first 15 seconds, padding short clips with silence; FFmpeg needs libx264 and AAC. Jobs share the same bounded queue.

## 🎲 Beat Drop

In a DM, reply to your own authorized audio with `/beatdropadd own <title>` to build your private quiz library (40 entries). In a group, `/beatdrop` selects one of your library tracks; or reply to your own audio with `/beatdrop own` for a quick round. A three-second voice clip does not contain title tags; first correct title reply or `/guess <title>` in 30 seconds wins. The host cannot guess their own round. `/beatboard` shows per-group wins, current and best streaks; scores persist in SQLite. `/beatdropclear` in DM clears your saved references. Source audio remains in Telegram and is revalidated before use. Existing Voice Chat playback is untouched.

## ⏳ Time Capsule

Reply to your own authorized audio with `/capsule own 2027-01-01T09:00+05:30 Happy New Year!`. Supply an explicit timezone and a message (400 chars); schedule from 30 seconds to one year ahead. The date is confirmed in UTC after a bounded CPU job saves an MP3 locally. `/capsule list` shows your pending/failed capsules for the current chat, and `/capsule cancel <id>` deletes a pending/failed capsule. Maximum five per user and 64 total. A SQLite-backed scheduler attempts delivery at the requested time (one-second polling), catches up on restart, uses a persisted Telegram random ID for deduplication, and retries temporary failures up to five times. Offline service, invalid Telegram permissions or deleted topics may delay/prevent delivery. MP3s are removed after success/cancellation; failed capsules remain cancellable. Keep VM_STATE_DIR on persistent storage and protect its permissions.

## 🎚 AI Mashup (optional CPU Demucs)

Use a separate, CPU-only Python environment on the host (Python 3.10 or 3.11 recommended):

```sh
python3 -m venv /opt/vynox-demucs
/opt/vynox-demucs/bin/pip install torch==2.5.1 torchaudio==2.5.1 --index-url https://download.pytorch.org/whl/cpu
/opt/vynox-demucs/bin/pip install demucs==4.0.1 numpy
```

Set `VM_DEMUCS_PYTHON=/opt/vynox-demucs/bin/python` in the systemd environment file. If using preinstalled local weights, specify absolute `VM_DEMUCS_MODEL_DIR` containing the htdemucs model files. Otherwise Demucs downloads its public model weights into the private VM_STATE_DIR/demucs cache the first time (network required, not a paid service). See the [Demucs documentation](https://github.com/facebookresearch/demucs).

Reply to the authorized vocal-song upload with `/mashup own`, then reply to the authorized backing-song upload with the returned `/mashup own <code>` command. Uses only the first two minutes of each, derives local PCM analysis, separates htdemucs vocals and no_vocals on CPU (single worker, limited threads), matches estimated tempo and pitch within safe ranges, aligns estimated beat phase, mixes with clipping protection and returns an MP3. Poor/uncertain matches are warned and out-of-range transformations skipped; results are estimates, not guaranteed studio-quality. Jobs time out after 20 minutes. No external music lookup. `AI_BASE_URL`, `AI_API_KEY` and `AI_MODEL` are optional OpenAI-compatible settings. Local processing requires no API. Only if the host explicitly sets `VM_MASHUP_AI_ADVICE=1`, the bot sends numeric match metrics and fixed warning labels (never audio, title, or user identity) to the configured endpoint for a short extra explanation; API charges may apply. HTTP is accepted only on loopback; HTTPS elsewhere. An unavailable endpoint never blocks the local render.

## 🎧 Vynox Music Studio (Telegram Mini App)

Open the bot’s Main Mini App directly. It now opens a private, authenticated music workspace even without a room invite. A standard browser without valid, fresh Telegram initData sees only an access-denied screen; the API verifies Telegram HMAC, expiry and user identity server-side. The app does not trust browser user-agent strings. The bootstrap shell contains no personal information.

### Personal player · V6

- **Discover:** recent plays, favorites, and recommendations drawn only from your own authorized collection.
- **Import audio/video:** select authorized media from your device, preview it locally, add title/artist, and affirm your rights. Inputs are capped at 32 MiB and five minutes. The CPU queue validates the content, writes a private MP3 when audio is present, and transcodes video to a browser-compatible H.264/AAC MP4 (up to 720p, 40 MiB output cap). Silent videos work in the personal player; videos with audio can share only their audio in Listening Rooms. Private streaming uses authenticated HTTP byte ranges for seeking; embedded artwork or a video preview is retained when usable. Duplicate uploads are reused within your account; existing audio libraries migrate in place.
- **Library and Search:** browse all media, audio-only or video-only filters, favorites, playlists, recent plays, and saved queues. Search locally even without any configured provider; matching is case/accent tolerant on the server. Live discovery first uses the user's existing Venom Media API `POST /v1/search` metadata route at `VM_MEDIA_URL` (optional `VM_MEDIA_KEY`), then the optional official YouTube Data API key `VM_LISTEN_YOUTUBE_API_KEY`, then official provider search links. Authorized local results offer stream playback, buffered (download-then-play) playback in the browser, and authenticated save-file links. Video can switch between native video and its existing private audio copy, with position and mode persisted. Browser buffering uses only the authorized local copy and is cleared when switching media or leaving the app. Device saving depends on Telegram's WebView and uses an attachment response. External results are labeled **Watch here** only for exact operator-approved IDs or videos with official YouTube Data API metadata confirming Creative Commons licensing, embed permission and a non-music category; other results say **Open YouTube** and open their real provider directly. External audio extraction, downloaded streams and proxying are not supported. Embedded playback may be blocked by the source, region or Telegram WebView, so the app offers the official link as fallback. The audited Venom API search accepts only YouTube queries (not a platform argument); Spotify, Apple Music and SoundCloud are official outbound links rather than unsupported API search claims. No paid service is required; if keys are absent or quota is exhausted, the local library and provider links still work. Search limits and metadata caching protect the CPU/API quotas.
- **Persistent queue and player:** previous/next, pause/play, seek, shuffle, single-track or queue repeat, clear upcoming, local volume, playback speed and optional own-library autoplay. A local sleep timer offers 5–120 minute presets. Dark/light appearance and an expanded player are included.
- **Session protection:** one active personal-player session per Telegram account. A replacement session invalidates prior API session headers and private streaming cookies. Already buffered audio cannot be recalled, but the old app detects the replaced session on its next check.
- Library capacity is 100 tracks / 256 MiB per account, 20 playlists with up to 100 tracks each, 50 recent plays and 2 GiB shared global media capacity. One CPU lab task per user, 20-second submission cooldown, maximum three concurrent upload receivers, no paid services. State persists under private `VM_STATE_DIR/web-library.sqlite` and `VM_STATE_DIR/web-library`. Deleting a track removes its stored copy, playlist entries, history, favorites and saved queue entries. External discovery is metadata only; the Mini App does not download, rip, proxy, or extract external audio/video. Only your authorized imported media plays through the native personal player.

The Venom Media API metadata search is documented by its existing `/v1/search` implementation; the app does not call `/v1/resolve`, `/v1/formats`, `/v1/playlist/info`, `/v1/playlist/items`, download, link, stream, warm, lyrics or cross-search endpoints, because these are not needed for safe metadata discovery. The audited `/v1/xsearch` is a scraped adult-site search with unverified result destinations/explicit metadata, not a normal catalog, and is intentionally not integrated. The authenticated **Settings → Provider status** view requests only a bounded, cached readiness summary from the configured Venom API `GET /health`; it exposes no raw diagnostics, API keys, identity or infrastructure details. The official fallback reports only whether a key is configured.

### Optional private video area (18+ self-declaration)

This is a **separate, personal local-video library**, not an adult-site scraper or web video downloader. Available in Settings by default; every account starts with access off. Set `VM_LISTEN_PRIVATE_ENABLED=0` only to disable the feature globally. Each authenticated Telegram user starts with access off and must explicitly self-declare that they are 18+ and will upload/store/view only material they own or have legal permission to use. Telegram does not provide reliable age verification; this declaration is not age or identity verification. No external search, scraped links, external previews, stream proxy, or `xplay`/`xsearch` integration is provided.

After opting in, upload a local authorized video (32 MiB / 5 min input), watch the private H.264/AAC copy with native play/pause/seek, loop, volume and fullscreen controls, buffer it before playing or save a local copy using the authenticated attachment link, or delete it. This area has separate private storage under the owner-access-only `VM_STATE_DIR/web-private/` directory (library.sqlite, library/ and uploads/); existing per-user 100-track/256 MiB and 2 GiB global limits apply separately to it. The same bounded CPU queue handles uploads. No separate MP3 or preview thumbnail is generated. Files never appear in normal library/search/recommendations, queue, history or rooms; private media cannot be shared via room routes.

Access requires the signed active normal Telegram session, explicit per-user consent and a separate private-player session/cookie. Consent expires within one hour and does not carry across a new normal session or restart. Opt out to revoke access to new streaming requests; already buffered video cannot be recalled, and opting out does not delete stored files. The app stops and clears its private video element when the private modal closes. This is server-side private authorization, not end-to-end encryption; operators with filesystem access can read stored files. Keep persistent state directories private and back them up securely.

### Arcade and leaderboards

Pattern Memory and Quick Calculate are original casual games with server-issued challenges, short deadlines, one answer per round, per-user rate limits, and server-side score calculation. Personal bests and rounds played persist in the private SQLite library. Global leaderboards (top 20 per game) show only opt-in unique aliases and scores; disable participation from Arcade privacy settings to remove your alias from the public boards. They are casual browser games, not cheat-proof competitive matches.

### Listening Rooms

Create a personal room from the Rooms tab, select an authorized library track, and affirm you have sharing rights. Share the generated Telegram invite; invited users authenticate and request access, and the owner must approve before they receive audio. Host can revoke access, close the room, add authorized library tracks to a shared queue, play/pause/seek, skip, return to previous, reorder or clear upcoming tracks, set repeat, and control chat availability/slow mode. Guests can listen, send room chat messages and live emoji reactions. Most 🔥 moment is the five-second interval with the most distinct fire reactors. Rooms are ephemeral (expire in one hour or on restart), maximum eight concurrent rooms / 64 active listeners / 12 upcoming tracks per room. Playback pauses after listeners have been absent for approximately 40 seconds.

The existing group command `/room own` still works as a reply to your authorized uploaded audio, and `/room close` closes your hosted group room. Group room access always rechecks Telegram group membership; personal invites cannot bypass it. Shared playback uses an authoritative server clock with periodic state updates and local drift correction, not a WebRTC voice call or Telegram Voice Chat takeover. Room chat is bounded and ephemeral. No WebRTC SFU/microphone voice chat, external media streaming, or global public room browsing are implemented.

### Systemd, HTTPS and BotFather

1. Configure the systemd service as in [deployment](#-deployment--updates), using a persistent private VM_STATE_DIR. Set `VM_LISTEN_URL=https://listen.example.com` and `VM_LISTEN_PORT=8787` in the service environment (HTTPS origin only, no path). The Node server binds exclusively to 127.0.0.1; do not expose port 8787.
2. In @BotFather set this same HTTPS URL as the bot’s Main Mini App, or create a named Mini App and set `VM_LISTEN_APP_NAME` to its short name. Group/private room links use Telegram’s direct Mini App launch format including `startapp`. Direct app launch works without a room token. See [Telegram Mini Apps](https://core.telegram.org/bots/webapps).
3. Install Caddy on the **same VPS**, replace listen.example.com in [deploy/Caddyfile.listening-room.example](deploy/Caddyfile.listening-room.example) with your real hostname, and integrate the block into /etc/caddy/Caddyfile. After configuring DNS/TLS, validate and reload Caddy. Do not publish the Node port.
4. With Cloudflare, create a DNS A/AAAA record for the dedicated hostname pointing to the VPS origin and enable proxying. Set origin TLS to Full (strict); use a valid origin certificate or allow Caddy to obtain and renew a publicly trusted certificate. Set cache to bypass for this hostname, especially /api/* and authenticated media, and preserve Authorization, Range, Cookie and Set-Cookie headers. The server sends private/no-store. Do not proxy unrelated bot services. If the VPS has no public IP, use a configured Cloudflare Tunnel with the same loopback upstream instead.

```sh
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo systemctl restart venommusic-next
curl -fsS http://127.0.0.1:8787/ >/dev/null
```

The dedicated service unit grants private persistent state access and uses systemd, not Docker. Reconfigure/restart only when the current Voice Chat queue and Music Lab jobs/rooms are idle. Optional Demucs Python venv must be readable under the service's ProtectHome setting. No API or Telegram bot credentials belong in the Caddyfile. The HTTP smoke check establishes loopback availability; verify direct launch, authorized audio and video upload/seek/playback, metadata discovery, arcade and shared room playback across two consenting Telegram accounts before production.

### Credits

The full-player and shared-listening feature direction is inspired by [AshokShau/telegram-web-player](https://github.com/AshokShau/telegram-web-player) (GPL-3.0). Vynox Music Studio uses its own TypeScript/SQLite implementation and original responsive UI, not copied source code, artwork, or assets from that project.
