#!/usr/bin/env bash
set -euo pipefail
umask 022

[[ $(uname -s) == Linux ]] || { echo "This installer supports Linux. Elsewhere, set VM_YTDLP_BIN to an official yt-dlp installation." >&2; exit 1; }
version=2026.12.06
case "$(uname -m)" in
  x86_64) asset=yt-dlp_linux; digest=babeaad74de6d6457ea026b3934fff8de57e0d65a353d93895957af07c427046 ;;
  aarch64|arm64) asset=yt-dlp_linux_aarch64; digest=08f4e51c5b8ed97db1a9ee4b0a30d4865472223f8ebb8684dc343f726e2cac31 ;;
  *) echo "Unsupported CPU. Install an official yt-dlp build and set VM_YTDLP_BIN." >&2; exit 1 ;;
esac
for cmd in curl sha256sum ffmpeg ffprobe; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd. Install curl and FFmpeg using your OS package manager." >&2; exit 1; }
done
dest=${VM_YTDLP_INSTALL_DIR:-"$HOME/.local/share/venommusic-next/youtube/bin"}
[[ $dest == /* ]] || { echo "VM_YTDLP_INSTALL_DIR must be absolute." >&2; exit 1; }
mkdir -p -- "$dest"
bin="$dest/yt-dlp"
verify() { printf '%s  %s\n' "$digest" "$1" | sha256sum --check --status; }
if ! [[ -x $bin ]] || ! verify "$bin"; then
  tmp=$(mktemp "$dest/.yt-dlp.XXXXXXXX")
  trap 'rm -f -- "$tmp"' EXIT
  curl --disable --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
    --connect-timeout 10 --max-time 120 --retry 2 --output "$tmp" \
    "https://github.com/yt-dlp/yt-dlp/releases/download/$version/$asset"
  verify "$tmp" || { echo "yt-dlp checksum mismatch; existing installation was not changed." >&2; exit 1; }
  chmod 0755 "$tmp"
  "$tmp" --ignore-config --no-plugin-dirs --version
  mv -fT -- "$tmp" "$bin"
fi
printf 'yt-dlp %s is ready. To explicitly select standalone mode in the bot environment:\n' "$version"
printf 'VM_MEDIA_MODE=local\nVM_YTDLP_BIN=%s\n' "$bin"
