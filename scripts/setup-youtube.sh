#!/usr/bin/env bash
set -euo pipefail
umask 077
deps=false
runtimes=false
while (( $# )); do
  case $1 in
    --deps) deps=true ;;
    --runtimes) runtimes=true ;;
    *) echo "Usage: npm run setup:youtube -- [--deps] [--runtimes]" >&2; exit 1 ;;
  esac
  shift
done
if "$deps"; then
  command -v apt-get >/dev/null || { echo "--deps requires Debian or Ubuntu." >&2; exit 1; }
  if [[ $EUID == 0 ]]; then
    echo "Run setup as the bot owner, not root." >&2; exit 1
  fi
  packages=(curl ffmpeg aria2)
  if "$runtimes"; then packages+=(unzip); fi
  sudo apt-get install -y "${packages[@]}"
fi

[[ $(uname -s) == Linux ]] || { echo "This installer supports Linux. Elsewhere, set VM_YTDLP_BIN to an official yt-dlp installation." >&2; exit 1; }
version=2026.12.06
machine=$(uname -m)
case "$machine" in
  x86_64) asset=yt-dlp_linux; digest=babeaad74de6d6457ea026b3934fff8de57e0d65a353d93895957af07c427046 ;;
  aarch64|arm64) asset=yt-dlp_linux_aarch64; digest=08f4e51c5b8ed97db1a9ee4b0a30d4865472223f8ebb8684dc343f726e2cac31 ;;
  *) echo "Unsupported CPU. Install an official yt-dlp build and set VM_YTDLP_BIN." >&2; exit 1 ;;
esac
for cmd in node curl sha256sum ffmpeg ffprobe; do
  command -v "$cmd" >/dev/null || { echo "Missing $cmd. Install Node 24, or use --deps for curl and FFmpeg on Debian/Ubuntu." >&2; exit 1; }
done
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || { echo "Node.js 24 is required." >&2; exit 1; }
if "$runtimes"; then
  command -v unzip >/dev/null || { echo "--runtimes requires unzip; install it or use --deps." >&2; exit 1; }
fi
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
if "$runtimes"; then
  # Release checksums from the maintainers' GitHub release assets. Bun is
  # optional and pinned to the last version supported by this yt-dlp release.
  deno_ver=2.6.10 bun_ver=1.3.14 qjs_ver=0.13.0
  case $machine in
    x86_64)
      deno_arch=x86_64 bun_arch=x64-baseline qjs_arch=x86_64
      deno_sum=a7c9d5c1f93bfaabe03c3c0583a8c88caf695db3cec4dea2938440038609f225
      bun_sum=a063908ae08b7852ca10939bbdc6ceed3ddabce8fb9402dce83d65d73b36e6c7
      deno_bin=bb9513ce8a9a7a976a77e0a32c5818035fb72dff6364afc5b8659594ba4a6139
      bun_bin=a8f9ebd1770ddc8e55dab7a68d4ec1ec1eebf374bb97cc65cf2c3cb373fc6791
      qjs_sum=a19afad003117b553e132f871cea4ceb0e41338a5dc49bdfce1c9fa0d2f9dac3
      ;;
    aarch64|arm64)
      deno_arch=aarch64 bun_arch=aarch64 qjs_arch=aarch64
      deno_sum=ad4031b16b193997cd40d2bf68c9af8b5148e0f39c1e975cfbb6d60ecec19496
      bun_sum=a27ffb63a8310375836e0d6f668ae17fa8d8d18b88c37c821c65331973a19a3b
      deno_bin=5ecf8317e717e267c4cf161048f99b7addbccb1804a90d506437a7bc003c7616
      bun_bin=37141662ebed915a2ab89313156e455e2a1374395f5f6760d06407f49406f086
      qjs_sum=e93d41083706a58008423cbe56391522403be8797df09b501c5c8d509217b14e
      ;;
  esac

  runtime_ok() {
    local name=$1 candidate=$2 details
    case $name in
      deno)
        details=$("$candidate" --version) &&
          [[ $details == "deno $deno_ver "* || $details == "deno $deno_ver"$'\n'* ]]
        ;;
      bun) [[ $("$candidate" --version) == "$bun_ver" ]] ;;
      qjs) [[ $("$candidate" -e 'console.log(125 + 17)') == 142 ]] ;;
    esac
  }

  install_runtime() (
    local name=$1 url=$2 archive_sum=$3 binary_sum=$4 entry=${5:-}
    local target="$dest/$1" scratch
    if [[ -L $target || ( -e $target && ! -f $target ) ]]; then
      echo "Refusing an unsafe $name runtime installation path." >&2
      exit 1
    fi
    if [[ -x $target ]] && printf '%s  %s\n' "$binary_sum" "$target" | sha256sum --check --status &&
      runtime_ok "$name" "$target"; then
      printf '%s reverified.\n' "$name"; exit 0
    fi
    scratch=$(mktemp -d "$dest/.$name.XXXXXXXX") || exit 1
    trap 'rm -rf -- "$scratch"' EXIT
    curl --disable --fail --silent --show-error --location --proto '=https' --proto-redir '=https' \
      --connect-timeout 10 --max-time 180 --retry 1 --output "$scratch/asset" "$url" || exit 1
    if ! printf '%s  %s\n' "$archive_sum" "$scratch/asset" | sha256sum --check --status; then
      echo "$name release checksum mismatch; existing installation was not changed." >&2
      exit 1
    fi
    if [[ -n $entry ]]; then
      unzip -p -- "$scratch/asset" "$entry" > "$scratch/$name" || exit 1
    else
      mv -- "$scratch/asset" "$scratch/$name" || exit 1
    fi
    chmod 0700 -- "$scratch/$name" || exit 1
    if ! printf '%s  %s\n' "$binary_sum" "$scratch/$name" | sha256sum --check --status ||
      ! runtime_ok "$name" "$scratch/$name"; then
      echo "$name executable verification failed; existing installation was not changed." >&2
      exit 1
    fi
    mv -fT -- "$scratch/$name" "$target" || exit 1
    printf '%s installed and verified.\n' "$name"
  )
  # Fail the opt-in run if any requested runtime cannot be verified, but try all
  # three so one unavailable runtime doesn't block the other installations.
  runtime_failure=false
  install_runtime deno "https://github.com/denoland/deno/releases/download/v$deno_ver/deno-$deno_arch-unknown-linux-gnu.zip" "$deno_sum" "$deno_bin" deno || runtime_failure=true
  install_runtime bun "https://github.com/oven-sh/bun/releases/download/bun-v$bun_ver/bun-linux-$bun_arch.zip" "$bun_sum" "$bun_bin" "bun-linux-$bun_arch/bun" || runtime_failure=true
  install_runtime qjs "https://github.com/quickjs-ng/quickjs/releases/download/v$qjs_ver/qjs-linux-$qjs_arch" "$qjs_sum" "$qjs_sum" || runtime_failure=true
  if "$runtime_failure"; then
    echo "Some optional runtimes failed verification. The bot's Node runtime is still available." >&2
    exit 1
  fi
fi
if [[ -x /usr/bin/aria2c ]] && /usr/bin/aria2c --version >/dev/null 2>&1; then
  echo "aria2c detected; eligible direct downloads can use it."
else
  echo "aria2c not available; native parallel downloads will be used."
fi
printf 'yt-dlp %s verified. The bot finds it automatically in its state directory.\n' "$version"
printf 'Optional cookies: %s\nOptional proxy: %s\nYouTube settings: %s\n' "$root/cookies/cookies.txt" "$root/proxy/proxy.txt" "$root/settings.json"
