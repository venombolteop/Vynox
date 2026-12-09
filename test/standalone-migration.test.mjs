import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { captureStandalone, encodeEnvironment } from '../deploy/update/capture-standalone.mjs';

const cwd = '/home/ubuntu/VenomMusic-Next';
const fake = 'VM_API_ID=123\nVM_API_HASH=hash\nVM_BOT_TOKEN=token\nVM_OWNER_ID=42\nVM_MEDIA_KEY="value with spaces # okay"\nVM_SMART_EMOJI_FILE=art.json';
test('standalone config preserves service overrides and targets the managed state copy', () => {
  const profile = captureStandalone({
    cwd, argv:['node','--env-file-if-exists=.env','dist/bot/index.js'],
    inherited:{VM_LOGGER_CHAT_ID:'-10071',VM_API_ID:'456',HOME:'/home/ubuntu'},
    read:path=>{assert.equal(path,cwd+'/.env'); return fake;},
  });
  assert.equal(profile.state,cwd+'/state');
  const env=parseEnv(profile.config);
  assert.equal(env.VM_ENABLE_UPDATES,'1');
  assert.equal(env.VM_API_ID,'456');
  assert.equal(env.VM_BOT_TOKEN,'token');
  assert.equal(env.VM_LOGGER_CHAT_ID,'-10071');
  assert.equal(env.VM_MEDIA_KEY,'value with spaces # okay');
  assert.equal(env.VM_SMART_EMOJI_FILE,'/var/lib/venommusic-next/smart_emoji_db.json');
  assert.equal(env.HOME,undefined);
  assert.equal(profile.auxiliary[0].old,cwd+'/art.json');
});

test('preflight rejects missing owner and ambiguous multiline config', () => {
  assert.throws(() => encodeEnvironment({ VM_MEDIA_KEY: 'line1\nVM_BOT_TOKEN=other' }), /Unsupported/);
  assert.throws(() => captureStandalone({ cwd, argv:['node'], inherited:{VM_BOT_TOKEN:'t',VM_API_HASH:'h',VM_API_ID:'123'},read:()=>''}), /VM_OWNER_ID/);
});

test('installer syntax and staging keep Node pin, unprivileged builder and standalone rollback', () => {
  const path=new URL('../deploy/update/migrate-standalone',import.meta.url);
  execFileSync('bash',['-n',path.pathname]);
  const code=readFileSync(path,'utf8');
  assert.match(code,/as_builder build "\$sha"[\s\S]*systemctl stop "\$unit"\ninstall/);
  assert.match(code,/runuser -u "\$builder" -- env -i/);
  assert.match(code,/venommusic-next-node24/);
  assert.match(code,/chown -R -h "\$runtime:\$runtime" "\$state"/);
  assert.match(code,/Restoring the previous standalone service/);
  assert.match(code,/systemctl is-active --quiet "\$watcher"/);
  assert.doesNotMatch(code,/--allow-write|NOPASSWD|sudoers/);
});

test('the exact Git preflight changes into the builder directory and preserves SSH errors', () => {
  const code = readFileSync(new URL('../deploy/update/migrate-standalone', import.meta.url), 'utf8');
  const functions = code.slice(code.indexOf('git_as_builder()'), code.indexOf('git_ok='));
  const cwd = mkdtempSync(join(tmpdir(), 'vm-migration-old-'));
  const work = mkdtempSync(join(tmpdir(), 'vm-migration-builder-'));
  try {
    const command = [
      'set -eu',
      'work="$1"; tmp="$2"; builder=mock; home=/home/mock; key=/mock/key; nodeRoot=/mock/node; src=git@github.com:test/repo.git',
      'runuser() { printf "%s\n" "$PWD" >&2; printf "%s\n" "Git transport failed" >&2; return 42; }',
      functions,
      'if verify_git; then exit 99; fi',
      'if needs_deploy_key; then exit 98; fi',
      'cat "$tmp/git-ssh.err"',
    ].join('\n');
    const output=execFileSync('bash',['-c',command,'bash',work,cwd],{cwd,encoding:'utf8'});
    assert.equal(output.trim(),work+'\nGit transport failed');
  } finally {
    for (const dir of [cwd,work]) rmSync(dir,{recursive:true,force:true});
  }
});
