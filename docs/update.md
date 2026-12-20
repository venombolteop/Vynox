# Owner updates for Vynox

Linux/systemd host setup for **Vynox only**. The bot itself stays unprivileged and does not call sudo, Git or a shell. It can create one empty request for the installed host updater. The host fetches only Vynox `main`, builds and tests under a separate UID, switches the release, restarts only `venommusic-next.service`, and checks that exact process reached Telegram ready. If a previous release exists, it restores it when the new release fails readiness. Runtime credentials, assistant session and SQLite state live outside Git.

The installed service names, state paths, and managed Git remote remain unchanged for compatibility. The updater uses the existing `VenomMusic-Next.git` URL via GitHub’s repository redirect; do not change the managed origin separately.

## Migrate the existing ubuntu/NVM VPS once

If the running **Vynox** unit uses `User=ubuntu` and `WorkingDirectory=/home/ubuntu/VenomMusic-Next` with no systemd drop-ins, use the migration installer instead of replacing its configuration manually. Keep the existing bot and assistant online for preflight, but run this while playback is idle. The installer reads the existing configuration locally, copies the sessions/state after stopping Vynox, and pins the **same Node 24** binary for both building and running. It does not change system Node or the old checkout. If the managed build does not reach Telegram readiness, it restores the old service and keeps the original state.

```bash
(
  set -e
  cd /home/ubuntu/VenomMusic-Next
  git fetch --no-tags origin main:refs/remotes/origin/main
  installer=$(mktemp)
  trap 'rm -f -- "$installer"' EXIT
  git show refs/remotes/origin/main:deploy/update/migrate-standalone > "$installer"
  (cd / && sudo bash "$installer")
)
```

The installer may pause for a **read-only deploy key** to be added to the private repository. If your logged-in GitHub CLI can add it, that step is automatic. Otherwise use the printed public key (leave **Allow write access** unchecked) and press Enter in the same terminal. It does not need a bot token, API hash, or a fresh Telegram session from you. Once it reports Telegram readiness, use `/updatestatus` and `/update` from the configured owner account. If preflight refuses a different layout or confirms the old service was restored, collect the displayed error, not the credentials. A GitHub failure now shows the underlying Git/SSH error; if the deploy key already works, do not add another one.

## One-time setup on the Vynox test VPS

Install Node.js 24, Git, FFmpeg, Bash, util-linux, OpenSSH client and systemd. The examples assume Node is `/usr/bin/node` and that you run installation from a checked-out copy of **Vynox**. Do not replace or change the original Python bot service.

1. Create dedicated users and directories. If these names already exist, check that they are your **Vynox test deployment** users before continuing.

   ```sh
   getent group venom-next >/dev/null || sudo groupadd --system venom-next
   id venom-next >/dev/null 2>&1 || sudo useradd --system --gid venom-next --no-create-home --shell /usr/sbin/nologin venom-next
   id venom-next-build >/dev/null 2>&1 || sudo useradd --system --gid venom-next --create-home --home-dir /home/venom-next-build --shell /usr/sbin/nologin venom-next-build
   sudo chmod 0700 /home/venom-next-build
   sudo install -d -o venom-next-build -g venom-next -m 0750 /var/lib/venommusic-next-build
   sudo install -d -o venom-next -g venom-next -m 0700 /var/lib/venommusic-next
   sudo install -d -o root -g venom-next -m 0750 /var/lib/venommusic-next-update
   sudo install -d -o root -g venom-next -m 0770 /var/lib/venommusic-next-update/queue
   ```

2. Give `venom-next-build` a **read-only deploy key for the new private repo**. Keep its private key in the builder account's `~/.ssh`, not the bot account. Verify GitHub's SSH host key before accepting it. Clone once as the builder:

   ```sh
   sudo -H -u venom-next-build git clone git@github.com:venombolteop/VenomMusic-Next.git /var/lib/venommusic-next-build/repo
   ```

3. Install the two root-owned helpers and units. Never call a script from a bot-writable directory as root.

   ```sh
   sudo install -d -m 0755 /usr/local/libexec
   sudo install -o root -g root -m 0755 deploy/update/venommusic-next-build /usr/local/libexec/
   sudo install -o root -g root -m 0755 deploy/update/venommusic-next-update /usr/local/libexec/
   sudo install -o root -g root -m 0644 deploy/update/venommusic-next.service deploy/update/venommusic-next-update.service deploy/update/venommusic-next-update.path /etc/systemd/system/
   sudo systemctl daemon-reload
   ```

4. **First deployment only:** create `/etc/venommusic-next.env` from `.env.example` and fill it in locally. Use the test bot token, test assistant, and your numeric Telegram user ID in `VM_OWNER_ID`. Set `VM_ENABLE_UPDATES=1` and `VM_STATE_DIR=/var/lib/venommusic-next`. Never overwrite a working config or share secrets. Limit access with `sudo chown root:venom-next /etc/venommusic-next.env && sudo chmod 0640 /etc/venommusic-next.env`.

5. **First deployment only:** build, then log in as the test assistant locally on the VPS. The update service will activate the verified release after this login. Add the test assistant to the test group before authorizing it.

   ```sh
   SHA=$(sudo -H -u venom-next-build /usr/local/libexec/venommusic-next-build fetch) &&
   sudo -H -u venom-next-build /usr/local/libexec/venommusic-next-build build "$SHA" &&
   sudo -u venom-next /usr/bin/node --env-file=/etc/venommusic-next.env "/var/lib/venommusic-next-build/releases/$SHA/dist/tools/login.js"
   ```

6. Start the watcher and bootstrap the first release. Install the backend marker **after** the watcher starts. Enable the bot for future host reboots after successful bootstrap.

   ```sh
   sudo systemctl enable --now venommusic-next-update.path &&
   printf 'systemd\n' | sudo tee /var/lib/venommusic-next-update/backend >/dev/null &&
   sudo systemctl start venommusic-next-update.service &&
   sudo systemctl enable venommusic-next.service
   ```

### Enable automatic checks

If you want Vynox to update itself, put `VM_AUTO_UPDATE=1` in `/etc/venommusic-next.env`. Install the **latest** helper files first (this adds the read-only `check` mode), install the check service/timer, then restart only Vynox to reload its config. Do this while playback is idle.

```sh
sudo install -o root -g root -m 0755 deploy/update/venommusic-next-build deploy/update/venommusic-next-update /usr/local/libexec/
sudo install -o root -g root -m 0644 deploy/update/venommusic-next-update-check.service deploy/update/venommusic-next-update-check.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now venommusic-next-update-check.timer
sudo systemctl restart venommusic-next.service
```

Systemd checks the fixed private main branch roughly every five minutes. The check itself cannot restart the bot. Vynox reads the result and queues the normal update only when its bot/assistant is healthy and there is no current, queued, or interrupted playback to preserve. After a build or readiness failure, automatic checks do not retry that same revision. A newer main commit or a manual owner `/update` can try again. To stop automatic updates, disable the timer or set `VM_AUTO_UPDATE=0` and restart Vynox; manual `/update` can stay enabled.

Use `/updatestatus` in the bot's DM to see which release is running. Only the owner can request `/update`, in their DM or in any supported group where the bot is a member. Active, queued or interrupted playback blocks an update; let it finish or use `/end` first. A queued update blocks new music requests until it finishes. Queue/rollback does not update the separately operated media API. The bot remains on the old release if build/tests fail. This mechanism is not wired to Docker or other hosting providers.

Owner DM **/test** sends a text file from the running release's full **npm test** build run. It leads with total and per-feature summaries, highlights failed or cancelled checks, then groups every result by feature and test file. It includes status, duration, release ID and the timestamp in IST. It does not rerun tests or include stdout, stderr, stack traces, credentials, or absolute paths. If running a standalone build, use **npm test** during the build to produce the file. Older releases and build-only Docker images may not have an artifact. A rejected update does not replace the report from the running release.


Troubleshoot from the host without printing credentials:

```sh
systemctl status venommusic-next-update.path venommusic-next.service
sudo journalctl -u venommusic-next-update.service -n 60 --no-pager
```

Keep the previous release until live testing is complete. The installer does not delete old builds automatically; review disk space periodically and remove only known inactive release directories by verified revision, never the runtime state directory. Update helper or unit changes require a fresh manual install of those root-owned files.

## Recover when the bot cannot answer

On a host that already has the Vynox-only watcher installed and running, use the same request marker from the VPS console. This can restart **Vynox** without waiting for `/update` in Telegram. Use it only when no one is using Vynox playback.

```sh
sudo -u venom-next bash -c 'umask 077; set -o noclobber; : > /var/lib/venommusic-next-update/queue/request'
sudo journalctl -u venommusic-next-update.service -n 50 --no-pager
```

If you run a standalone checkout instead, update that clean **Vynox** checkout, build it, and restart only that test process. Never copy the bot or assistant session into the repository.

If `/play` still fails after upgrading, collect the service status and recent Vynox logs (not your `.env`, session file, or login codes):

```sh
sudo systemctl status venommusic-next.service --no-pager
sudo journalctl -u venommusic-next.service -n 60 --no-pager
```
