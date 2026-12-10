#!/usr/bin/env bash
set -euo pipefail
umask 077
die() { echo "$*" >&2; exit 1; }
[[ $EUID != 0 ]] || die 'Install WPC as the non-root bot user.'
[[ $(uname -s) == Linux ]] || die 'WPC setup currently supports Linux.'
playwright=0
install_deps=0
for arg in "$@"; do
  case "$arg" in
    --playwright) playwright=1 ;;
    --deps) install_deps=1 ;;
    *) die 'Usage: npm run setup:youtube:wpc -- [--playwright] [--deps]' ;;
  esac
done
(( ! install_deps || playwright )) || die 'Use --deps with --playwright, or install system Chromium and Xvfb yourself.'
for tool in node timeout; do command -v "$tool" >/dev/null || die "Missing $tool."; done
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
python_base=$(bash "$here/select-wpc-python.sh")
echo "WPC interpreter: $("$python_base" --version)"
browser=''
if (( ! playwright )); then
  [[ -x /usr/bin/xvfb-run ]] && command -v Xvfb >/dev/null && command -v xauth >/dev/null ||
    die 'Install Xvfb and xauth, or use --playwright --deps on a supported Debian/Ubuntu host.'
  for path in /usr/bin/google-chrome-stable /usr/bin/google-chrome /usr/bin/chromium /usr/bin/chromium-browser; do
    if [[ -x $path ]] && "$path" --version >/dev/null 2>&1; then browser=$path; break; fi
  done
  [[ -n $browser ]] || die 'No working Chromium or Chrome found. Use --playwright to install Chromium in private state.'
fi
state=$(node --env-file-if-exists=.env -p 'require("node:path").resolve(process.env.VM_STATE_DIR || "state")')
root="$state/youtube/wpc"
[[ -d $state/youtube && ! -L $state/youtube && ! -L $root ]] || die 'Run npm run setup:youtube first.'
mkdir -p -- "$root"
chmod 0700 -- "$root"
[[ ! -L $root/venv && ! -L $root/plugins ]] || die 'Unsafe symlink in WPC setup.'
python="$root/venv/bin/python"
if ! [[ -x $python ]] || ! "$python" -I -c 'import sys; raise SystemExit(not ((3, 11) <= sys.version_info[:2] <= (3, 14)))' ||
    ! "$python" -I -m pip --version >/dev/null 2>&1; then
  if [[ -e $root/venv ]]; then
    die 'Existing WPC venv is incomplete or unsupported. Move only the WPC venv aside and rerun setup.'
  fi
  mkdir -- "$root/venv" || die 'Another setup may already be preparing the WPC virtual environment.'
  if ! "$python_base" -I -m venv "$root/venv"; then
    rm -rf -- "$root/venv"
    die 'WPC virtual environment creation failed. Check venv support for the selected Python version.'
  fi
fi
packages=('yt-dlp[default]==2026.12.6' 'yt-dlp-getpot-wpc==1.1.2')
if (( playwright )); then packages+=('playwright==1.65.3'); fi
"$python" -m pip --isolated --disable-pip-version-check install "${packages[@]}"
if (( playwright )); then
  [[ ! -L $root/browsers ]] || die 'Unsafe symlink for Playwright browsers.'
  export PLAYWRIGHT_BROWSERS_PATH="$root/browsers"
  opts=()
  if (( install_deps )); then opts+=(--with-deps); fi
  "$python" -m playwright install "${opts[@]}" --no-shell chromium
  browser=$("$python" - <<'PYPLAY'
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    print(p.chromium.executable_path)
PYPLAY
  )
fi
[[ -x $browser ]] && "$browser" --version >/dev/null || die 'Browser version check failed.'
[[ -x /usr/bin/xvfb-run ]] && command -v Xvfb >/dev/null && command -v xauth >/dev/null ||
  die 'Chromium is installed, but Xvfb/xauth is missing.'
"$python" -m pip check
"$python" - "$root" <<'PY'
from pathlib import Path
import importlib.metadata as md
import os
import shutil
import sys
root = Path(sys.argv[1])
d = md.distribution('yt-dlp-getpot-wpc')
rel = next(p for p in d.files if str(p) == 'yt_dlp_plugins/extractor/getpot_wpc.py')
dest = root / 'plugins' / 'wpc' / rel
dest.parent.mkdir(parents=True, exist_ok=True)
assert dest.resolve().is_relative_to(root.resolve())
tmp = dest.with_name('getpot_wpc.py.new')
with tmp.open('xb') as out, Path(d.locate_file(rel)).open('rb') as src:
    shutil.copyfileobj(src, out)
os.replace(tmp, dest)
from yt_dlp.globals import plugin_dirs
from yt_dlp.plugins import load_all_plugins
plugin_dirs.value = [str(root / 'plugins')]
load_all_plugins()
from yt_dlp_plugins.extractor import getpot_wpc
assert Path(getpot_wpc.__file__).resolve() == dest.resolve()
print('Verified local WPC provider', d.version)
PY
"$root/venv/bin/yt-dlp" --ignore-config --no-plugin-dirs --plugin-dirs "$root/plugins" --version
profile=$(mktemp -d)
trap 'rm -rf -- "$profile"' EXIT
# Verify Chromium can actually start with its sandbox under this runtime account.
timeout 25s xvfb-run -a "$browser" --headless --no-first-run --disable-background-networking \
  --user-data-dir="$profile" --dump-dom about:blank >/dev/null ||
  die 'Sandboxed Chromium launch failed; WPC was not activated.'
ln -snfT -- "$browser" "$root/browser"
echo 'WPC installed. Set "wpc": true in state/youtube/settings.json, then restart the test bot.'
echo 'This provider is used only for public direct requests without cookies or a proxy.'
