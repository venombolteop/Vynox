# VenomMusic Next

A separate TypeScript rebuild of VenomMusic for Telegram Voice Chat. Uses **mtcute for MTProto** and **NTgCalls for native audio**. It does not use the HTTP Bot API or a Python playback worker.

## Test build

| Command | What it does |
| --- | --- |
| `/play <song or YouTube link>` | Resolves a track or adds it to the group queue. |
| `/play sample` | Plays the operator's local test file without an external media API. |
| `/search <song>` | Gives up to five tracks; the requester can tap a numbered button. |
| `/playlist <YouTube playlist>` | Queues up to 15 playable tracks from the first page. |
| `/now`, `/queue` | Shows an MTProto rich player card or the next ten tracks. |
| `/pause`, `/resume`, `/skip`, `/stop` | Current requester or group admins; the same controls appear as rich buttons. |
| `/lyrics` | Shows an available lyric response from the existing API. |
| `/help` | Shows the full command card. |

Each group has an independent, bounded queue. The player advances after a confirmed track-end event. On a connection failure it reports the interruption and keeps queued tracks in memory. No autoplay or automatic rejoin loop.

## Layout

```text
src/
  bot/                Wiring, startup and Telegram handlers
  config/             Local configuration
  modules/music/      Music command and permission policy
  modules/lyrics/     Lyrics command
  playback/           Playback state, queue and generation guards
  voice/              mtcute ↔ NTgCalls bridge
  media/              Existing API adapter and bounded FFmpeg preparation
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

Fill in the Telegram application API ID/hash, test bot token, and allowed test group IDs. Add the test bot and test assistant to the test group **before** login so the account can resolve the group. Start a Voice Chat manually and allow the assistant to speak. Do not paste login codes, credentials or session files into chat.

For the first check, point `VM_TEST_AUDIO` at a local audio file and try `/play sample`. For search/playlists/lyrics, configure the existing Venom media API URL and optional key. If only testing local media, clear the API URL. See [the live verification checklist](docs/voice-test.md).

Only allowlisted groups are handled. Queue state is in memory. This branch is not a feature-complete replacement yet: video in Voice Chat, seamless reconnect/resume, synced lyrics UI and production data migration have not been ported. No production rollout is performed by this repo.
