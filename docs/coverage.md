# Migration coverage

This is a private rebuild, not an in-place update to the original Python bot. All bot and assistant code runs on Node/TypeScript; NTgCalls and FFmpeg are native dependencies. The existing, separately operated media API remains optional for the local audio smoke test and is required for external search and downloads.

| Area | Port status |
| --- | --- |
| Telegram identity | Separate bot + named playback assistant, locally authorized using mtcute. No Bot API, production session copying, or autojoining groups. |
| Audio and data | Local test audio, YouTube query/link/playlist via existing API, Telegram replied audio/voice, lyrics text. |
| Other platforms | Spotify, Apple Music, SoundCloud, JioSaavn and legacy Resso single-track metadata → confirmed playable YouTube match. No direct stream claims; unavailable pages fail with an explanation. |
| Video | Short on-demand YouTube video via `/vplay`, 320×180, 15 fps, at most 3 minutes. No 4K or live video integration. |
| Queue | Per-group ordering, bounded batch playlist intake, pause/resume, seek, skip/stop, shuffle/remove/clear, loop, unique skip votes, manual reconnect. Queue does not persist across process restarts. |
| Access | All supported groups where the bot is a member; requester/admin controls and optional per-group admin-only play mode. |
| UI | Pampa-style Telegram rich quotes, tables, custom emoji and callback buttons. Same-message updates; Android appearance needs a live check. |
| Tests | Actual Node addon and FFmpeg smoke, mocked Telegram voice signaling, catalogue fixtures and queue state tests. No live microphone/media transmission was confirmed by these tests. |

Still separate: third-party playlist/album parity, radio/live ingest, synced lyric timing UI, multi-assistant assignment and production storage migration. Unrelated plugins such as AI and arbitrary remote developer execution are not automatically ported. Do not switch production until a private Telegram test passes.

## Pampa group tools

Imported the MTProto feature code from private PampaRobot revision `dde952e6e11bd14886b50011d8b679e88f60dab3`, preserving permissions, topic scope, and source/media validation. This is one bot, not a second process. The Next assistant only handles Voice Chat. The handler namespaces separate music and Pampa buttons; force-subscribe is still checked before group commands. Next alone owns `/update`, `/updatestatus`, startup notification, bot session and `/start`. Pampa group controls are at `/groupsettings`, while music settings keep `/settings`. `/end` stops music; `/stop <name>` and `/stopfilter <name>` remove group filters. `/grouphelp <command>` opens group usage.

No Pampa deployment helper, data transfer, tokens, SQLite state or private catalogs are included. Admin rights and logger/report destinations must be verified separately for Next. No automatic welcome messages, consistent with standalone PampaRobot. Artwork providers and Telegram custom emoji visibility still depend on Telegram and provider availability.

Private test group: with your test bot and assistant, grant the bot only the required moderation rights. Check `/start → Group Tools → Bans & kicks`, `/grouphelp filter`, `/info`, `/stats`, `/play sample` and a reply-based `/kang`. Test reports, filters and moderation Undo with a consenting test account and dedicated test logger before changing a real group. Use `/logs file` in the owner's DM if something fails.
