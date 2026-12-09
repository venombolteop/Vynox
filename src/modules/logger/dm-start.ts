import { html, InputMedia, type TelegramClient, type User } from '@mtcute/node';
import { bounded } from '../../bot/time.js';
import type { EmojiLookup, EmojiPalette } from '../../ui/emoji.js';
import { escape, quote, table, timeQuote, title } from '../../ui/layout.js';
import { smallCapsText } from '../../ui/small-caps.js';
import { displayName, usernameLink } from '../../ui/startup-card.js';
import { renderUi } from '../../ui/telegram-rich.js';

type Client = Pick<TelegramClient, 'getFullChat' | 'getFullUser' | 'downloadAsBuffer' | 'sendRichMessage' | 'sendText' | 'sendMedia'>;
type Identity = Pick<User, 'id' | 'displayName' | 'username' | 'isPremium' | 'isMin' | 'language' | 'inputPeer'>;
export type DmStart = { user: Identity; at: number; withArgument: boolean };
const language = (value: string | null) => value && /^[a-z]{2,8}(?:-[a-z0-9]{1,8}){0,3}$/i.test(value) ? value : undefined;

export function dmStartCard({ user, at, withArgument }: DmStart, ids: EmojiPalette, emojiFor?: EmojiLookup) {
  return title('Bot started', ids, 'USER') + quote('Private chat · /start', ids, 'BOT') + table([
    ['Display name', displayName(user, emojiFor), 'USER'],
    ['Username', usernameLink(user.username), 'USER'],
    ['User ID', '<code>' + escape(user.id) + '</code>', 'INFO'],
    ['Telegram Premium', smallCapsText(user.isMin ? 'Not available' : user.isPremium ? 'Yes' : 'No'), 'STATUS'],
    ['App language', escape(language(user.language) ?? 'Not available'), 'INFO'],
    ['Start source', smallCapsText(withArgument ? 'Start with argument' : 'Start without argument'), 'SOURCE'],
  ], ids) + timeQuote(at, ids);
}

export class DmStartLogger {
  private tail = Promise.resolve();
  private pending = 0;
  private mediaActive = 0;
  constructor(private readonly tg: Client, private readonly destination: number | undefined,
    private readonly ids: EmojiPalette, private readonly signal: AbortSignal,
    private readonly emojiFor?: EmojiLookup) {}

  private options(timeout = 6000) {
    return { silent: true, forbidForwards: true, abortSignal: AbortSignal.any([this.signal, AbortSignal.timeout(timeout)]) };
  }

  private async target() {
    const id = this.destination;
    if (this.signal.aborted || id === undefined || !Number.isSafeInteger(id) || id >= 0) return;
    const chat = await bounded(this.tg.getFullChat(id), 4500);
    if (chat.id !== id || !chat.isMember || chat.isMin || !chat.full ||
        !['group', 'supergroup', 'channel'].includes(chat.chatType) ||
        chat.username || chat.usernames?.some(name => name.active) ||
        ('linkedChatId' in chat.full && chat.full.linkedChatId) ||
        ('hasLink' in chat.raw && chat.raw.hasLink) ||
        (chat.chatType === 'channel' && !chat.isCreator && !chat.adminRights?.postMessages)) return;
    return chat.inputPeer;
  }

  record(event: DmStart) {
    if (!this.destination || this.signal.aborted || this.pending >= 32 ||
        !Number.isSafeInteger(event.user.id) || event.user.id <= 0 || !Number.isFinite(event.at)) return;
    this.pending++;
    const receipt = this.tail.then(async () => {
      const peer = await this.target();
      if (!peer || this.signal.aborted) return;
      const msg = await bounded(renderUi(dmStartCard(event, this.ids, this.emojiFor),
        content => this.tg.sendRichMessage(peer, { content, ...this.options() }),
        plain => this.tg.sendText(peer, plain, this.options())), 15_000);
      if (this.mediaActive < 4 && Number.isSafeInteger(msg.id) && msg.id > 0) void this.attachPublicAvatar(event.user, msg.id);
    }).catch(() => undefined).finally(() => { this.pending--; });
    this.tail = receipt.then(() => {});
    return quote('The private admin log records each /start, basic Telegram profile details, and your Public Photo if set.', this.ids, 'INFO');
  }

  private async attachPublicAvatar(actor: Identity, logMessage: number) {
    this.mediaActive++;
    try {
      if (this.signal.aborted || actor.isMin) return;
      const profile = await bounded(this.tg.getFullUser(actor.inputPeer), 4500);
      if (profile.id !== actor.id || profile.isMin || profile.isDeleted || profile.isBot ||
          profile.contentProtectionIncoming) return;
      // Only the separate Telegram "Set Public Photo" asset. A primary or
      // personal photo visible to this bot does not establish public access.
      const photo = profile.publicPhoto;
      if (!photo) return;
      const limit = 3 * 1024 * 1024;
      const video = photo.raw.videoSizes?.find(size => size._ === 'videoSize' && size.type === 'u' &&
        size.size > 0 && size.size <= limit);
      let file;
      if (video?._ === 'videoSize') {
        const { id, accessHash, fileReference, dcId } = photo.raw;
        const media = await bounded(this.tg.downloadAsBuffer(
          { _: 'inputPhotoFileLocation', id, accessHash, fileReference, thumbSize: video.type },
          { dcId, fileSize: video.size, limit: limit + 1, abortSignal: this.options().abortSignal }), 6500).catch(() => undefined);
        if (media?.length && media.length <= limit && Buffer.from(media.subarray(4, 8)).toString() === 'ftyp') {
          file = InputMedia.video(new File([new Uint8Array(media)], 'profile.mp4', { type: 'video/mp4' }),
            { spoiler: true, width: video.w, height: video.h, supportsStreaming: true });
        }
      }
      // Raw inputMedia keeps the spoiler flag without downloading a photo.
      file ??= InputMedia.photo(
        { _: 'inputMediaPhoto', id: photo.inputPhoto, spoiler: true }, { spoiler: true });
      const target = await this.target();
      if (!target || this.signal.aborted) return;
      await bounded(this.tg.sendMedia(target, file, {
        ...this.options(9000), replyTo: logMessage, mustReply: true,
        caption: html('<b>ᴘᴜʙʟɪᴄ ᴘʀᴏꜰɪʟᴇ ' + (file.type === 'video' ? 'ᴠɪᴅᴇᴏ' : 'ᴘʜᴏᴛᴏ') + '</b> · ' + displayName(actor)),
      }), 9500);
    } catch { /* an unavailable or ambiguous avatar send must not affect the start log */ }
    finally { this.mediaActive--; }
  }
}
