import { cleanHandledCommand } from './command-cleanup.js';
import { missingReply, rpcError } from '../ui/telegram-rich.js';

type Receipt = { id: number };
type AnchorFlow<T extends Receipt> = {
  command: number;
  create(): Promise<Receipt | undefined>;
  send(replyTo: number): Promise<T>;
  confirmed(card: T, replyTo: number): boolean;
  remove(id: number): Promise<unknown>;
  cleanCommand: boolean;
};

/** Use at most one temporary bot message. Only a confirmed reply permits command cleanup. */
export async function temporaryPlayReply<T extends Receipt>(io: AnchorFlow<T>) {
  const anchor = await io.create().catch((error: unknown) => {
    if (missingReply(error) || /^(?:CUSTOM_EMOJI_INVALID|CUSTOM_EMOJI_NOT_ALLOWED|EMOJI_DOCUMENT_INVALID|PREMIUM_ACCOUNT_REQUIRED|ENTITY_BOUNDS_INVALID)$/.test(rpcError(error))) return;
    throw error;
  });
  if (!anchor || !Number.isSafeInteger(anchor.id) || anchor.id < 1 || anchor.id === io.command) return;
  let sent: T;
  try { sent = await io.send(anchor.id); }
  catch (error) {
    // An uncertain send could still arrive. Keep its parent and do not resend.
    if (!missingReply(error) && !/^(?:QUOTE_TEXT_INVALID|QUOTE_OFFSET_INVALID)$/.test(rpcError(error))) throw error;
    await cleanHandledCommand(anchor.id, io.command, io.remove);
    return;
  }
  if (!io.confirmed(sent, anchor.id) || sent.id === io.command) return { sent, replyTo: anchor.id, temporary: false };
  const cleanup = (async () => {
    if (io.cleanCommand) await cleanHandledCommand(io.command, sent.id, io.remove);
    await cleanHandledCommand(anchor.id, sent.id, io.remove);
  })();
  return { sent, replyTo: anchor.id, temporary: true, cleanup };
}
