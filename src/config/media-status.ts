import { accessSync, constants, lstatSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const canExecute = (path: string) => {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch { return false; }
};
export function youtubeToolPaths(stateDir: string) {
  const root = join(stateDir, 'youtube');
  const bin = join(root, 'bin');
  return { root, current: join(bin, 'yt-dlp'),
    legacy: join(homedir(), '.local', 'share', 'venommusic-next', 'youtube', 'bin', 'yt-dlp'),
    deno: join(bin, 'deno'), quickjs: join(bin, 'qjs'), bun: join(bin, 'bun'),
    wpcBin: join(root, 'wpc', 'venv', 'bin', 'yt-dlp'), browser: join(root, 'wpc', 'browser'),
    plugin: join(root, 'wpc', 'plugins', 'wpc', 'yt_dlp_plugins', 'extractor', 'getpot_wpc.py') };
}

export function selectYoutubeBinary(paths: Pick<ReturnType<typeof youtubeToolPaths>, 'current' | 'legacy'>) {
  const installed = [paths.current, paths.legacy].find(canExecute);
  return { path: installed ?? paths.current, installed: !!installed };
}

export type MediaToolsStatus = {
  ytDlp: boolean;
  runtimes: string[];
  ffmpeg: boolean;
  aria2: boolean;
  wpc: 'not detected' | 'detected' | 'enabled' | 'setup incomplete';
};
export function inspectMediaTools(stateDir: string, ffmpegPath: string, wpcEnabled: boolean): MediaToolsStatus {
  const paths = youtubeToolPaths(stateDir);
  const ytDlp = selectYoutubeBinary(paths).installed;
  const runtimes = ['Node'];
  for (const [name, path] of [['Deno', paths.deno], ['QuickJS', paths.quickjs], ['Bun', paths.bun]] as const) {
    if (canExecute(path)) runtimes.push(name);
  }
  let plugin = false;
  try { plugin = lstatSync(paths.plugin).isFile(); } catch {}
  const wpcDetected = plugin && [paths.wpcBin, paths.browser, '/usr/bin/xvfb-run'].every(canExecute);
  return { ytDlp, runtimes, ffmpeg: canExecute(ffmpegPath), aria2: canExecute('/usr/bin/aria2c'),
    wpc: wpcEnabled ? (wpcDetected ? 'enabled' : 'setup incomplete') : (wpcDetected ? 'detected' : 'not detected') };
}
