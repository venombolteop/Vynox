# Voice Chat acceptance checks

Local automated tests exercise the permission and state logic, media fixtures, rich card markup and the bridge with a stubbed Telegram answer. The native smoke command loads the actual Node addon and generates a group-call handshake payload. Neither proves audio reaches a live Telegram call.

1. Confirm the repository and test group stay private. Use an independent test bot, playback assistant and state directory. Do not deploy over the original VenomMusic.
2. Use an existing allowed test supergroup. Add the bot and assistant, allow the assistant to speak, and start a Voice Chat from Telegram. Run `npm run assistant:login` on the test host; verify it finds the group. The bot does not create an invite link or autojoin groups.
3. Set `VM_TEST_AUDIO` to a trusted local audio file. Reply or send `/play sample` in the allowed group; listen for clear audio as a second participant. Check `/now`, Pause, Resume and Stop. Stop should remove only the assistant, not end the group call.
4. Queue two tracks; let the first end, then test Skip. Verify the second starts once and an old button cannot control a newer track. Test rejection from an ordinary member who did not request that track.
5. Close Voice Chat during playback. Verify the bot reports the interruption, preserves pending tracks and does not repeatedly rejoin. Restart the call and check a new command.
6. Configure the existing media API and test a title query, a single track URL, a playlist and lyrics. Check the no-result and API-down paths. Playback prepares a bounded audio file first; live broadcasts and long tracks are not supported by this first build.
7. Test rich cards on Telegram Android and check that supported custom emoji remain visible after an in-place edit. Standard emoji are used when no verified document IDs are supplied.
