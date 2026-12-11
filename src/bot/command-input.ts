/** Read the same text syntax for every Telegram command without relying on entity or self-cache state. */
export function botCommandHandles(bot: { username?: string | null; raw?: {
  username?: string; usernames?: readonly { username: string; active?: boolean }[];
} }): string[] {
  return [...new Set([bot.username, bot.raw?.username,
    ...(bot.raw?.usernames ?? []).filter(entry => entry.active).map(entry => entry.username)]
    .filter((name): name is string => !!name).map(name => name.toLowerCase()))];
}

export function readBotCommand(value: string | Uint8Array, handles?: string | readonly string[]) {
  if (typeof value !== 'string') return null;
  const match = /^\/([a-z][a-z0-9_]{0,31})(?:@([a-z0-9_]{1,32}))?(?:\s+([\s\S]*))?$/i.exec(value.trim());
  if (!match) return null;
  const addressed = match[2]?.toLowerCase();
  if (addressed && !(typeof handles === 'string' ? [handles] : handles ?? [])
    .some(handle => handle.toLowerCase() === addressed)) return null;
  return { word: match[1]!.toLowerCase(), args: match[3]?.trim() ?? '', addressed: !!addressed };
}
