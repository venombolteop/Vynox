#!/usr/bin/env bash
set -euo pipefail
umask 077

die() { echo "$*" >&2; exit 1; }
[[ $EUID != 0 ]] || die 'Run full setup as the non-root bot user, not with sudo npm.'
[[ $(uname -s) == Linux ]] || die 'Full YouTube setup supports Linux.'
case "$(uname -m)" in x86_64|aarch64|arm64) ;; *) die 'Full setup supports Linux x86-64 and ARM64.' ;; esac

deps=true
case "${1:-}" in
  '') ;;
  --no-deps) deps=false; shift ;;
  *) die 'Usage: npm run setup:youtube:full -- [--no-deps]' ;;
esac
[[ $# == 0 ]] || die 'Usage: npm run setup:youtube:full -- [--no-deps]'
command -v node >/dev/null || die 'Install Node.js 24 first.'
[[ $(node -p 'process.versions.node.split(".")[0]') == 24 ]] || die 'Node.js 24 is required.'
command -v python3 >/dev/null || die 'Install Python 3.11+ first (with venv support).'
python3 -c 'import sys; raise SystemExit(sys.version_info < (3,11))' ||
  die 'Full WPC setup requires Python 3.11+ as python3. The slimmer npm run setup:youtube still works without it.'

here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
if "$deps"; then
  command -v apt-get >/dev/null && command -v sudo >/dev/null ||
    die 'Automatic OS dependencies require Debian/Ubuntu with sudo. Use --no-deps if they are already installed.'
  echo '[1/3] Installing OS packages (sudo may ask for your password).'
  sudo apt-get update
  sudo apt-get install -y curl ffmpeg aria2 unzip python3-venv xvfb xauth
else
  echo '[1/3] Keeping the existing OS packages.'
fi

echo '[2/3] Installing and verifying yt-dlp and optional JavaScript runtimes.'
bash "$here/setup-youtube.sh" --runtimes

echo '[3/3] Installing WPC and Playwright Chromium.'
wpc=(--playwright)
if "$deps"; then wpc+=(--deps); fi
if ! bash "$here/setup-youtube-wpc.sh" "${wpc[@]}"; then
  die 'WPC/Chromium setup did not finish. yt-dlp and the runtimes are ready; existing WPC settings were not changed. Fix the error above and rerun this command.'
fi

# Set the default only after verifying the WPC package, browser and display.
# Never replace an operator's explicit WPC setting or edit .env.
node --env-file-if-exists=.env --input-type=module - <<'JS'
import { constants, openSync, closeSync, fstatSync, readFileSync, writeFileSync, renameSync, unlinkSync, lstatSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

const file = resolve(process.env.VM_STATE_DIR || 'state', 'youtube/settings.json');
let temp;
try {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  let info, raw;
  try {
    info = fstatSync(fd);
    if (!info.isFile() || info.size > 8192 || (info.mode & 0o077)) throw new Error();
    raw = readFileSync(fd, 'utf8');
  } finally { closeSync(fd); }
  const settings = JSON.parse(raw);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw new Error();
  if (Object.hasOwn(settings, 'wpc')) {
    if (typeof settings.wpc !== 'boolean') throw new Error();
    console.log('Keeping the existing WPC setting: ' + settings.wpc);
  } else {
    temp = file + '.setup-' + randomBytes(8).toString('hex');
    writeFileSync(temp, JSON.stringify({ ...settings, wpc: true }, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    const current = lstatSync(file);
    if (current.dev !== info.dev || current.ino !== info.ino || current.mtimeMs !== info.mtimeMs || current.size !== info.size) throw new Error();
    renameSync(temp, file);
    temp = undefined;
    console.log('WPC enabled for compatible public direct requests.');
  }
} catch {
  console.error('WPC installation verified, but could not update youtube/settings.json safely. Check the file and set wpc manually.');
  process.exitCode = 1;
} finally {
  if (temp) try { unlinkSync(temp); } catch {}
}
JS

echo 'Full YouTube setup verified. No Media API setting, cookies, proxy, or running service was changed.'
