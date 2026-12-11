// The worker gets only this allow-listed setting, not the bot environment.
export function nativeLogLevel(value = process.env.VM_NTGCALLS_LOG): 'DEBUG' | 'INFO' | 'WARNING' | 'ERROR' | 'SILENT' {
  const level = value?.trim().toUpperCase();
  return level === 'WARN' ? 'WARNING' : level === 'DEBUG' || level === 'INFO' || level === 'WARNING' || level === 'SILENT' ? level : 'ERROR';
}
