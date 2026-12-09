# Voice Chat acceptance checks

Local automated tests exercise the permission and state logic, media fixtures, rich card markup and the bridge with a stubbed Telegram answer. The native smoke command loads the actual Node addon and generates a group-call handshake payload. Neither proves audio reaches a live Telegram call.

1. Confirm the repository and test group stay private. For the first test, set `VM_ALLOWED_CHAT_IDS` to the test group only. Use an independent test bot, playback assistant and state directory. Do not deploy over the original VenomMusic.
2. Use an existing allowed test supergroup. Add the bot and assistant, allow the assistant to speak, and start a Voice Chat from Telegram. Run `npm run assistant:login` on the test host; verify it finds the group. The bot does not create an invite link or autojoin groups.
3. Set `VM_TEST_AUDIO` to a trusted local audio file. Reply or send `/play sample` in the allowed group; listen for clear audio as a second participant. Check `/now`, Pause, Resume and Stop. Stop should remove only the assistant, not end the group call.
4. Queue two tracks; let the first end, then test Skip. Verify the second starts once and an old button cannot control a newer track. Test rejection from an ordinary member who did not request that track.
5. Close Voice Chat during playback. Verify the bot reports the interruption, preserves the interrupted track and its position, and does not repeatedly rejoin. Restart the call and run `/reconnect`; verify audio resumes near the saved offset.
6. Configure the existing media API and test a title query, a single track URL, a playlist and lyrics. Check the no-result and API-down paths. Playback prepares a bounded audio file first; live broadcasts and long tracks are not supported by this first build.
7. Test rich cards on Telegram Android and check that supported custom emoji remain visible after an in-place edit. Standard emoji are used when no verified document IDs are supplied.

8. Reply with `/play` to an accessible audio file and to a voice note. Verify a protected or cross-chat reply is rejected. Try an external catalogue track URL and verify the bot makes the requester pick a YouTube match rather than silently playing one.
9. Try `/vplay` with a short YouTube clip and hear audio while confirming the picture updates. Test natural end and Stop. This test profile is bounded to 320×180 at 15 fps for up to three minutes; it is not live broadcasting.
10. With two queued tracks, test `/loop`, `/shuffle`, `/remove` and `/clearqueue`. Test `/seek 0:20` followed by a native EOF and ensure only one next track starts. Try `/playmode admins` and confirm a member cannot queue a track via a search button opened before the change.

11. Test `/ping` in a group and the bot's DM. Try a group with no Voice Chat or an offline assistant: the bot should explain the failure and remain responsive. Confirm the configured logger receives one startup card with both identities.

12. In the group and bot DM, open `/start`, `/help`, and `/help seek`. Tap Previous/Next, All Topics and Home. Confirm the original card edits in place and a different group member cannot steer that person's menu.
13. Set `VM_SMART_EMOJI_FILE` and verify premium icons on the start/help buttons, status and startup tables, errors, playback controls and progress. If the catalogue only has one progress glyph, the normal segmented progress bar must remain readable.
