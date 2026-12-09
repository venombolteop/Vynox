# Migration coverage

This is a private rebuild, not an in-place update to original VenomMusic. All bot and assistant code runs on Node/TypeScript; NTgCalls and FFmpeg are native dependencies. The existing, separately operated media API remains optional for the local audio smoke test and is required for external search and downloads.

| Area | Port status |
| --- | --- |
| Telegram identity | Separate bot + named playback assistant, locally authorized using mtcute. No Bot API, production session copying, or autojoining groups. |
| Audio and data | Local test audio, YouTube query/link/playlist via existing API, Telegram replied audio/voice, lyrics text. |
| Other platforms | Spotify, Apple Music, SoundCloud, JioSaavn and legacy Resso single-track metadata → confirmed playable YouTube match. No direct stream claims; unavailable pages fail with an explanation. |
| Video | Short on-demand YouTube video via `/vplay`, 320×180, 15 fps, at most 3 minutes. No 4K or live video integration. |
| Queue | Per-group ordering, bounded batch playlist intake, pause/resume, seek, skip/stop, shuffle/remove/clear, loop, unique skip votes, manual reconnect. Queue does not persist across process restarts. |
| Access | All groups by default; optional allowlist, requester/admin controls, persistent admin-only play mode when selected. |
| UI | Pampa-style Telegram rich quotes, tables, custom emoji and callback buttons. Same-message updates; Android appearance needs a live check. |
| Tests | Actual Node addon and FFmpeg smoke, mocked Telegram voice signaling, catalogue fixtures and queue state tests. No live microphone/media transmission was confirmed by these tests. |

Still separate: third-party playlist/album parity, radio/live ingest, synced lyric timing UI, multi-assistant assignment and production storage migration. Unrelated plugins such as AI, greetings, and arbitrary remote developer execution are not automatically ported. Do not switch production until a private Telegram test passes.
