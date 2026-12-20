#!/usr/bin/env bash
# Started by the managed bot after Telegram readiness, never by the root coordinator.
set -euo pipefail
umask 077
[[ $EUID != 0 && ${VM_STATE_DIR:-} == /* && -d $VM_STATE_DIR ]] || exit 1
command -v flock >/dev/null || exit 1
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
lock="$VM_STATE_DIR/.youtube-setup.lock"
[[ ! -L $lock && ( ! -e $lock || -f $lock ) ]] || exit 1
exec 9>>"$lock"
flock -n 9 || exit 75

# Complete the core install even if the browser or optional runtimes are unavailable.
if command -v unzip >/dev/null; then
  if ! bash "$here/setup-youtube.sh" --runtimes; then
    bash "$here/setup-youtube.sh" || exit 1
    exit 2
  fi
else
  bash "$here/setup-youtube.sh" || exit 1
  exit 2
fi
# Never call apt, sudo, restart services or change the playback backend.
# WPC may require preinstalled system packages. A blocked browser is partial success.
bash "$here/setup-youtube-full.sh" --no-deps || exit 2
