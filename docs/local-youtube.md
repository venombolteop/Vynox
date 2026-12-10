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

**API mode:** Keep `VM_MEDIA_MODE=auto` and `VM_MEDIA_URL` set if you're already using the Media API. Choose `VM_MEDIA_MODE=local` to use yt-dlp for YouTube; a configured API can still supply lyrics. If there's no API URL and the binary is installed, auto selects local. API playback settings and limits are unchanged.

**Managed systemd:** Use the service's actual user and state directory. For the stock managed Next unit those are `venom-next` and `/var/lib/venommusic-next`. From a checkout containing the updated script, if the managed Node 24 runtime is in its standard migration location:

```sh
sudo -u venom-next env PATH=/opt/venommusic-next-node24/bin:/usr/bin:/bin \
  VM_STATE_DIR=/var/lib/venommusic-next bash -s < scripts/setup-youtube.sh
```

For other systemd hosts or containers, adapt the runtime user, Node path and persistent volume. Restart your test bot if you change the backend or `settings.json`. Cookie and proxy edits take effect on the next new request.

## Quality and speed

- Local `/vplay` selects a YouTube video at least **1080p**, up to **2160p** by default. Set `maxHeight` to `4320` to allow 8K downloads, or `1080` to keep source downloads smaller. A source below 1080p is not used. Telegram gets a **1080p, 15 fps input**; viewers' received quality depends on Telegram, bandwidth and clients. API mode is unchanged.
- Source clips are limited to 3 minutes and 384 MiB for video, and 12 minutes and 64 MiB for audio. The current voice backend needs temporary raw frames (up to about 8.4 GB for three minutes at 1080p); the bot reserves space before writing and deletes the files after use. 2160p and 4320p fetches can make playback *slower*, so try 1080 first if startup time matters.
- By default, native yt-dlp downloads four DASH/HLS fragments in parallel. Set `fragments` from 1 to 6. When `/usr/bin/aria2c` is installed, eligible direct files can use it. Fragmented, cookie and proxy requests stay native. An invalid or failed configured proxy does not retry over a direct network route.
- Try `/play <song>`, `/vplay <short public HD video>`, and `/playlist <public YouTube playlist URL>` with the assistant online. The first 15 playlist entries are read. Private/restricted media, live streams and algorithmic Mixes are not supported. Without an API URL, lyrics are unavailable. Use content you have permission to play.

See the [upstream yt-dlp EJS guide](https://github.com/yt-dlp/yt-dlp/wiki/EJS) and [cookie format FAQ](https://github.com/yt-dlp/yt-dlp/wiki/FAQ).
