// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { InputPeerLike } from '@mtcute/core';
import { type Dispatcher, filters, PropagationAction } from '@mtcute/dispatcher';
import { html, type TelegramClient } from '@mtcute/node';
import type { CallbackQuery, Chat, Message, User } from '@mtcute/node';
import { themedGroupReply } from './ui/replies.js';
import { deliverView, rulesView } from './ui/cards.js';
import type { Card, View } from './ui/cards.js';
import { chatMode, commandTarget, TapGuard } from './ui/delivery.js';
import type { Reply } from './ui/delivery.js';
import { deliverAnchored, editInPlace, isEmojiRejected } from './ui/anchored-card.js';
import { photoUploader, RichBanners } from './ui/banner.js';
import { ImageDeadline, ImageTimeout } from './ui/image-deadline.js';
import { canReadPackLogs } from './stickers/pack-logs.js';
import { diagnosticEntries, diagnosticRequest, diagnosticsFile, diagnosticsView, reportDiagnostic,
  RuntimeLogs, setRuntimeLogSink } from './diagnostics/runtime-logs.js';
import { deliverFilterMedia } from './community/filter-delivery.js';
import { profileCommand } from './profiles/profile.js';
import { collectSystemInfo } from './diagnostics/sysinfo.js';
import { setSmartEmojiEntries, pemoji } from './ui/emoji-db.js';
import { AgeVerifier } from './media/age.js';
import { waifuCommand, waifuCommands, waifuView, withApiArt, WaifuImArt } from './media/waifu.js';
import type { WaifuCommand } from './media/waifu.js';
import { RulesStore, mayManageRules, normalizeRules } from './community/rules.js';
import { commandArgument } from './commands.js';
import { GroupState } from './community/group-state.js';
import { groupAdmins, getNote, greetingCommand, greetingCommands, noteCommand, noteCommands } from './community/community.js';
import type { Greeting } from './community/community.js';
import { freshGreetingEvent, greetingForMember, greetingForService, GreetingDedupe, liveGreetingCard } from './community/greetings.js';
import { moderate, modCommands } from './moderation/moderation.js';
import { MOD_UNDO_PREFIX, ModerationUndo, publishUndoResult } from './moderation/moderation-undo.js';
import { guardMessage, guardSubscription, FloodBucket, protectionCommand, protectionCommands } from './moderation/protection.js';
import type { ProtectionCommand } from './moderation/protection.js';
import { funCommand, funCommands } from './media/fun.js';
import type { FunCommand } from './media/fun.js';
import { applyKarma, karmaCommand, karmaCommands } from './community/karma.js';
import type { KarmaCommand, KarmaObserver } from './community/karma.js';
import { RewindStore, rewindCommand } from './community/rewind.js';
import { SetupPresets, SETUP_CALLBACK_PREFIX } from './community/setup.js';
import { fixGroupCommand } from './moderation/fixgroup.js';
import { MomentRequests, MOMENT_PREFIX, momentResult } from './moment/moment.js';
import { renderMomentPoster } from './moment/moment-poster.js';
import { renderMomentRemix } from './moment/moment-remix-poster.js';
import { renderMomentSticker, sendMomentSticker } from './moment/moment-sticker.js';
import { FaqPacks, FAQ_CALLBACK_PREFIX } from './community/faqpack.js';
import { StickerPacks } from './stickers/sticker-pack-rpc.js';
import { PackProgressEdits } from './stickers/pack-progress.js';
import { PACK_CLONE_PREFIX, StickerToolkit, stickerCommands } from './stickers/sticker-toolkit.js';
import type { StickerCommand } from './stickers/sticker-toolkit.js';
import { momentThemes } from './moment/moment-themes.js';
import { coupleCommand, coupleCommands } from './media/couple.js';
import type { CoupleCommand } from './media/couple.js';
import { animeCommand, animeCommands } from './media/anime.js';
import type { AnimeCommand } from './media/anime.js';
import { pokedexCommand, pokedexCommands } from './media/pokedex.js';
import { helpQueryView, helpMenuView, helpModuleView, settingsView, ageView, statsView } from './ui/help.js';
import type { Emblems } from './ui/config.js';
import { isGroupChat } from '../../config/scope.js';
import { createLogger } from '../../logger.js';

const log = createLogger('pampa');

export const pampaCommands = ['grouphelp', 'groupsettings', 'rewind', 'setup', 'fixgroup', 'moment', 'faqpack',
  'signal', 'alive', 'stats', 'rules', 'setrules', 'clearrules', 'id', 'info', 'chatinfo', 'adminlist', 'logs',
  ...modCommands, ...noteCommands, ...greetingCommands, ...protectionCommands, ...funCommands, ...karmaCommands,
  ...coupleCommands, ...animeCommands, ...pokedexCommands, ...waifuCommands, ...stickerCommands, 'age'] as const;

export async function installPampa({ tg, dispatcher, self, stateDir, owner, emojiCatalog, updateStatus, updating }: {
  tg: TelegramClient; dispatcher: Dispatcher; self: User; stateDir: string; owner?: number;
  emojiCatalog?: unknown; updateStatus: () => Promise<string>; updating: () => Promise<boolean>;
}) {
  const botId = self.id;
  const supportsChat = (chat: User | Chat) => chat.type === 'user'
    ? !chat.isBot && !chat.isDeleted : isGroupChat(chat);
  const emblems: Emblems = {};
  let active = 0;
  const ageVerifier = new AgeVerifier(
    () => tg.appConfig.get() as Promise<Record<string, unknown>>,
  );
  const rulesDir = resolve(stateDir, `bot-${botId}-community`);
  await mkdir(rulesDir, { recursive: true, mode: 0o700 });
  const rules = new RulesStore(rulesDir);
  const state = new GroupState(resolve(rulesDir, 'group-state.sqlite'));
  const rewind = new RewindStore(resolve(rulesDir, 'rewind.sqlite'));
  const setups = new SetupPresets(state);
  const moments = new MomentRequests();
  const faqPacks = new FaqPacks(state, resolve(rulesDir, 'faqpacks.sqlite'));
  const stickerPacks = new StickerPacks(resolve(rulesDir, 'sticker-packs.sqlite'));
  const stickerToolkit = new StickerToolkit(stickerPacks);
  let runtimeLogs: RuntimeLogs | undefined;
  try {
    runtimeLogs = new RuntimeLogs(resolve(rulesDir, 'bot-diagnostics.sqlite'));
    setRuntimeLogSink(runtimeLogs);
  } catch (error) { log.warn('Pampa runtime diagnostic storage unavailable', error); }
  const recordKarma: KarmaObserver = (chatId, voter, member, delta) => {
    rewind.record(chatId, { id: voter.id, displayName: voter.displayName },
      { id: member.id, displayName: member.displayName }, delta);
  };
  const moderationUndo = new ModerationUndo();
  const taps = new TapGuard();
  const flood = new FloodBucket();
  const startedAt = Date.now();
  setSmartEmojiEntries(emojiCatalog);
  reportDiagnostic('ready');
  const greetingSeen = new GreetingDedupe();
  const greetingTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const artCache = new WaifuImArt(fetch);
  const banners = new RichBanners(photoUploader(tg));
  const richContent = (card: Card, peer: InputPeerLike, deadline: ImageDeadline) =>
    card.attachments ? deadline.run(() => banners.content(card, peer)) : banners.content(card, peer);
  const prepareArt = async (view: View, deadline: ImageDeadline, decorate = true): Promise<View> => {
    try {
      return await deadline.run(() => withApiArt(view, artCache, decorate));
    } catch (error) {
      if (!(error instanceof ImageTimeout)) throw error;
      return { ...view, img: '' };
    }
  };
  const imageDrop = async (type: WaifuCommand, deadline: ImageDeadline): Promise<View> => {
    try {
      return await deadline.run(() => waifuCommand(type, {
        signal: AbortSignal.timeout(Math.ceil(deadline.remainingMs)),
      }));
    } catch (error) {
      if (!(error instanceof ImageTimeout)) throw error;
      return waifuView(type, null);
    }
  };
  const sendRich = (peer: InputPeerLike, view: View, target: Partial<Reply>, deadline: ImageDeadline, silent?: boolean) =>
    deliverView(themedGroupReply(view), emblems, async (card) => tg.sendRichMessage(peer, {
      content: await richContent(card, peer, deadline), ...target, silent,
    }));
  // These cards never use remote artwork or a temporary anchor.
  const publishProtection = (peer: InputPeerLike, view: View, threadId?: number) =>
    sendRich(peer, view, { threadId }, new ImageDeadline());

  const sendCard = async (chatId: number, peer: InputPeerLike, view: View, target: Partial<Reply>,
    options: { silent?: boolean; preferEmoji?: boolean; groupWithoutAnchor?: boolean; decorate?: boolean; imageDeadline?: ImageDeadline; onPrepared?: (view: View) => void } = {}) => {
    const deadline = options.imageDeadline ?? new ImageDeadline();
    const prepared = await prepareArt(view, deadline, options.decorate ?? false);
    options.onPrepared?.(prepared);
    return deliverAnchored({
        target, preferEmoji: options.preferEmoji, groupWithoutAnchor: options.groupWithoutAnchor,
        send: (reply) => sendRich(peer, prepared, reply, deadline, options.silent),
        // Transport-only emoji anchor for rich replies; removed immediately after sending.
        anchor: async (threadId) => {
          const emoji = pemoji('⚡');
          try {
            return (await tg.sendText(peer, html(emoji), { threadId, silent: true })).id;
          } catch (error) {
            if (emoji === '⚡' || !isEmojiRejected(error)) throw error;
            return (await tg.sendText(peer, '⚡', { threadId, silent: true })).id;
          }
        },
        cleanup: (id) => tg.deleteMessagesById(chatId, [id]),
      });
  
  };

  const sendGreeting = async (chat: Chat, kind: Greeting, date: Date, users: readonly User[],
    target: Partial<Reply>, source: 'service' | 'membership') => {
    if (!supportsChat(chat) || !freshGreetingEvent(date)) return;
    const setting = state.greeting(chat.id, kind);
    if (!setting.enabled) return;
    const people = greetingSeen.accept(chat.id, kind, date, users);
    if (!people.length) return;
    const view = liveGreetingCard(kind, setting.text, people.map(user => user.firstName).join(', '), chat.title);
    try {
      await sendCard(chat.id, chat.inputPeer, view, target, { silent: true, groupWithoutAnchor: source === 'membership' });
    } catch (error) {
      reportDiagnostic('greeting-send', error);
      log.debug('Greeting card delivery failed', error, { kind, source });
    }
  };

  // Run once in an earlier dispatcher group for all user messages, including
  // slash-prefixed text. Joining is enforced before any recognized command runs.
  dispatcher.onNewMessage(async (message) => {
    const chat = message.chat;
    if (message.isOutgoing || chat.type !== 'chat' || chatMode(chat) !== 'group' || !supportsChat(chat)) return;
    const gate = await guardSubscription({ tg, state, chat, message, publish: publishProtection });
    if (!gate.delete) return;
    const deleted = await tg.deleteMessagesById(chat.id, [message.id]).then(() => true, () => false);
    if (deleted) await gate.afterDelete?.();
    return PropagationAction.Stop;
  }, -1);

  dispatcher.onNewMessage(filters.command([...pampaCommands]), async (message) => {
    const chat = message.chat;
    const mode = chatMode(chat);
    if (!mode || message.isOutgoing || !supportsChat(chat) || (chat.type === 'user' &&
      (message.sender.type !== 'user' || message.sender.id !== chat.id))) return;
    const group = mode === 'group';
    const target = commandTarget(mode, message.id, (chat.type === 'chat' && chat.isForum ? message.replyToMessage?.threadId : undefined) ?? undefined);
    const arg = commandArgument(message.text);

    const cmd = message.command[0];
    if (cmd === 'grouphelp') {
      await sendCard(chat.id, chat.inputPeer, helpQueryView(arg), target, { preferEmoji: true, decorate: false });
      return;
    }
    active++;
    try {
      if (cmd !== 'logs' && await updating()) {
        await sendCard(chat.id, chat.inputPeer, { title: 'Update pending', iconEmoji: '⏳',
          lines: ['Try this group command again after the update.'] }, target, { decorate: false });
        return;
      }
      if (cmd === 'logs') {
        const sender = message.sender;
        if (!canReadPackLogs(mode, chat.id, sender, userId =>
          userId === owner)) return;
        const request = diagnosticRequest(arg);
        let entries;
        try { entries = diagnosticEntries(runtimeLogs?.retained() ?? [], stickerPacks.logs.retained()); }
        catch (error) {
          log.warn('Diagnostic entries could not be read', error);
          await sendCard(chat.id, chat.inputPeer, diagnosticsView([], 'unavailable'), target, { decorate: false });
          return;
        }
        if (request === 'file') {
          const updater = await updateStatus()
            .catch(error => { log.debug('Updater status could not be read for diagnostics', error); return 'Could not read local updater status.'; });
          const filename = 'venommusic-next-diagnostics.txt';
          await tg.sendMedia(chat.inputPeer, { type: 'document', file: diagnosticsFile(entries, updater),
            fileName: filename, fileMime: 'text/plain' }, { ...target, silent: true });
        } else {
          const view = request === undefined ? diagnosticsView([], 'usage') :
            diagnosticsView(entries.slice(0, request), runtimeLogs ? 'ok' : entries.length ? 'ok' : 'unavailable');
          await sendCard(chat.id, chat.inputPeer, view, target, { decorate: false });
        }
        return;
      }
      const mod = modCommands.find(value => value === cmd);
      const note = noteCommands.find(value => value === cmd);
      const greeting = greetingCommands.find(value => value === cmd);
      const protect = protectionCommands.find(value => value === cmd) as ProtectionCommand | undefined;
      const karma = karmaCommands.find(value => value === cmd) as KarmaCommand | undefined;
      const coupleCmd = coupleCommands.find(value => value === cmd) as CoupleCommand | undefined;
      const send = (view: View, decorate = false, imageDeadline?: ImageDeadline) => sendCard(chat.id, chat.inputPeer, view, target,
        { decorate, imageDeadline, preferEmoji: view.buttons?.some(row => row.some(button => button.callback?.startsWith('pampa:help:'))) });
      if (stickerCommands.includes(cmd as StickerCommand)) {
        const result = await stickerToolkit.command(tg, message, cmd as StickerCommand, arg, self?.username ?? undefined);
        if (result.media) {
          try {
            await tg.sendMedia(chat.inputPeer, result.media, { ...target, silent: true });
          } catch (error) {
            log.warn('Sticker toolkit media delivery was not confirmed', error);
            await send({ title: 'Sticker toolkit', iconEmoji: '🎨',
              featured: 'Telegram did not confirm the media send. Check this chat before retrying.' }, false);
          }
        } else if (result.view) {
          try {
            const sent = await sendCard(chat.id, chat.inputPeer, result.view, target, { decorate: false, silent: true });
            if (result.token) stickerToolkit.bind(result.token, sent.id);
          } catch (error) {
            if (result.token) stickerToolkit.cancel(result.token);
            throw error;
          }
        }
        return;
      }
      if (mod || note || greeting || protect || karma || coupleCmd || cmd === 'adminlist' || cmd === 'groupsettings' || cmd === 'rewind' || cmd === 'setup' || cmd === 'fixgroup' || cmd === 'moment' || cmd === 'faqpack') {
        if (chat.type !== 'chat' || !group) {
          await send({ title: 'Group only', quote: 'This action belongs in a group chat.', iconEmoji: '🤖',
            featured: 'Use /help to see the available commands.' });
          return;
        }
        if (mod) {
          const view = await moderate(tg, state, Number(botId), chat, message, mod, arg, moderationUndo);
          if (!view.buttons?.[0]?.[0]?.callback?.startsWith(MOD_UNDO_PREFIX)) { await send(view); return; }
          let displayed = view;
          const sent = await sendCard(chat.id, chat.inputPeer, view, target,
            { onPrepared: (prepared) => { displayed = prepared; } });
          moderationUndo.bind(chat.id, sent.id, displayed);
          return;
        }
        if (note) { await send(await noteCommand(tg, state, chat, message, note, arg)); return; }
        if (greeting) { await send(await greetingCommand(tg, state, chat, message, greeting, arg)); return; }
        if (protect) {
          await send(await protectionCommand(tg, state, chat, message, protect, arg, publishProtection));
          return;
        }
        if (karma) { await send(await karmaCommand(tg, state, chat, message, karma, arg, recordKarma)); return; }
        if (coupleCmd) { await send(await coupleCommand(tg, state, chat, message, coupleCmd)); return; }
        if (cmd === 'rewind') {
          const view = await rewindCommand(tg, rewind, chat, message, arg, self?.username ?? undefined);
          if (arg.toLowerCase() === 'share') {
            // Keep the shareable card out of the original message's reply chain, but in its topic.
            await sendCard(chat.id, chat.inputPeer, view, { threadId: target.threadId }, { decorate: false });
          } else {
            await send(view, false);
          }
          return;
        }
        if (cmd === 'fixgroup') { await send(await fixGroupCommand(tg, state, chat, message, arg), false); return; }
        if (cmd === 'setup') { await send(await setups.command(tg, chat, message, arg), false); return; }
        if (cmd === 'faqpack') {
          await send(await faqPacks.command(tg, chat, message, arg), false);
          return;
        }
        if (cmd === 'moment') {
          const { view, token } = await moments.request(tg, chat, message, arg);
          try {
            const sent = await sendCard(chat.id, chat.inputPeer, view, target, { decorate: false, silent: true });
            if (token) moments.bind(token, sent.id);
          } catch (error) {
            if (token) moments.cancel(token);
            throw error;
          }
          return;
        }
        if (cmd === 'groupsettings') {
          const goodbye = state.greeting(chat.id, 'goodbye');
          const fsub = state.setting(chat.id, 'fsub.channel');
          await send(settingsView({
            goodbye: goodbye.enabled,
            fsub: fsub ?? undefined,
            locks: state.locks(chat.id).length,
            flood: state.setting(chat.id, 'flood.limit'),
            blacklist: state.blacklist(chat.id).length,
            filters: state.listFilters(chat.id).length,
            approved: state.approvedUsers(chat.id).length,
            karma: state.karmaOn(chat.id),
            rewind: rewind.enabled(chat.id),
            reports: state.setting(chat.id, 'reports') === 'on',
            log: state.setting(chat.id, 'log.channel.verified') ??
              (state.setting(chat.id, 'log.channel') ? 'Re-link required' : undefined),
          }));
          return;
        }
        await send(await groupAdmins(tg, chat));
        return;
      }
      const fun = funCommands.find(value => value === cmd) as FunCommand | undefined;
      if (fun) { await send(funCommand(fun, arg), true); return; }
      const waifu = waifuCommands.find(value => value === cmd) as WaifuCommand | undefined;
      if (waifu) {
        const deadline = new ImageDeadline();
        await send(await imageDrop(waifu, deadline), false, deadline);
        return;
      }
      const anime = animeCommands.find(value => value === cmd) as AnimeCommand | undefined;
      if (anime) { await send(await animeCommand(anime, arg)); return; }
      if (pokedexCommands.includes(cmd as 'pokedex')) { await send(await pokedexCommand(arg)); return; }
      switch (cmd) {
        case 'age': await send(ageView(await ageVerifier.status())); return;
        case 'signal':
        case 'alive': await send({ title: 'VenomMusic Next is online', quote: 'Connected over MTProto.', icon: 'signal', iconEmoji: '⚡',
          rows: [['Connection', 'MTProto'], ['This chat', group ? 'Group reply' : 'Direct message']] }); return;
        case 'stats': {
          const info = await collectSystemInfo(stateDir);
          await send(statsView(info, {
            ...state.stats(),
            username: self?.username ?? undefined,
            uptimeMs: Date.now() - startedAt,
            rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
          }));
          return;
        }
        case 'rules': {
          await send(rulesView(group, group ? await rules.get(chat.id) : undefined));
          return;
        }
        case 'id':
        case 'info':
        case 'chatinfo':
          await send(await profileCommand(tg, message, cmd, arg), false);
          return;
        case 'setrules':
        case 'clearrules': {
          const setting = message.command[0] === 'setrules';
          const notice = (featured: string) => send({ title: 'Rules', quote: 'Group rules', featured, icon: 'guide', iconEmoji: '📖' });
          if (!group) { await notice('Use this command in your group.'); return; }
          const sender = message.sender;
          // A channel or anonymous send-as cannot identify an individual admin.
          if (sender.type !== 'user' || sender.isBot) {
            await notice('Send from your own admin account, not anonymously or as a channel.'); return;
          }
          const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: sender.inputPeer })
            .catch(error => { log.debug('Rules admin check failed', error); return null; });
          if (!mayManageRules(member?.status)) { await notice('Only a verified group admin can change rules.'); return; }
          if (setting) {
            const value = normalizeRules(arg);
            if (!value) { await notice('Use /setrules followed by the rules (max 1,800 characters and 20 lines).'); return; }
            await rules.set(chat.id, value);
          } else {
            // Clearing requires an explicit confirmation word in the command.
            if (arg.toLowerCase() !== 'confirm') { await notice('Use /clearrules confirm to remove this group’s rules.'); return; }
            await rules.clear(chat.id);
          }
          await send(rulesView(true, await rules.get(chat.id))); return;
        }
      }
    } finally { active--; }
  }, 8);

  // Ordinary group messages: explicit #note lookups and opt-in member service events.
  dispatcher.onNewMessage(async (message) => {
    const chat = message.chat;
    if (chat.type !== 'chat' || chatMode(chat) !== 'group' || message.isOutgoing || !supportsChat(chat)) return;
    const target = commandTarget('group', message.id, (chat.isForum ? message.replyToMessage?.threadId : undefined) ?? undefined);
    const send = (view: View) => sendCard(chat.id, chat.inputPeer,
      view, target, { silent: true });
    if (!message.isService) {
      if (!message.text.startsWith('/')) {
        const guard = await guardMessage({ tg, state, chat, message, flood, moderationUndo })
          .catch(error => { log.warn('Message guard failed', error); return null; });
        if (guard?.delete) await tg.deleteMessagesById(chat.id, [message.id])
          .catch(error => log.debug('Blocked message deletion was not confirmed', error));
        if (guard?.afkReturn) {
          await sendCard(chat.id, chat.inputPeer, guard.afkReturn, target, { silent: true, decorate: false })
            .catch(error => log.debug('AFK return card delivery failed', error));
        }
        // A filter or AFK card doesn't consume a valid karma vote. A moderation block does.
        if (guard && !guard.blocked && !guard.delete) {
          const vote = await applyKarma(tg, state, chat, message, recordKarma).catch(error => {
            reportDiagnostic('karma', error);
            return undefined;
          });
          if (vote) {
            await sendCard(chat.id, chat.inputPeer, vote, target, { silent: true, decorate: false })
              .catch(error => reportDiagnostic('karma-card', error));
          }
        }
        if (guard?.filterMedia) {
          const media = guard.filterMedia;
          const delivered = await deliverFilterMedia(media, target,
            options => tg.sendMedia(chat.inputPeer, media.input, options),
            async () => { if (guard.view) await send(guard.view); });
          if (delivered && guard.afterFilterMedia) await send(guard.afterFilterMedia);
          return;
        }
        if (guard?.view) await send(guard.view);
        if (guard?.view || guard?.delete || guard?.blocked) return;
      }
      const name = /^#([a-z0-9][a-z0-9_-]{0,31})$/i.exec(message.text.trim())?.[1]?.toLowerCase();
      if (name && message.sender.type === 'user' && !message.sender.isBot && state.getNote(chat.id, name)) {
        await send(getNote(state, chat.id, name));
      }
      return;
    }
    const action = message.action;
    if (!action || !freshGreetingEvent(message.date)) return;
    const kind = greetingForService(action.type);
    if (!kind) return;
    if (!state.greeting(chat.id, kind).enabled || message.sender.type !== 'user') return;
    await sendGreeting(chat, kind, message.date, [message.sender], target, 'service');
  }, 10);

  // Telegram can deliver a participant update without a visible departure message.
  dispatcher.onChatMemberUpdate((update) => {
    const chat = update.chat;
    if (chatMode(chat) !== 'group' || !supportsChat(chat) || !freshGreetingEvent(update.date)) return;
    const kind = greetingForMember(update.type);
    if (!kind || !state.greeting(chat.id, kind).enabled) return;
    const user = update.user;
    if (user.isBot || user.isDeleted) return;
    const date = update.date;
    const key = `${chat.id}:${kind}:${user.id}:${date.getTime()}`;
    if (greetingTimers.has(key) || greetingTimers.size >= 512) return;
    // Prefer replying to the departure message when both forms arrive together.
    const timer = setTimeout(() => {
      greetingTimers.delete(key);
      void sendGreeting(chat, kind, date, [user], {}, 'membership').catch(error => {
        reportDiagnostic('greeting', error);
      });
    }, 900);
    greetingTimers.set(key, timer);
    timer.unref();
  });

  dispatcher.onCallbackQuery(query => (query.dataStr ?? '').startsWith('pampa:'), async (query) => {
    const chat = query.chat;
    const data = query.dataStr ?? '';
    const answer = async (text?: string) => {
      try { await query.answer(text ? { text } : undefined); }
      catch (error) { reportDiagnostic('callback', error); }
    };
    if (!supportsChat(chat) || query.user.isBot || query.user.isDeleted ||
        (chat.type === 'user' && chat.id !== query.user.id)) return;
    active++;
    try {
      if (await updating()) { await answer('An update is queued. Please try again after restart.'); return; }
      if (data.startsWith(MOD_UNDO_PREFIX)) {
        if (chat.type !== 'chat' || chatMode(chat) !== 'group') { await answer(); return; }
        const result = await moderationUndo.undo(tg, state, Number(botId), chat, query.user, query.messageId, data);
        await publishUndoResult(result, {
          answer,
          edit: (view) => {
            const deadline = new ImageDeadline();
            return editInPlace(() => deliverView(themedGroupReply(view), emblems, async (card) =>
              query.editMessage({ richMessage: await richContent(card, chat.inputPeer, deadline) })));
          },
          reply: (view) => sendCard(chat.id, chat.inputPeer, view, commandTarget('group', query.messageId),
            { decorate: false, silent: true }),
        });
        return;
      }
      if (data.startsWith(MOMENT_PREFIX)) {
        if (chat.type !== 'chat' || chatMode(chat) !== 'group') { await answer(); return; }
        const result = await moments.resolve(tg, chat, query.user, query.messageId, data);
        const editMoment = (view: View) =>
          editInPlace(() => deliverView(themedGroupReply(view), emblems, async (card) =>
            query.editMessage({ richMessage: await richContent(card, chat.inputPeer, new ImageDeadline()) })));
        const editNotice = (text: string) => editMoment(momentResult(text))
          .catch(error => reportDiagnostic('moment-card', error));
        if (result.status === 'palette') {
          const shown = await editMoment(result.view).then(() => true, () => false);
          if (!shown) moments.cancel(result.token);
          await answer(shown ? 'The author can pick a color now.' : 'Could not open the palette. Try /moment again in a minute.');
          return;
        }
        if (result.status === 'waiting') {
          await answer('Approval saved. Waiting for the other author.');
          return;
        }
        if (result.status !== 'approved') {
          await answer(result.text);
          if (result.status === 'declined' || result.status === 'changed') await editNotice(result.text);
          return;
        }
        const kind = result.format === 'sticker' ? 'sticker' : result.format === 'remix' ? 'comic' : 'poster';
        await answer(`Making your ${kind}…`);
        let art: Buffer;
        try {
          const username = self?.username ?? undefined;
          if (result.format === 'sticker') art = await renderMomentSticker(result.quote, result.theme, username);
          else if (result.format === 'remix' && result.secondQuote) {
            art = await renderMomentRemix(result.quote, result.secondQuote, result.theme, username);
          } else if (result.format === 'poster') art = await renderMomentPoster(result.quote, result.theme, username);
          else throw new Error('Moment did not return an eligible quote');
        } catch (error) {
          log.warn('Moment artwork generation failed', error, { kind });
          await editNotice(`Could not create the ${kind}. Nothing was posted. You can request a new one.`);
          return;
        }
        try {
          // Publish on its own, without exposing the reply-chain preview when shared.
          if (result.format === 'sticker') {
            await sendMomentSticker(tg, chat.inputPeer, art, result.threadId);
          } else {
            await tg.sendMedia(chat.inputPeer, { type: 'photo', file: art,
              fileName: result.format === 'remix' ? 'pampa-remix.png' : 'pampa-moment.png' },
            { threadId: result.threadId, silent: true });
          }
          await editNotice(`${momentThemes[result.theme].label} ${kind} posted without an author or group label.`);
        } catch (error) {
          // A timeout can be ambiguous; never retry a send automatically.
          log.warn('Moment delivery was not confirmed', error, { kind });
          await editNotice('Telegram did not confirm the send. Check this topic before making another request.');
        }
        return;
      }
      if (data.startsWith(PACK_CLONE_PREFIX)) {
        const mode = chatMode(chat);
        if (!mode) { await answer(); return; }
        const result = await stickerToolkit.callback(tg, chat, query.user, query.messageId, data, self?.username ?? undefined);
        const editPack = (view: View) => {
          const deadline = new ImageDeadline();
          return editInPlace(() => deliverView(themedGroupReply(view), emblems, async (card) =>
            query.editMessage({ richMessage: await richContent(card, chat.inputPeer, deadline) })));
        };
        const replyPack = (view: View) => sendRich(chat.inputPeer, view, commandTarget(mode, query.messageId), new ImageDeadline(), true);
        if (result.run) {
          await answer(result.toast);
          const run = result.run;
          // An entire pack can take minutes. Let the dispatcher keep handling chats.
          active++;
          void (async () => {
            if (result.view) await editPack(result.view)
              .catch(error => log.debug('Initial pack operation card could not be edited', error));
            const progress = new PackProgressEdits(editPack);
            const finished = await run(view => progress.push(view)).finally(() => progress.close());
            try { await editPack(finished.view); }
            catch (editError) {
              log.debug('Finished pack card edit failed; using reply fallback', editError);
              await replyPack(finished.view);
            }
          })().catch(error => reportDiagnostic('pack-card', error)).finally(() => { active--; });
        } else {
          await publishUndoResult({ text: result.toast, view: result.view }, { answer, edit: editPack, reply: replyPack });
        }
        return;
      }
      if (data.startsWith(SETUP_CALLBACK_PREFIX) || data.startsWith(FAQ_CALLBACK_PREFIX)) {
        if (chat.type !== 'chat' || chatMode(chat) !== 'group') { await answer(); return; }
        const fromSetup = data.startsWith(SETUP_CALLBACK_PREFIX);
        const result = fromSetup ? await setups.callback(tg, chat, query.user, data) :
          await faqPacks.callback(tg, chat, query.user, data);
        await publishUndoResult({ text: result.toast ?? (fromSetup ? 'Group settings updated.' : 'FAQ pack updated.'), view: result.view }, {
          answer,
          edit: (view) => {
            const deadline = new ImageDeadline();
            return editInPlace(() => deliverView(themedGroupReply(view), emblems, async (card) =>
              query.editMessage({ richMessage: await richContent(card, chat.inputPeer, deadline) })));
          },
          // If the edit is rejected, keep fallback in the original reply chain;
          // do not post to the General topic if the original card is missing.
          reply: (view) => sendRich(chat.inputPeer, view, commandTarget('group', query.messageId), new ImageDeadline(), true),
        });
        return;
      }
      if (data.startsWith('pampa:waifu:')) {
        const type = data.slice('pampa:waifu:'.length) as WaifuCommand;
        if (!waifuCommands.includes(type)) { await answer(); return; }
        if (!taps.tryEnter(chat.id)) {
          await answer('One tap at a time.');
          return;
        }
        try {
          await answer('Rolling a fresh pick…');
          const deadline = new ImageDeadline();
          const view = await prepareArt(await imageDrop(type, deadline), deadline, false);
          await editInPlace(() => deliverView(themedGroupReply(view), emblems, async (card) =>
            query.editMessage({ richMessage: await richContent(card, chat.inputPeer, deadline) })));
        } finally {
          taps.leave(chat.id);
        }
        return;
      }
      if (!data.startsWith('pampa:help:')) return;
      const action = data.slice('pampa:help:'.length);
      if (action === 'close') {
        await answer();
        await tg.deleteMessagesById(chat.id, [query.messageId])
          .catch(error => log.debug('Help close deletion was not confirmed', error));
        return;
      }
      let view: View;
      if (action === 'menu' || action.startsWith('page:')) {
        view = helpMenuView(Number(action.split(':')[1] ?? 0) || 0);
      } else if (action === 'stats') {
        await answer('Loading stats…');
        const info = await collectSystemInfo(stateDir);
        view = statsView(info, {
          ...state.stats(),
          username: self?.username ?? undefined,
          uptimeMs: Date.now() - startedAt,
          rssMb: Math.round(process.memoryUsage().rss / 1_048_576),
        });
      } else if (action === 'settings') {
        if (chat.type !== 'chat' || chatMode(chat) !== 'group') {
          await answer('Group settings live in a group chat.');
          return;
        }
        const goodbye = state.greeting(chat.id, 'goodbye');
        const fsub = state.setting(chat.id, 'fsub.channel');
        view = settingsView({
          goodbye: goodbye.enabled,
          fsub: fsub ?? undefined,
          locks: state.locks(chat.id).length,
          flood: state.setting(chat.id, 'flood.limit'),
          blacklist: state.blacklist(chat.id).length,
          filters: state.listFilters(chat.id).length,
          approved: state.approvedUsers(chat.id).length,
          karma: state.karmaOn(chat.id),
          rewind: rewind.enabled(chat.id),
          reports: state.setting(chat.id, 'reports') === 'on',
          log: state.setting(chat.id, 'log.channel.verified') ??
              (state.setting(chat.id, 'log.channel') ? 'Re-link required' : undefined),
        });
      } else if (action.startsWith('module:')) {
        view = helpModuleView(action.slice('module:'.length));
      } else {
        await answer();
        return;
      }
      if (!taps.tryEnter(chat.id)) {
        await answer('One tap at a time.');
        return;
      }
      try {
        await answer();
        const deadline = new ImageDeadline();
        const next = await prepareArt(view, deadline, false);
        await editInPlace(() => deliverView(next, emblems, async (card) =>
          query.editMessage({ richMessage: await richContent(card, chat.inputPeer, deadline) })));
      } finally {
        taps.leave(chat.id);
      }
    } finally { active--; }
  }, 8);

  return {
    occupied: () => active > 0,
    updateRequested: () => reportDiagnostic('update-request'),
    stop: () => {
      for (const timer of greetingTimers.values()) clearTimeout(timer);
      greetingTimers.clear();
      setRuntimeLogSink();
      for (const resource of [runtimeLogs, faqPacks, stickerPacks, rewind, state]) {
        try { resource?.close(); }
        catch (error) { log.warn('Pampa resource did not close cleanly', error); }
      }
    },
    sendHelp: async (message: Message, input: string) => {
      const chat = message.chat;
      const mode = chatMode(chat);
      if (!mode || !supportsChat(chat)) return;
      const threadId = chat.type === 'chat' && chat.isForum ? message.replyToMessage?.threadId ?? undefined : undefined;
      return sendCard(chat.id, chat.inputPeer, helpQueryView(input), commandTarget(mode, message.id, threadId),
        { preferEmoji: true, decorate: false });
    },
    editHelp: async (query: CallbackQuery, topic = '') => {
      const deadline = new ImageDeadline();
      return editInPlace(() => deliverView(helpQueryView(topic), emblems, async card =>
        tg.editMessage({ chatId: query.chat.inputPeer, message: query.messageId,
          richMessage: await richContent(card, query.chat.inputPeer, deadline) })));
    },
  };
}
