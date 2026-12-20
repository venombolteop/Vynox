# YouTube without the Venom Media API

On Linux x86-64 or ARM64 with Node.js 24, run this as the same OS user that runs the bot:

```sh
npm run setup:youtube
```

If you still need FFmpeg, curl or aria2 on Debian/Ubuntu, run `npm run setup:youtube -- --deps` from a non-root account with sudo permission. Setup verifies Node, FFmpeg, ffprobe and the checksum and version of the official yt-dlp binary. It creates writable private config files without overwriting their contents. It does not edit .env, restart Telegram, or run on each bot update.

The bot and installer use the same persistent `VM_STATE_DIR` (default: `./state`), so you don't need to set binary, cookie, proxy, or aria2c paths in .env.

| Relative to `VM_STATE_DIR` | What to put there |
| --- | --- |
| `youtube/cookies/cookies.txt` | Optional YouTube-only Netscape cookie export. Leave blank if not needed. |
| `youtube/proxy/proxy.txt` | Optional single HTTP(S) or SOCKS proxy URL. Percent-encode credentials. Leave blank for direct connections. |
| `youtube/settings.json` | Default: `{"maxHeight":2160,"fragments":4,"aria2c":true}`. |
| `youtube/bin/yt-dlp` | Installed and verified automatically. |

Cookies and proxy files must be owned by the runtime user or otherwise readable only by that user (mode 0600). They're read at request time and never written back or sent to Telegram or GitHub. Don't share them. If migrating from `VM_YTDLP_COOKIES` or `VM_YTDLP_PROXY`, populate the files before removing those old entries. Local requests refuse to proceed while the legacy credential entries are set, so a previously proxied host does not silently go direct.

**API mode:** Keep `VM_MEDIA_MODE=auto` and `VM_MEDIA_URL` set if you're already using the Media API. Choose `VM_MEDIA_MODE=local` to use yt-dlp for YouTube; a configured API can still supply lyrics. If there's no API URL and the binary is installed, auto selects local. With both installed, auto tries the API first, then uses local yt-dlp for network errors, API timeouts or server errors. Authorization failures and other client rejections do not trigger fallback. Keyword searches can also fall through on an empty result when the key-free chain below is available. Lyrics remain API-only. Set `VM_MEDIA_MODE=api` to opt out entirely.

**Managed systemd:** Use the service's actual user and state directory. For the stock managed Vynox unit those are `venom-next` and `/var/lib/venommusic-next`. From a checkout containing the updated script, if the managed Node 24 runtime is in its standard migration location:

```sh
sudo -u venom-next env PATH=/opt/venommusic-next-node24/bin:/usr/bin:/bin \
  VM_STATE_DIR=/var/lib/venommusic-next bash -s < scripts/setup-youtube.sh
```

For other systemd hosts or containers, adapt the runtime user, Node path and persistent volume. Restart your test bot if you change the backend or `settings.json`. Cookie and proxy edits take effect on the next new request.

After setup, the bot owner’s DM `/status` shows the selected YouTube source separately from the tools detected on the bot host. In `auto` mode a configured Media API stays primary. The status card shows when the local fallback is configured. A detected tool is not a live YouTube or Telegram connectivity check.

In auto mode, search allows up to 12 seconds for the API and 25 seconds for local yt-dlp if needed. Link lookup uses 15/25 seconds and playlists 20/35 seconds. Downloads and clips have separate bounded deadlines. If the search providers time out, try a known public YouTube link to distinguish search from direct track lookup. Failed `/play` attempts are in the owner’s `/logs file` even when Telegram playback logging is disabled.

## Key-free keyword search as a last fallback

In auto mode, a configured Media API goes first. If normal keyword lookup is unavailable or returns no playable candidates, the bot tries local yt-dlp, then the public YouTube search page if yt-dlp returns no usable candidates or fails with an eligible error. In local mode, the order is yt-dlp then the public page. API-only mode never calls the page. Existing API client rejections, yt-dlp rate limits, login requirements, and access denials are not retried through the public page.

- Enabled by default when local yt-dlp is configured; set `"fastSearch": false` in the bot's existing `VM_STATE_DIR/youtube/settings.json` and reload to turn it off. No API key, Python package, or account is required for the public page; yt-dlp is still required for playback.
- yt-dlp still uses the saved cookie file. A valid cookie file no longer disables the guest web lookup, which sends no credentials. A nonempty proxy file or an invalid private configuration suppresses direct web search.
- Only the configured Telegram owner's DM `/search` can try a signed-in YouTube page after a clean guest miss. It uses scoped, unexpired cookies from the same private file and never follows redirects. Its results are not shared with groups or cached. Set `"fastSearchCookies": false` to disable just this private preview; guest fallback and yt-dlp are unchanged. Guest transport failure, rate limits, and access denials do not trigger a signed-in retry.
- Each web request has a 4.5-second deadline, a 4 MiB response limit, limited concurrency and backoff. Guest results use a 90-second in-memory cache. It does not autoplay low-confidence matches. A match is not proof of playback.
- Direct links, playlists, downloads and lyrics do not use this feature. Owner-DM `/status` displays what is configured, not a live connectivity test.

## Managed bot updates

On the managed systemd updater, both a Telegram `/update` that installs a new release and an automatic release update start the same provisioner after Telegram readiness. It runs as the bot user, verifies tools in the service's persistent state directory, and refreshes local playback configuration in the running bot. The Media API remains the primary YouTube source in `auto` mode if configured. A verified local install can become available as its fallback without another restart. Cookies, proxy and existing settings are retained.

The updater does not run sudo or install system packages from Telegram. If a host lacks unzip, Python 3.11+, Xvfb, xauth or Chromium libraries, or cannot download Chromium, the owner’s DM `/status` shows the incomplete setup while existing playback remains available. Install missing OS prerequisites once on the VPS. Partial setups are throttled and checked again after the cooldown while idle. `VM_AUTO_MEDIA_SETUP=0` opts out. An already-current `/update` does not restage the bot; a running managed bot still checks incomplete provisioning periodically.

## Full one-command setup

On a supported Debian/Ubuntu test VPS with Node 24, Python 3.11+ and sudo access, run as the non-root bot owner:

```sh
npm run setup:youtube:full
```

This installs the OS dependencies (including FFmpeg, aria2, Xvfb and xauth), verified yt-dlp and JS runtimes, then WPC with Playwright Chromium. It enables a previously unset WPC setting only after installation checks succeed, and preserves any explicit `"wpc": false`. If the browser install fails, the ordinary downloader and JS runtimes remain installed. The command does not change backend mode or restart the bot; restart the test service to pick up changes.

For a managed service account without sudo, provision the OS packages and Chromium shared libraries first, then use `npm run setup:youtube:full -- --no-deps` as that account with its persistent `VM_STATE_DIR`. Basic and component-only commands are still available.

## JavaScript solvers and player clients

Node 24 works out of the box. To install checksum-verified Deno, Bun and QuickJS-NG in the same persistent state directory, run:

```sh
npm run setup:youtube -- --runtimes
```

`--runtimes` can be combined with `--deps`. The bot detects executables under `youtube/bin/`; yt-dlp prioritizes Deno, Node, QuickJS and Bun. Bun is optional and pinned to a version supported by yt-dlp. On a diagnosed signature-solving failure the bot may try the next solver once within the original time limit, but not on HTTP 403, login or private-video failures. [Upstream runtime notes](https://github.com/yt-dlp/yt-dlp/wiki/EJS).

YouTube watch requests try the upstream default clients plus TV, Samsung TV, Web and Mobile Web. Override the list in `settings.json` if a host needs a smaller set, for example `"playerClients": ["default","tv","tv_samsung","web","mweb"]`. yt-dlp can skip clients incompatible with the current credentials. Search and flat playlist listing don't launch player-client fallbacks.

## Optional WPC PO Token provider

WPC uses an experimental [upstream browser plugin](https://github.com/coletdjnz/yt-dlp-getpot-wpc) and is off by default. On Linux, install a Python 3.11–3.14 interpreter with venv and ensurepip. Setup prefers Python 3.12, then 3.11, 3.13 and 3.14. It checks the versioned binaries even if the default `python3` is still 3.10; it does not change system Python. On supported Debian/Ubuntu hosts with sudo permission for OS packages, the setup can install Playwright-managed Chromium and its dependencies. Run as the non-root bot user with the same persistent state directory:

```sh
npm run setup:youtube:wpc -- --playwright --deps
```

If OS dependencies (including Xvfb and xauth) are already installed, omit `--deps`. If you already have system Chrome or Chromium under `/usr/bin` too, run `npm run setup:youtube:wpc` without flags. Playwright only provisions the browser; WPC drives it with nodriver. [Playwright browser installation](https://playwright.dev/python/docs/browsers).

Then add `"wpc": true` to `youtube/settings.json` and restart the test bot. The isolated WPC environment is used only for public watch requests without configured cookies or a proxy. The bot does not start a separate direct browser for proxied traffic and does not disable Chromium's sandbox. Leave WPC off if the host cannot launch a sandboxed browser.

## Quality and speed

- Local `/vplay` selects a YouTube video at least **1080p**, up to **2160p** by default. Set `maxHeight` to `4320` to allow 8K downloads, or `1080` to keep source downloads smaller. A source below 1080p is not used. Telegram gets a **1080p, 15 fps input**; viewers' received quality depends on Telegram, bandwidth and clients. API mode is unchanged.
- `/play` and `/vplay` accept sources up to **3 hours**. Vynox caps compressed downloads at **512 MiB for audio** and **2 GiB for video**, including supported Telegram posts. It decodes from the temporary compressed file instead of writing raw frames to disk. YouTube videos over 30 minutes request up to 480p to keep startup and disk use bounded; shorter videos retain their existing quality preference.
- In API/auto mode, the separately hosted Venom Media API also needs `VENOM_MAX_SECONDS=10800` (its default is 1800). Set this in the API service environment and restart the API service. A provider duration rejection is not silently retried through another source.
- `/seek` accepts seconds, `m:ss`, or `h:mm:ss`. Actual playback also depends on the source, download limits, and available disk space.
- Audio uses the best available source and is not converted to MP3 on the way to the player. Telegram Voice Chat still encodes its own stream, so received quality is not the original file bitrate.
- By default, native yt-dlp downloads four DASH/HLS fragments in parallel. Set `fragments` from 1 to 6. When `/usr/bin/aria2c` is installed, eligible direct files can use it. Fragmented, cookie and proxy requests stay native. An invalid or failed configured proxy does not retry over a direct network route.
- Try `/play <song>`, `/vplay <short public HD video>`, and `/playlist <public YouTube playlist URL>` with the assistant online. The first 15 playlist entries are read. Private/restricted media, live streams and algorithmic Mixes are not supported. Without an API URL, lyrics are unavailable. Use content you have permission to play.

See the [upstream yt-dlp EJS guide](https://github.com/yt-dlp/yt-dlp/wiki/EJS) and [cookie format FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ).
