type Env = Readonly<Record<string, string | undefined>>;

const defaults = {
  repository: 'https://github.com/venombolteop/VenomMusic',
  owner: 'https://t.me/ll_dark_poison_ll',
  ownerId: 7048354045,
  channel: 'https://t.me/TomatoFist',
  group: 'https://t.me/venom_chatting',
} as const;

// Only public Telegram handles. Never put logger links or invite tokens on the welcome card.
function publicTelegram(value?: string) {
  const match = /^(?:@|https:\/\/t\.me\/)?([a-z][a-z0-9_]{2,31})\/?$/i.exec(value?.trim() ?? '');
  if (!match || ['joinchat', 'addstickers', 'addemoji', 'share', 'boost', 'proxy'].includes(match[1]!.toLowerCase())) return;
  return 'https://t.me/' + match[1];
}

export function welcomeLinks(env: Env, ownerId?: number) {
  const owner = publicTelegram(env.VM_OWNER_PROFILE) ??
    (ownerId && Number.isSafeInteger(ownerId) && ownerId > 0 && ownerId !== defaults.ownerId
      ? 'tg://user?id=' + ownerId : defaults.owner);
  return {
    owner,
    channel: publicTelegram(env.VM_SUPPORT_CHANNEL) ?? defaults.channel,
    group: publicTelegram(env.VM_SUPPORT_GROUP) ?? defaults.group,
    repository: defaults.repository,
  };
}
export type WelcomeLinks = ReturnType<typeof welcomeLinks>;
