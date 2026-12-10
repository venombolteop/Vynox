#!/usr/bin/env bash
set -euo pipefail
umask 077
if [[ ${1:-} == --deps ]]; then
  command -v apt-get >/dev/null || { echo "--deps requires Debian or Ubuntu." >&2; exit 1; }
  if [[ $EUID == 0 ]]; then
    echo "Run setup as the bot owner, not root." >&2; exit 1
  fi
  sudo apt-get install -y curl ffmpeg aria2
  shift
fi
[[ $# == 0 ]] || { echo "Usage: npm run setup:youtube -- [--deps]" >&2; exit 1; }

[[ $(uname -s) == Linux ]] || { echo "This installer supports Linux. Elsewhere, set VM_YTDLP_BIN to an official yt-dlp installation." >&2; exit 1; }
version=2026.12.06
case "$(uname -m)" in
  x86_64) asset=yt-dlp_linux; digest=babeaad74de6d6457ea026b3934fff8de57e0d65a353d93895957af07c427046 ;;
  aarch64|arm64) asset=yt-dlp_linux_aarch64; digest=08f4e51c5b8ed97db1a9ee4b0a30d4865472223f8ebb8684dc343f726e2cac31 ;;
  *) echo "Unsupported CPU. Install an official yt-dlp build and set VM_YTDLP_BIN." >&2; exit 1 ;;
esac
for cmd in node curl sha256sum ffmpeg ffprobe; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd. Install Node 24, or use --deps for curl and FFmpeg on Debian/Ubuntu." >&2; exit 1; }
done
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || { echo "Node.js 24 is required." >&2; exit 1; }
ffmpeg -version >/dev/null
ffprobe -version >/dev/null
state=$(node --env-file-if-exists=.env -p 'require("node:path").resolve(process.env.VM_STATE_DIR || "state")')
root="$state/youtube"
dest="$root/bin"
secure_dir() {
  [[ ! -L $1 ]] || { echo "Refusing a symlink in YouTube setup." >&2; exit 1; }
  mkdir -p -- "$1"
  chmod 0700 -- "$1"
}
for dir in "$root" "$dest" "$root/cookies" "$root/proxy"; do secure_dir "$dir"; done
create_once() {
  [[ ! -L $1 && ( ! -e $1 || -f $1 ) ]] || { echo "Expected a regular private YouTube configuration file." >&2; exit 1; }
  if [[ ! -e $1 ]]; then (set -o noclobber; printf '%s' "$2" > "$1"); fi
  chmod 0600 -- "$1"
}
create_once "$root/cookies/cookies.txt" ''
create_once "$root/proxy/proxy.txt" ''
create_once "$root/settings.json" '{"maxHeight":2160,"fragments":4,"aria2c":true}'
bin="$dest/yt-dlp"
[[ ! -L $bin ]] || { echo "Refusing to replace a yt-dlp symlink." >&2; exit 1; }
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
[[ $("$bin" --ignore-config --no-plugin-dirs --version) == "$version" ]] || { echo "yt-dlp version verification failed." >&2; exit 1; }
if [[ -x /usr/bin/aria2c ]] && /usr/bin/aria2c --version >/dev/null 2>&1; then
  echo "aria2c detected; eligible direct downloads can use it."
else
  echo "aria2c not available; native parallel downloads will be used."
fi
printf 'yt-dlp %s verified. The bot finds it automatically in its state directory.\n' "$version"
printf 'Optional cookies: %s\nOptional proxy: %s\nYouTube settings: %s\n' "$root/cookies/cookies.txt" "$root/proxy/proxy.txt" "$root/settings.json"
