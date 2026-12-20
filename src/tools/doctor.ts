import { access, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { config } from '../config/env.js';
import { inspectMediaTools } from '../config/media-status.js';
import { Media } from '../media/provider.js';
import { Updater } from '../modules/update/controller.js';

type Row = { check: string; status: 'OK' | 'WARN' | 'FAIL' | 'NOT TESTED'; detail: string };
export async function inspectSetup(env = process.env): Promise<Row[]> {
  const rows: Row[] = [];
  const row = (check: string, status: Row['status'], detail: string) => rows.push({ check, status, detail });
  const node = process.versions.node.split('.')[0] === '24';
  row('Node.js', node ? 'OK' : 'FAIL', node ? process.version : 'Use Node.js 24 for this release.');
  try {
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(':memory:');
    try { db.exec('SELECT 1'); } finally { db.close(); }
    row('Group Tools storage engine', 'OK', 'In-memory SQLite check passed.');
  } catch { row('Group Tools storage engine', 'FAIL', 'Node SQLite could not open an in-memory database.'); }
  try {
    const native = await import('ntgcalls');
    if (typeof native.NTgCalls !== 'function') throw new Error();
    row('Voice engine', 'OK', 'NTgCalls loaded; no call was joined.');
  } catch { row('Voice engine', 'FAIL', 'NTgCalls did not load. Check the installed build and Node version.'); }
  try {
    const canvas = await import('@napi-rs/canvas');
    canvas.createCanvas(1, 1);
    row('Artwork renderer', 'OK', 'Canvas loaded.');
  } catch { row('Artwork renderer', 'WARN', 'Moment artwork or sticker image rendering may be unavailable.'); }

  const botToken = /^\d+:[A-Za-z0-9_-]{25,}$/.test(env.VM_BOT_TOKEN?.trim() ?? '');
  row('Bot token format', botToken ? 'OK' : 'FAIL', botToken ? 'Format accepted; login not attempted.' : 'Set VM_BOT_TOKEN.');
  let settings: ReturnType<typeof config> | undefined;
  try {
    settings = config(env);
    row('Runtime config', 'OK', 'Parsed without printing values.');
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    // Only known configuration guidance is safe to show. Never print arbitrary exception text.
    const guidance = /^Set VM_API_ID and VM_API_HASH /.test(message) ? 'Set VM_API_ID and VM_API_HASH.' :
      /^Set VM_OWNER_ID /.test(message) ? 'Set VM_OWNER_ID before enabling updates.' :
      /^Set VM_MEDIA_URL |^VM_MEDIA_MODE /.test(message) ? 'Check VM_MEDIA_MODE and VM_MEDIA_URL.' :
      /YouTube/.test(message) ? 'Check the local YouTube settings file.' :
      'Check environment and local settings using the deployment guide.';
    row('Runtime config', 'FAIL', guidance);
  }
  if (settings) {
    const { stateDir, ffmpeg } = settings;
    try {
      if (!(await stat(stateDir)).isDirectory()) throw new Error();
      await access(stateDir, constants.R_OK | constants.W_OK | constants.X_OK);
      row('State directory', 'OK', 'Readable and writable by the current user.');
    } catch { row('State directory', 'FAIL', 'Missing or not accessible. Run setup and check with the service user.'); }
    const session = await stat(join(stateDir, 'assistant.session')).then(s => s.isFile() && s.size > 0, () => false);
    row('Assistant session file', session ? 'OK' : 'WARN', session ? 'Present; authorization not checked.' :
      'Not found. Run the assistant login step as the service user.');
    const tools = inspectMediaTools(stateDir, ffmpeg, !!(settings.localYoutube ?? settings.fallbackYoutube)?.wpc);
    row('FFmpeg', tools.ffmpeg ? 'OK' : 'FAIL', tools.ffmpeg ? 'Executable detected.' : 'Install FFmpeg or correct VM_FFMPEG.');
    try {
      new Media(settings);
      const route = settings.localYoutube ? (tools.ytDlp ? 'Local yt-dlp' : '') : settings.mediaBase ?
        (settings.fallbackYoutube ? 'Media API + local fallback' : 'Media API') : '';
      row('YouTube route', route ? 'OK' : settings.localYoutube ? 'FAIL' : 'WARN',
        route || (settings.localYoutube ? 'Local mode is selected but yt-dlp is missing.' : 'Not configured; Telegram audio can still be used.'));
    } catch { row('YouTube route', 'FAIL', 'VM_MEDIA_URL must be a valid configured origin.'); }
    if (tools.wpc === 'setup incomplete') row('Optional WPC', 'WARN', 'Selected but Python, plugin or browser setup is incomplete.');
    if (settings.enableUpdates) {
      const attached = await new Updater(settings.ownerId, true).attached();
      row('Updater', attached ? 'OK' : 'WARN', attached ? 'Systemd backend marker detected; listener not checked.' :
        'Requested, but the backend marker is not readable. Check one-time host setup.');
    }
  }
  row('Live checks', 'NOT TESTED', 'Telegram login, group permissions, Voice Chat, source playback and updater listener.');
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const rows = await inspectSetup();
  for (const item of rows) console.log(`[${item.status}] ${item.check}: ${item.detail}`);
  if (rows.some(item => item.status === 'FAIL')) process.exitCode = 1;
}
