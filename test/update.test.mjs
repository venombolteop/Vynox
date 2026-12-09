import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deployedRevision, markReady, ownerScope, parseCandidate, parseUpdateStatus, Updater } from '../dist/modules/update/controller.js';

const sender = { type: 'user', id: 42, isBot: false };
const dm = ownerScope({ chat: { type: 'user', id: 42 }, sender }, () => false);
const group = ownerScope({ chat: { type: 'chat', chatType: 'supergroup', id: -123 }, sender }, id => id === -123);
const revision = '1234567890abcdef'.padEnd(40, 'a');
const at = 1_800_000_000_000;
async function fixture(run) {
  const root = await mkdtemp(join(tmpdir(), 'vm-up-test-'));
  try {
    await mkdir(join(root, 'queue'));
    await writeFile(join(root, 'backend'), 'systemd\n');
    await run(root, new Updater(42, true, root, () => at));
  } finally { await rm(root, { recursive: true, force: true }); }
}
test('update scope accepts matching owner DM and allowlisted group, never anonymous or outgoing', () => {
  assert.deepEqual(dm, { mode: 'dm', userId: 42, allowedChat: true });
  assert.deepEqual(group, { mode: 'group', userId: 42, allowedChat: true });
  const chat = { type: 'chat', chatType: 'supergroup', id: -123 };
  assert.equal(ownerScope({ chat, sender }, () => false), undefined);
  assert.equal(ownerScope({ chat, sender: { type: 'chat', id: -123 } }, () => true), undefined);
  assert.equal(ownerScope({ chat, sender: { ...sender, isBot: true } }, () => true), undefined);
  assert.equal(ownerScope({ chat, sender, isOutgoing: true }, () => true), undefined);
  assert.equal(ownerScope({ chat: { type: 'user', id: 43 }, sender }, () => true), undefined);
});
test('update refuses non-owner, alternate arguments and active playback before creating a marker', async () => {
  await fixture(async (root, u) => {
    assert.equal(await u.request({ ...group, userId: 99 }, '', () => false), undefined);
    assert.equal(await u.status({ ...dm, userId: 99 }), undefined);
    assert.equal(await u.request(dm, 'dev', () => false), 'invalid');
    assert.equal(await u.request(group, '', () => true), 'occupied');
    let checks = 0;
    assert.equal(await u.request(group, '', () => checks++ > 0), 'occupied', 'playback can begin while backend is being read');
    assert.equal(await u.waiting(), false);
    await assert.rejects(readFile(join(root, 'queue', 'request')), { code: 'ENOENT' });
  });
});
test('exclusive empty marker survives duplicate commands across processes', async () => {
  await fixture(async (root, u) => {
    const other = new Updater(42, true, root, () => at);
    const outcomes = await Promise.all([u.request(group, '', () => false), other.request(dm, '', () => false)]);
    assert.deepEqual(outcomes.sort(), ['busy', 'queued']);
    assert.equal((await readFile(join(root, 'queue', 'request'))).length, 0);
    assert.match(await u.status(group, revision), /Queued/);
  });
});
test('status reports only fixed phases and hides commits in groups', async () => {
  await fixture(async (root, u) => {
    await writeFile(join(root, 'status'), 'v1\nrolled-back\n' + at / 1000 + '\n' + 'b'.repeat(40) + '\n');
    assert.match(await u.status(dm, revision), /previous release.*1234567890ab/);
    assert.doesNotMatch(await u.status(group, revision), /1234567890ab|b{12}/);
    await writeFile(join(root, 'status'), 'v1\nbuilding\n' + at / 1000 + '\n-\n');
    assert.match(await u.status(group), /stale/);
    assert.equal(parseUpdateStatus('v1\nextra-info\n1800000000\n-\n', at), undefined);
    assert.equal(parseUpdateStatus('v1\nready\n1800000999\n-\n', at), undefined);
  });
});
test('readiness captures the deployed release and process; symlinked backend is rejected', async () => {
  await fixture(async (root, u) => {
    await writeFile(join(root, '.vm-revision'), revision + '\n');
    assert.equal(await deployedRevision(root), revision);
    await markReady(root, revision, 912);
    assert.equal(await readFile(join(root, '.vm-ready'), 'utf8'), revision + ' 912\n');
    await assert.rejects(markReady(root, '../not-a-sha', 1), /Invalid/);
    await rm(join(root, 'backend'));
    await writeFile(join(root, 'elsewhere'), 'systemd\n');
    await symlink(join(root, 'elsewhere'), join(root, 'backend'));
    assert.equal(await u.request(dm, '', () => false), 'disabled');
  });
});
test('installer ships a Next-only systemd path, root coordinator and separate non-root builder', async () => {
  const dir = new URL('../deploy/update/', import.meta.url);
  const read = file => readFile(new URL(file, dir), 'utf8');
  const [watch, coordinator, builder, app] = await Promise.all([
    read('venommusic-next-update.path'), read('venommusic-next-update'), read('venommusic-next-build'),
    read('venommusic-next.service'),
  ]);
  for (const file of ['venommusic-next-update', 'venommusic-next-build']) {
    execFileSync('bash', ['-n', new URL(file, dir).pathname]);
  }
  assert.match(watch, /PathExists=\/var\/lib\/venommusic-next-update\/queue\/request/);
  assert.match(app, /^NoNewPrivileges=yes$/m);
  assert.match(app, /^User=venom-next$/m);
  assert.match(coordinator, /^readonly service=venommusic-next\.service$/m);
  assert.doesNotMatch(coordinator, /\bnpm\b|venommusic\.service/);
  assert.match(coordinator, /&& ready "\$old"/);
  assert.match(coordinator, /"\$expected \$pid"/);
  assert.match(builder, /\$EUID -ne 0/);
  assert.match(builder, /npm run smoke:native/);
  assert.match(builder, /merge-base --is-ancestor/);
});

test('host coordinator promotes only ready SHA/PID and rolls back a failed release (isolated simulated host)', async () => {
  const script = await readFile(new URL('../deploy/update/venommusic-next-update', import.meta.url), 'utf8');
  const old = '1'.repeat(40), next = '2'.repeat(40);
  for (const good of [true, false]) {
    const root = await mkdtemp(join(tmpdir(), 'vm-up-integration-'));
    try {
      await Promise.all([mkdir(join(root, 'queue')), mkdir(join(root, 'state')), mkdir(join(root, 'bin'))]);
      await writeFile(join(root, 'queue', 'request'), '');
      await writeFile(join(root, 'current'), old);
      // Exercise the actual coordinator logic with temporary paths and three
      // fake host commands. No user, service, or privileged file is changed.
      const mock = (name, text) => writeFile(join(root, 'bin', name), '#!/usr/bin/env bash\nset -eu\n' + text + '\n', { mode: 0o700 });
      await mock('sleep', ':');
      await mock('chown', ':');
      await mock('runuser', [
        'case "$2" in',
        '  venom-next) shift 3; exec "$@" ;;',
        '  venom-next-build)',
        '    case "${@: -1}" in',
        '      current) cat "$MOCK_ROOT/current" ;;',
        '      fetch) printf "%s\\n" "$MOCK_NEXT" ;;',
        '      *) args=("$@"); op="${args[${#args[@]}-2]}"; rev="${@: -1}";',
        '         if [[ $op == activate ]]; then printf "%s" "$rev" > "$MOCK_ROOT/current"; fi ;;',
        '    esac ;;',
        '  *) exit 91 ;;',
        'esac',
      ].join('\n'));
      await mock('id', 'if [[ "${1:-}" == -u ]]; then printf "%s\\n" "$MOCK_UID"; else /usr/bin/id "$@"; fi');
      await mock('systemctl', [
        '[[ "$2" == venommusic-next.service || "$1" == is-active && "$3" == venommusic-next.service ]] || exit 92',
        'case "$1" in',
        '  show) echo 912;;',
        '  is-active) exit 0;;',
        '  restart)',
        '    rev=$(cat "$MOCK_ROOT/current"); echo "$rev" >> "$MOCK_ROOT/restarts";',
        '    if [[ $MOCK_GOOD == yes || $rev != "$MOCK_NEXT" ]]; then printf "%s 912\\n" "$rev" > "$MOCK_ROOT/state/.vm-ready";',
        '    else printf "%s 913\\n" "$rev" > "$MOCK_ROOT/state/.vm-ready"; fi ;;',
        '  *) exit 93;;',
        'esac',
      ].join('\n'));
      const fixtureScript = script.replace('export PATH=/usr/sbin:/usr/bin:/sbin:/bin','export PATH="$MOCK_ROOT/bin:/usr/sbin:/usr/bin:/sbin:/bin"')
        .replace('readonly root=/var/lib/venommusic-next-update','readonly root="$MOCK_ROOT"')
        .replace('readonly state=/var/lib/venommusic-next','readonly state="$MOCK_ROOT/state"')
        .replace('[[ $EUID -eq 0 ]] || exit 10', ': # no privileges in this fixture')
        .replaceAll('/var/lib/venommusic-next-build/current', '$MOCK_ROOT/current');
      const file = join(root, 'coordinate');
      await writeFile(file, fixtureScript);
      const env = { PATH: process.env.PATH, MOCK_ROOT: root, MOCK_NEXT: next, MOCK_GOOD: good ? 'yes' : 'no',
        MOCK_UID: String(process.getuid()) };
      await rm(join(root, 'queue', 'request'));
      execFileSync('bash', [file, 'check'], { env, stdio: 'pipe' });
      assert.equal(parseCandidate(await readFile(join(root, 'available'), 'utf8')), next);
      await assert.rejects(readFile(join(root, 'restarts')), { code: 'ENOENT' });
      await writeFile(join(root, 'queue', 'request'), '');
      if (good) execFileSync('bash', [file], { env, stdio: 'pipe' });
      else assert.throws(() => execFileSync('bash', [file], { env, stdio: 'pipe' }), { status: 16 });
      const status = parseUpdateStatus(await readFile(join(root, 'status'), 'utf8'));
      assert.equal(status.phase, good ? 'ready' : 'rolled-back');
      assert.equal(await readFile(join(root, 'current'), 'utf8'), good ? next : old);
      assert.equal(await readFile(join(root, 'restarts'), 'utf8'), good ? next + '\n' : next + '\n' + old + '\n');
      await assert.rejects(readFile(join(root, 'queue', 'request')), { code: 'ENOENT' });
      execFileSync('bash', [file, 'check'], { env, stdio: 'pipe' });
      await assert.rejects(readFile(join(root, 'available')), { code: 'ENOENT' });
      assert.equal(await readFile(join(root, 'restarts'), 'utf8'), good ? next + '\n' : next + '\n' + old + '\n');
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});


test('automatic updates queue only a fresh changed revision while idle, never a known failed version', async () => {
  await fixture(async (root, u) => {
    const candidate = 'b'.repeat(40);
    const available = (rev, age = 0) => writeFile(join(root, 'available'), 'v1\n' + (at - age) / 1000 + '\n' + rev + '\n');
    await available(candidate, 13 * 60_000);
    assert.equal(await u.autoRequest(revision, () => false), undefined);
    await available(revision);
    assert.equal(await u.autoRequest(revision, () => false), undefined);
    await available(candidate);
    assert.equal(await u.autoRequest(revision, () => true), undefined);
    await writeFile(join(root, 'status'), 'v1\nrolled-back\n' + at / 1000 + '\n' + candidate + '\n');
    assert.equal(await u.autoRequest(revision, () => false), undefined);
    await available('c'.repeat(40));
    assert.equal(await u.autoRequest(revision, () => false), 'queued');
    assert.equal(await u.autoRequest(revision, () => false), undefined);
  });
});
