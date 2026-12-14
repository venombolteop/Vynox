# Playback reference audit

References: [Original Python bot, 83516a1](https://github.com/venombolteop/VenomMusic/tree/83516a144efd4a605f119bd1cae253039fdb5733), [TheTeamVivek/YukkiMusic dev (Go), ae5171a](https://github.com/TheTeamVivek/YukkiMusic/tree/ae5171aadd4f1a36b833b95d4fb8cc8682894060), and the Venom Media API's published response contract as implemented in its `errors.py`, `routers/media.py`, and `ytdlp_runner.py`. The references remain unchanged. Next still uses TypeScript, mtcute/MTProto and NTgCalls.

| Area | Reference behavior reviewed | Next behavior and remaining differences |
|---|---|---|
| Command entry and chat state | Go's `cmd/app`, `internal/modules/handlers.go`, and `internal/core/chat_state.go` separate message intake, admission, and assistant readiness. | The shared command parser and owner-only diagnostics distinguish update receipt, group command routing, and a confirmed reply. This cannot prove Telegram delivered a missing historical update. No change to group privacy or roles. |
| Platform registry | Go separates platform discovery/lookup from fetching media; the legacy bot uses provider-specific adapters. | Next supports public streaming metadata to matched YouTube tracks for Spotify, Apple Music, SoundCloud, JioSaavn, and Resso. This is not direct streaming from those catalog services or full cross-platform playlist parity. An ID-only legacy Resso link that returns 502 provides no title to match. |
| Provider failure | Venom Media API may return HTTP 400 with a structured extraction or download code. A 400 alone does not say why extraction failed. | Decode only a capped JSON error envelope and record known codes and safe error references. Retry operational 400s such as `timeout` or `no_format` through an already configured local provider. Leave access/auth/rate-limit, ambiguous rejection, and unknown 400s terminal. No raw body or credentials are retained. Track-specific 400s do not open a shared backoff. |
| Queues and failed startup | Go's room and queue code isolate chat state, and the play flow controls retries and cleanup separately. | Startup can advance past up to two confirmed unavailable items before trying the next queued track. It stops on voice join, host, and ambiguous failures and preserves the remaining queue. It does not retry rejected access for the same track. |
| In-flight download/join | Go's `playReq.download` binds cancellation to the pending download. | `/end` lets the requester or an admin cancel the exact startup token during download/join without waiting behind it. A stale authorization cannot cancel a replacement. A room-specific admission also prevents a late source lookup from starting playback after /end; shared reads for other rooms remain intact. |
| Native bridge / cards | Go has dedicated native bridge and rich messaging modules. | Next keeps native voice smoke coverage, separate group tools, existing rich replies and premium emoji. Native initialization is not proof of a live Telegram call or Android rendering. |

## Race regressions

- A queued admission prepared before `/end` used to start after the cancellation unwound. The room blocks that admission until serialized cleanup is done.
- Confirmed departure invalidates any source lookup for the old group membership. A late read cannot submit work after a re-add. The final admission check runs inside the per-room queue lock.
- A failed first track with no active audio or pending queue no longer keeps the updater busy forever. Pending playlists and actually interrupted playback still count as occupied.

## Before production rollout

On a test bot/VPS, run plain and addressed `/ping` and `/play` in a multi-bot group and verify owner `/logs file` can distinguish delivery, handler, and reply. Then test a playable YouTube track, a mixed-validity playlist, Apple Music and JioSaavn lookup followed by selected-track playback, and `/end` during a slow download. Confirm the original Python service was not changed. Do not treat a metadata success or simulated Voice Chat as a production playback result.
