/** Overlap read-only lookup and Telegram acknowledgement without allowing a
 * playback mutation or a second reply before the original receipt succeeds. */
export async function lookupWithReceipt<T, R>(read: () => Promise<T>, send: () => Promise<R>) {
  const result = Promise.resolve().then(read).then(
    value => ({ ok: true as const, value }),
    error => ({ ok: false as const, error }),
  );
  const receipt = await send();
  return { receipt, result };
}
