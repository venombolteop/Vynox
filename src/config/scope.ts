type Env = Readonly<Record<string, string | undefined>>;
const numericChatId = (value?: string) => {
  const raw = value?.trim() ?? '';
  const id = Number(raw);
  return /^-[1-9]\d{0,15}$/.test(raw) && Number.isSafeInteger(id) ? id : undefined;
};
function ids(raw: string | undefined, strict: boolean) {
  const tokens = (raw ?? '').trim().split(/[,\s]+/).filter(Boolean);
  const parsed = tokens.map(numericChatId);
  if (strict && (tokens.length > 250 || parsed.some(id => id === undefined))) throw new Error('VM_ALLOWED_CHAT_IDS must contain negative chat IDs.');
  return new Set(parsed.filter((id): id is number => id !== undefined).slice(0, 250));
}
export function chatConfig(env: Env) {
  const restrict = ids(env.VM_ALLOWED_CHAT_IDS, true);
  // Pre-migration test IDs are only assistant login hints, not a hidden blocklist.
  const warmChats = ids(env.VM_TEST_CHATS, false);
  for (const id of restrict) warmChats.add(id);
  const rawMax = env.VM_MAX_ACTIVE_GROUPS?.trim() || '4';
  const max = rawMax === '0' ? Number.POSITIVE_INFINITY : Number(rawMax);
  if (max !== Number.POSITIVE_INFINITY && (!Number.isInteger(max) || max < 1 || max > 16)) {
    throw new Error('VM_MAX_ACTIVE_GROUPS must be 0 (unlimited) or between 1 and 16.');
  }
  return {
    allows: (id: number) => Number.isSafeInteger(id) && id < 0 && (restrict.size === 0 || restrict.has(id)),
    restricted: restrict.size > 0,
    warmChats,
    max,
    // An explicitly set invalid override must not silently send to a different room.
    loggerId: numericChatId(env.VM_LOGGER_CHAT_ID?.trim() ? env.VM_LOGGER_CHAT_ID : env.LOGGER_ID),
  };
}
type ChatKind = { type: string; id: number; chatType?: string };
export function isGroupChat(chat: ChatKind) {
  return chat.type === 'chat' && ['group', 'supergroup', 'gigagroup', 'community'].includes(chat.chatType ?? '');
}
export function isMusicGroup(chat: ChatKind, allows: (id: number) => boolean) {
  return isGroupChat(chat) && allows(chat.id);
}

type Sender = { type: string; id: number; isBot?: boolean; isDeleted?: boolean };
export function commandContext(chat: ChatKind, sender: Sender | undefined, allows: (id: number) => boolean) {
  if (chat.type === 'chat' && chat.chatType === 'channel' && allows(chat.id)) return 'channel' as const;
  if (sender?.type !== 'user' || sender.isBot || sender.isDeleted) return;
  if (chat.type === 'user' && chat.id === sender.id) return 'dm' as const;
  if (isMusicGroup(chat, allows)) return 'group' as const;
}
