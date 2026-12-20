// Invoked as the old runtime user. Stdout contains a private environment snapshot.
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseEnv } from 'node:util';

export function captureStandalone({ cwd, argv, inherited, read }) {
  const env = {};
  let launchFile = false;
  for (const arg of argv.slice(1)) {
    const match = /^--env-file(-if-exists)?=(.+)$/.exec(arg);
    if (!match) continue;
    launchFile = true;
    const path = resolve(cwd, match[2]);
    try { Object.assign(env, parseEnv(read(path))); }
    catch (error) { if (!match[1] || error.code !== 'ENOENT') throw error; }
  }
  // The running process's inherited environment has priority over dotenv files.
  Object.assign(env, inherited);
  if (!env.VM_BOT_TOKEN || !env.VM_API_ID || !env.VM_API_HASH) {
    throw new Error(launchFile ? 'Missing credentials in the live environment' : 'Missing inherited credentials');
  }
  if (!/^[1-9]\d{0,15}$/.test(env.VM_OWNER_ID ?? '')) throw new Error('Missing or invalid VM_OWNER_ID');
  const state = resolve(cwd, env.VM_STATE_DIR || 'state');
  const copy = Object.fromEntries(Object.entries(env).filter(([key]) => /^VM_[A-Z0-9_]+$/.test(key) || key === 'LOGGER_ID'));
  copy.VM_ENABLE_UPDATES = '1';
  copy.VM_STATE_DIR = '/var/lib/venommusic-next';
  const auxiliary = [];
  for (const [key, filename] of [['VM_SMART_EMOJI_FILE', 'smart_emoji_db.json'], ['VM_TEST_AUDIO', 'next-test-audio']]) {
    const old = env[key] ? resolve(cwd, env[key]) : (key === 'VM_SMART_EMOJI_FILE' ? resolve(cwd, filename) : '');
    if (!old) continue;
    auxiliary.push({ key, filename, old, required: !!env[key] });
    if (env[key]) copy[key] = '/var/lib/venommusic-next/' + filename;
  }
  if (copy.VM_FFMPEG && (!copy.VM_FFMPEG.startsWith('/') || /^\/(home|root|run\/user)(\/|$)/.test(copy.VM_FFMPEG))) throw new Error('FFmpeg must be outside private home directories');
  return { state, auxiliary, config: encodeEnvironment(copy) };
}

export function encodeEnvironment(values) {
  return Object.entries(values).map(([key, val]) => {
    if (!/^[A-Z][A-Z0-9_]*$/.test(key) || typeof val !== 'string' || /[\r\n\0]/.test(val)) throw new Error('Unsupported environment setting');
    return key + '="' + val.replace(/[\\"]/g, '\\$&') + '"';
  }).join('\n') + '\n';
}

if (basename(process.argv[1] ?? '') === 'capture-standalone.mjs') {
  try {
    const [pid, cwd] = process.argv.slice(2);
    if (!/^\d+$/.test(pid ?? '') || !cwd?.startsWith('/')) throw new Error('Invalid process');
    const split = file => readFileSync('/proc/' + pid + '/' + file, 'utf8').split('\0').filter(Boolean);
    const inherited = Object.fromEntries(split('environ').flatMap(value => {
      const i = value.indexOf('=');
      return i > 0 ? [[value.slice(0,i),value.slice(i+1)]] : [];
    }));
    const output = captureStandalone({ cwd, argv: split('cmdline'), inherited, read: path => readFileSync(path, 'utf8') });
    process.stdout.write(JSON.stringify(output));
  } catch {
    process.stderr.write('Could not read the live Next config. Check VM_OWNER_ID and the running service; no secrets printed.\n');
    process.exitCode = 1;
  }
}
