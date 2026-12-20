#!/usr/bin/env bash
set -euo pipefail

# On older Ubuntu hosts python3 may be 3.10 even when 3.12 is installed.
# Probe versioned interpreters without altering any system symlinks.
for version in python3.12 python3.11 python3.13 python3.14 python3; do
  from_path=$(command -v "$version" || true)
  for candidate in "$from_path" "/usr/local/bin/$version" "/usr/bin/$version"; do
    [[ $candidate == /* && -f $candidate && -x $candidate ]] || continue
    if "$candidate" -I -c 'import sys, venv, ensurepip; raise SystemExit(not ((3, 11) <= sys.version_info[:2] <= (3, 14)))' >/dev/null 2>&1; then
      printf '%s\n' "$candidate"
      exit 0
    fi
  done
done
echo 'WPC needs an executable Python 3.11–3.14 with venv and ensurepip; checked versioned interpreters as the bot user.' >&2
exit 1
