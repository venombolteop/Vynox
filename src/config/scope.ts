type Env = Readonly<Record<string, string | undefined>>;
const numericChatId = (value?: string) => {
  const raw = value?.trim() ?? '';
  const id = Number(raw);
  return /^-[1-9]\d{0,15}$/.test(raw) && Number.isSafeInteger(id) ? id : undefined;
};
export function chatConfig(env: Env) {
  const rawMax = env.VM_MAX_ACTIVE_GROUPS?.trim() || '4';
  const max = rawMax === '0' ? Number.POSITIVE_INFINITY : Number(rawMax);
  if (max !== Number.POSITIVE_INFINITY && (!Number.isInteger(max) || max < 1 || max > 16)) {
    throw new Error('VM_MAX_ACTIVE_GROUPS must be 0 (unlimited) or between 1 and 16.');
  }
  return {
    max,
    logDmStarts: env.VM_START_LOGGER?.trim() !== '0',
    cleanCommands: env.VM_CLEAN_COMMANDS?.trim() !== '0',
    // An explicitly set invalid override must not silently send to a different room.
    loggerId: numericChatId(env.VM_LOGGER_CHAT_ID?.trim() ? env.VM_LOGGER_CHAT_ID : env.LOGGER_ID),
  };
}
type ChatKind = { type: string; id: number; chatType?: string };
export function isGroupChat(chat: ChatKind) {
  return chat.type === 'chat' && Number.isSafeInteger(chat.id) && chat.id < 0 && ['group', 'supergroup', 'gigagroup', 'community'].includes(chat.chatType ?? '');
}
export const isMusicGroup = isGroupChat;

type Sender = { type: string; id: number; isBot?: boolean; isDeleted?: boolean };
export function commandContext(chat: ChatKind, sender: Sender | undefined) {
  if (chat.type === 'chat' && chat.chatType === 'channel' && Number.isSafeInteger(chat.id) && chat.id < 0) return 'channel' as const;
  if (sender?.type !== 'user' || sender.isBot || sender.isDeleted || !Number.isSafeInteger(sender.id) || sender.id <= 0) return;
  if (chat.type === 'user' && chat.id === sender.id) return 'dm' as const;
  if (isMusicGroup(chat)) return 'group' as const;
}

/** Detailed host status never belongs in a shared conversation, even when the owner asks there. */
export function mayReadPrivateStatus(chat: ChatKind, sender: Sender | undefined, ownerId: number | undefined) {
  return ownerId !== undefined && sender?.id === ownerId && commandContext(chat, sender) === 'dm';
}
