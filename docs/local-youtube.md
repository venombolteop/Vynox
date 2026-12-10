# YouTube without the Venom Media API

On a Linux x86-64 or ARM64 host, with Node.js 24, FFmpeg (including ffprobe), curl and sha256sum already installed:

```sh
npm run setup:youtube
```

The setup installs a checksum-pinned official yt-dlp binary (with the YouTube JS components), without sudo or a system Python install. The downloader uses the same Node.js executable as the bot. The setup is idempotent and does not edit .env or restart the service.

- **Normal self-host:** if running and installing as the same OS user, leave `VM_MEDIA_URL` empty and `VM_MEDIA_MODE=auto`. The bot finds yt-dlp in that user's default install directory.
- **Existing API setup:** leave the current environment alone and keep running through the API, or set `VM_MEDIA_MODE=local` to switch YouTube to yt-dlp. A configured API can still supply lyrics in local mode. An API outage doesn't silently switch network routes.
- **Hardened systemd or a container:** use a stable absolute install path visible to the service (not under a blocked home directory or a replaceable release directory), or mount a verified binary into the container. Set `VM_YTDLP_INSTALL_DIR` during setup to install into that directory, and put the printed `VM_YTDLP_BIN` in the service environment. For example, provision a stable directory under `/opt`, install there, and make the binary readable/executable but not writable by the bot user. Restart only your test service after changing the environment.

## Faster downloads
Native yt-dlp fetches up to four DASH/HLS fragments in parallel. Set `VM_YTDLP_FRAGMENTS=1` on a fragile connection or up to `6` on a host you can monitor. For video, a single 360p file is preferred when available, avoiding separate downloads and a merge.

Optional: install aria2 from your Linux package manager and set `VM_YTDLP_ARIA2C_BIN=/usr/bin/aria2c` in the bot environment. It can use up to four connections for an eligible direct HTTP(S) file. Fragmented streams, cookie/proxy downloads and hosts without an executable aria2c keep using native yt-dlp. No package or service is installed automatically for aria2c.

This tunes download latency only in local mode. The bot still waits for media preparation and Voice Chat; YouTube, disk, conversion and network speed determine startup time. It is not a guarantee of instant playback.

## Optional cookies and proxy

- `VM_YTDLP_COOKIES`: path to your own YouTube-only Netscape cookies export, outside the checkout and readable by the bot user (`chmod 600`). It is copied to a private temporary directory per subprocess and is never written back. Do not upload cookies to Telegram, GitHub, or support. Cookies act like an account login; starting without them is safer.
- `VM_YTDLP_PROXY`: optional trusted operator-supplied HTTP(S) or SOCKS proxy, e.g. `socks5h://127.0.0.1:1080`. If authentication is needed, percent-encode credentials. Keep the environment file private. With a proxy configured, errors do not cause a retry over the direct route. These settings apply only to yt-dlp, not Telegram or API requests.

Try `/play <song or YouTube watch link>`, `/vplay <short YouTube video>` and `/playlist <public YouTube playlist URL>` in a test Voice Chat with the assistant online. Local YouTube playback accepts public non-live tracks (audio up to 12 minutes, video up to 3 minutes, up to 64 MiB input, first 15 playlist items). Algorithmic Mixes, private or restricted media, and live streams aren't supported. Without an API URL, lyrics are unavailable; Telegram file playback is unaffected.

Deployments may be unable to fetch some sources because YouTube availability depends on the content, network and hosting IP. Test on the destination host before relying on it, and use content you have permission to play. See the [upstream yt-dlp EJS notes](https://github.com/yt-dlp/yt-dlp/wiki/EJS) and [cookie format FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ).
