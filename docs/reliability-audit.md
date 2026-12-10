# Combined bot reliability audit

The review covered routing, playback and queue state, MTProto/NTgCalls boundaries, local state, rich cards, media providers, and the Next host updater. Repository-wide TypeScript compilation, existing and new offline regression tests, JavaScript and Bash syntax checks, and the native NTgCalls smoke test were used. These do not prove live Telegram behavior or production readiness.

- Interrupted playback now has its own generation. A delayed reconnect or stop cannot control a newer interruption of the same song. Full room capacity cannot silently evict an interrupted song or its queue.
- Active Now Playing panels use the same serialized edit path for menu taps and playback changes. A rejected acknowledgment edit does not imply the track failed to queue.
- Replied Telegram audio requires a finite, valid size and duration, bounded message lookups, and the same message and media ID on download. Empty downloads are rejected.
- Provider JSON is bounded by decoded size. AniList and PokéAPI have request deadlines and handle unusable data without failing the Telegram handler. A delayed lyrics result is not shown as current if the track changed.
- Commands that need the assistant return an offline status before preparing playback. Group tools explain when an update blocks a command. Owner diagnostics remain enabled independently.
- Shutdown detaches update handlers and cleans up on readiness-file failure. Voice lookup prefers the exact known group ID over a possibly stale public handle.

## Follow-up audit: standalone YouTube and playback lifecycle

- Confirmed group departure and bot shutdown cancel in-progress media preparation. A late native result cannot start playback in an abandoned room, and the exact room's queue and slot are released without affecting others.
- `/status` distinguishes active local yt-dlp from API-backed playback and Telegram/local-file-only mode. Public Shorts and embed links now resolve through canonical YouTube watch IDs.
- The solver fallback is limited to diagnosed solver failures. It does not repeat a request after HTTP 401, 403 or 429, sign-in or restricted-media responses.
- Background card or log failures are caught so they don't surface as an unhandled rejection after playback was already changed.
- Checked dependency advisories for the Node production tree, Bash/JavaScript syntax, the full offline test suite and native 1080p preparation. The available test environment still cannot verify live YouTube WPC/Chromium or Telegram calls.

## Reply anchoring and premium player updates

- Music and group tools replies prefer an exact native reply; on definite target loss they may use another recently observed message in the same chat and forum topic, including a newer one.
- The playing card verifies its current reply target. If the attachment is gone, it sends one newly anchored rich card and retires the old controls without deleting the previous card. Telegram edits cannot switch a message's reply target in place.
- Music group and group-tools sends/edits no longer deliberately fall back to plain text or strip premium emoji on explicit rich-message rejection. An ambiguous replacement send is not repeated. If no eligible visible message is known, the bot does not post an unanchored replacement. Existing interactive group callback cards keep their message identity when required for their buttons; standalone logs and event notices are not command replies.

## Latency improvements

- Exact repeated Media API lookups reuse successful metadata for 30 seconds and lyrics for 45 seconds. Concurrent duplicate requests share one lookup. Local yt-dlp metadata is shared only while a request is in flight, so each later request still sees cookie or proxy edits.
- A slow Voice Chat ID lookup can overlap with the known group handle lookup, but only the exact active group ID is accepted. Moderator permissions are checked live; independent reads and system diagnostics run concurrently.
- Music button actions no longer wait for Telegram's acknowledgment RPC before applying the action or editing the card. This does not reduce download or video encoding time on the VPS.

## Live checks before rollout

In a private test group, check the new build using `/ping`, `/play sample`, the Queue and Now Playing buttons, and `/pause` / `/resume` / `/end`. Check `/grouphelp`, a harmless filter, and a consenting test account for moderation and Undo. On the isolated managed VPS, check `/updatestatus` in DM. Do not install this over the original VenomMusic or standalone PampaRobot service.
