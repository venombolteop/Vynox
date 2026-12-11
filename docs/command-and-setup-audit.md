# Command and setup checks

A successful compile does not establish permissions, connectivity or the behavior of a live Telegram group. The command parser checks known spellings and active aliases consistently. State-changing commands still verify their individual Telegram permissions. Local lookup deadlines do not retry Telegram mutations.

## Read-only setup preflight

For a checkout, run `npm run build && npm run doctor` as the same user and with the same environment as the bot. For an already built release, run `npm run doctor` from that release. Use the normal deployment environment file; do not paste it into chat.

The preflight checks Node 24, in-memory SQLite, native voice and artwork modules, token syntax and runtime configuration, state-directory access, assistant-file presence, FFmpeg, media-route configuration and the updater backend marker when enabled. It creates no state files, opens no Telegram connection and prints no credentials or file paths. A warning is not a verified failure; for example, an assistant session file can exist without having valid authorization. A host reported ready still needs a live check.

## Command-family verification

| Family | Setup or permissions to confirm | Live verification |
|---|---|---|
| Menus, help, profiles | Bot accepts group updates and can reply in the same topic. | Run plain and addressed `/ping`, `/grouphelp`, and `/info`. Open a stats card; a tap gets one acknowledgement. |
| Notes, rules, goodbye, karma | Group Tools SQLite and state directory; current admin where required. | Save and fetch a note, preview a goodbye, and verify a single valid karma vote updates the score once. |
| Moderation, filters, reports | Check `/fixgroup`, then individual bot/admin rights. A valid report logger must be linked before forwarding. | Use a disposable test group and consenting test members. Verify reply targets, current permissions and topic routing before testing destructive commands. |
| Setup, FAQ packs, Moment, stickers | Writable state, configured dependencies, matching role/author approvals. | Check that previews do not apply changes and long operations do not send duplicate results. |
| Music and media | Licensed/available source, assistant authorized, active Voice Chat and FFmpeg. | Follow the playback audit; metadata success is not proof of audible playback. |
| Owner maintenance | Owner ID, authorized private DM for detailed status/logs/test report, managed updater installed if enabled. | Run `/status`, `/logs file`, and `/updatestatus`. Test upgrade and rollback separately on a test host. |

When a traced Group Tools command cannot read a referenced message or verify permissions, the owner log names the failed check and records a recognized Telegram error or timeout, without exporting command arguments or private chat data. A slow or failed lookup must not be treated as confirmed admin authorization.

## Measure group command latency

On a test bot, send `/ping`, then `/play <track>` in an active Voice Chat and export `/logs file` from the owner DM. Match the numbered entries in **GROUP COMMAND TRACE**. Compare the elapsed time for Telegram's first confirmed reply, source lookup start/finish, media download plus FFmpeg preparation, and Voice Chat lookup/connect. “Voice transport ready” is a transport milestone, not proof sound reached a listener. A catalog selection records when the button was pressed, so the gap before that is not provider latency.

Compare the same track and chat across releases, with cold and repeated requests separate. Keep track of API/local mode, and don't compare metadata-only lookup timing to first audible playback. Telegram delivery, upstream downloads and decoding can dominate the total regardless of the bot's implementation language.

### If a group command was received but no card appears

If the owner trace says “No live reply target,” the command parser already accepted the update. This is not a provider lookup failure. The newer trace distinguishes mtcute failing to read a target before sending from Telegram rejecting a reply attempt. Neither proves who deleted a message.

Reply delivery tries the observed command and same-topic anchors first. After an explicit missing-target failure it can verify a small set of nearby messages in the same supergroup, consider the verified topic root, or wait briefly for a new same-topic message. Basic groups do not use adjacent IDs because their ID space is shared. No retry is made after an ambiguous send, and there is no standalone-card fallback. To test manually, first reply to a normal message in that same topic and then compare with a standalone command.

### Temporary /play reply target

With command cleanup enabled, the group `/play` loading card can reply to a
freshly sent bot emoji in the same topic. It prefers a premium emoji when
configured, using a plain temporary icon if Telegram explicitly rejects it. Only a
confirmed rich quote reply permits removal of the original command and temporary
emoji. Subsequent progress edits target the same rich card, not its deleted
parent. When the temporary method is definitively rejected, ordinary reply
recovery remains available; uncertain sends are not retried.

On a test bot, use standalone `/play <song>` in a group and a forum topic with no
prior ordinary reply anchors. Verify that only the card remains and that two
progress updates retain the premium icons. Telegram controls whether the quote
header remains visible after the temporary message is deleted.

### Host failure logs

The bot writes one JSON object per diagnostic line. Each includes a UTC
timestamp, severity, scope, and message. When known it includes the Telegram
chat ID and a sanitized error name, message, code and stack. Native worker
stderr is captured under `ntgcalls`; syscall errors, unexpected disconnects,
and exit codes/signals are visible there. These records stay in the host
journal; they are not added to the Telegram `/logs file` export.

- `VM_LOG_LEVEL`: `debug`, `info` (default), `warn`, or `error`.
- `VM_NTGCALLS_LOG`: `DEBUG`, `INFO`, `WARNING`, `ERROR` (default), or
  `SILENT`. To see native debug messages, enable both debug levels.

Read the latest host diagnostics with
`sudo journalctl -u venommusic-next.service -n 150 -o cat --no-pager`.
Compare the stage and Telegram RPC code before retrying; expected end-of-track
events are debug messages, not failures. Logs include chat IDs, so keep the
journal private. URLs, credential values, and state paths are redacted; the
bot never logs cookies, session-file contents, or full subprocess arguments.

### Reused Voice Chat sessions

Audio track changes, seek, and repeat swap capture without restarting the
assistant's group call. The worker sends PCM using the pinned NTgCalls external
capture API and owns the track EOF. NTgCalls 3.0.7's native reader EOF has no
source identity, so it cannot advance a track. Video is piped to the native camera as I420;
seeking starts a new decoder for the same downloaded source.

The idle timer `VM_IDLE_LEAVE_SECONDS` defaults to 60 (0–600 allowed; 0 leaves
when the queue empties). A waiting session still counts toward the voice slot
limit. A healthy session can accept new tracks until it expires. Explicit
`/end`, group departure and shutdown release it immediately; an interrupted
session cannot be reused. One upcoming audio track can be prepared per chat
with at most two speculative preparations across the bot. Cold media downloads
and decode time can still dominate the gap; there is no network latency bound.

On the separate test VPS, queue three public audio tracks, skip the first and
seek within the second. Check that the assistant joins once, stays connected,
that a track finishing cannot advance a newer track, and that `/end` leaves
once. Measure the audible gap on Telegram, not the IPC acknowledgement. Also
check idle expiry, an interrupted reconnect, Blindbeat, and audio/video
transitions in the same group.

### Streaming decode and seek

Playback downloads the bounded source before opening it; it does not decode a
whole raw track to disk or decode partially downloaded files. A bounded
ffprobe check reads stream metadata and FFmpeg produces raw PCM only as it is
consumed. The first frame is checked before the worker acknowledges playback.
Seek passes a fresh `-ss` to FFmpeg against the retained source and keeps the
same Telegram call. Pause backpressure stops decode from accumulating output.

Video feeds are capped at 1920×1080 at 15 fps, with no upscaling of lower-resolution sources. On Linux, FFmpeg video stdout goes to an unlinked FIFO for the native
camera reader. This uses system `mkfifo`, `cat`, and `/proc`; the native command
contains only a constant command name and worker-owned numeric FD. Paths and
FFmpeg flags are passed as argv, not shell input. No raw video is written to
disk. The existing provider time, size and duration caps still apply.

For live acceptance, use a roughly ten-minute audio track and measure elapsed
time from completed download to first audible sound in a test group. Also
check disk use while it plays, seek forward and backward through the same
track, and verify the assistant never leaves. Compare warm call and fresh join
separately. Repeat with a seven-second Blindbeat preview and a short video.

### Playback recovery and load limits

- `/vplay` prefers the best available source up to 1080p (1080 → 720 → 480 →
  360 or lower). Both split and progressive files are supported locally. The
  Media API receives a 1080p ceiling and can retry once at its explicit plan
  cap. Existing size and duration limits stay.
- yt-dlp keeps two metadata and two download slots, with bounded, cancellable
  FIFO waiting. Saturating downloads does not take the metadata slots.
- Auto-advance retries a transient track startup once, then moves on. Three
  failed tracks stop the advance and keep the interrupted track and rest of
  the queue for recovery. A rejected or unconfirmed call join is not retried
  by the queue, and a known inaccessible source is not retried.
- An explicit Telegram join FLOOD_WAIT (up to 60 seconds) waits for the full
  account cooldown and retries once in the original call without downloading
  again. Longer or repeated waits are reported; ambiguous joins are not retried.
- During preparation, `/skip` cancels only the captured run and advances the
  queue; `/pause` and `/resume` report that playback is still starting.
- The assistant retries boot authorization with backoff capped at five
  minutes. It never opens a second client on the same SQLite session while
  the failed client is closing. `/ping` uses current connection state.
- Voice lookup does one exact-ID retry and can scan more (including archived)
  dialogs within a deadline. Cached peers are verified to match the exact
  group and cleared when the bot leaves.
- Progress edits skip identical cards, slow down as active groups increase,
  and honor Telegram's exact FLOOD_WAIT deadline before sending again.

On the isolated test VPS, try a low-resolution-only video, queue two good
tracks around a failing one, and use `/skip` and `/pause` during startup.
Then check a late assistant connection, a long dialog list, and simultaneous
searches/downloads. Verify the existing card updates without a burst after a
FLOOD_WAIT; don't deliberately flood the live bot to test this.
