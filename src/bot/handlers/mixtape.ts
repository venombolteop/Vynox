import { TelegramClient, type Message, type User } from '@mtcute/node';
import { Mixtapes, mixCard, parseMixCode } from '../../modules/mixtape/mixtape.js';
import { isAdmin } from '../../modules/music/access.js';
import { info } from '../../ui/cards.js';
import { type BotClients, group } from '../clients.js';
import { type BotReplies } from '../replies.js';

export function createMixtapeHandler(deps: {
  absent: Map<number, number>;
  commandReply: BotReplies['commandReply'];
  emoji: BotClients['emoji'];
  group: typeof group;
  me: User;
  mixtapes: Mixtapes;
  tg: TelegramClient;
}) {
  const { absent, commandReply, emoji, group, me, mixtapes, tg } = deps;
  async function showMixtape(m: Message, actor: User, arg: string) {
    const chat = m.chat;
    const inGroup = group(chat);
    const response = commandReply(m);
    const say = (body: string) => response.reply(info('Voice Chat Mixtape', body, emoji));
    const code = parseMixCode(arg);
    if (!code && /^mix_/i.test(arg)) { await say('This share code is invalid.'); return; }
    if (!code && !inGroup) { await say('Create a mix in a group, or send /mixtape with a share code to preview it here.'); return; }
    if (!code && arg.length > 64) { await say('Keep the mixtape name to 64 characters.'); return; }
    const admin = inGroup && await isAdmin(tg, actor, chat);
    if (!code && !admin) { await say('Only a verified group admin can publish this Voice Chat’s setlist.'); return; }
    if (inGroup && absent.has(chat.id)) return;
    const mix = code ? mixtapes.get(code) : mixtapes.create(chat.id, arg);
    if (!mix) {
      await say(code ? 'The share code expired or does not exist.' : 'No recent public tracks are saved for this group. Start a YouTube track with /play, then try /mixtape. Telegram uploads and Blindbeat clips do not count.');
      return;
    }
    const ticket = admin ? mixtapes.offer(mix.code, { chatId: chat.id, actorId: actor.id }) : undefined;
    try {
      const sent = await response.reply(mixCard(mix, emoji, { botUsername: me.username ?? undefined, inGroup, ticket }));
      if (ticket) mixtapes.bind(ticket, sent.id);
      await response.finish();
    } catch (error) {
      if (ticket) mixtapes.discard(ticket);
      throw error;
    }
  }
  return showMixtape;
}
