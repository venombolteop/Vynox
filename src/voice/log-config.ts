// The worker gets only this allow-listed setting, not the bot environment.
export function nativeLogLevel(value = process.env.VM_NTGCALLS_LOG): 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'SILENT' {
  const level = value?.trim().toUpperCase();
  return level === 'DEBUG' || level === 'INFO' || level === 'WARNING' || level === 'SILENT' ? level : 'ERROR';
}

const levels = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof levels;

export function logVoiceCheck(level: Level, msg: string) {
  const configured = process.env.VM_LOG_LEVEL?.trim().toLowerCase() ?? 'info';
  const threshold = Object.hasOwn(levels, configured) ? levels[configured as Level] : levels.info;
  if (levels[level] < threshold) return;
  // Only caller-owned messages and numeric enum values may cross this boundary.
  const line = JSON.stringify({ ts: new Date().toISOString(), level, scope: 'ntgcalls', msg });
  if (level === 'error') console.error(line);
  else console.log(line);
}
