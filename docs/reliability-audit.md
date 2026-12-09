# Combined bot reliability audit

The review covered routing, playback and queue state, MTProto/NTgCalls boundaries, local state, rich cards, media providers, and the Next host updater. Repository-wide TypeScript compilation, existing and new offline regression tests, JavaScript and Bash syntax checks, and the native NTgCalls smoke test were used. These do not prove live Telegram behavior or production readiness.

- Interrupted playback now has its own generation. A delayed reconnect or stop cannot control a newer interruption of the same song. Full room capacity cannot silently evict an interrupted song or its queue.
- Active Now Playing panels use the same serialized edit path for menu taps and playback changes. A rejected acknowledgment edit does not imply the track failed to queue.
- Replied Telegram audio requires a finite, valid size and duration, bounded message lookups, and the same message and media ID on download. Empty downloads are rejected.
- Provider JSON is bounded by decoded size. AniList and PokéAPI have request deadlines and handle unusable data without failing the Telegram handler. A delayed lyrics result is not shown as current if the track changed.
- Commands that need the assistant return an offline status before preparing playback. Group tools explain when an update blocks a command. Owner diagnostics remain enabled independently.
- Shutdown detaches update handlers and cleans up on readiness-file failure. Voice lookup prefers the exact known group ID over a possibly stale public handle.

## Live checks before rollout

In a private test group, check the new build using `/ping`, `/play sample`, the Queue and Now Playing buttons, and `/pause` / `/resume` / `/stop`. Check `/grouphelp`, a harmless filter, and a consenting test account for moderation and Undo. On the isolated managed VPS, check `/updatestatus` in DM. Do not install this over the original VenomMusic or standalone PampaRobot service.
