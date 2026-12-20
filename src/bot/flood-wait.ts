import { tl } from '@mtcute/node';

/** In mtcute 0.32.9 the RPC text normalizes the suffix into a seconds field. */
export function floodWaitMs(error: unknown): number {
  if (!tl.RpcError.is(error) || error.code !== 420) return 0;
  const seconds = error.is('FLOOD_WAIT_%d') || error.is('FLOOD_PREMIUM_WAIT_%d') || error.is('FLOOD_TEST_PHONE_WAIT_%d') ? error.seconds :
    Number(/^FLOOD_(?:PREMIUM_|TEST_PHONE_)?WAIT_(\d+)$/.exec(error.text)?.[1]);
  return Number.isSafeInteger(seconds) && seconds >= 0 && seconds <= 0xffffffff ?
    Math.max(seconds, 1) * 1000 : 0;
}
