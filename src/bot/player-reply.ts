import { missingReply } from '../ui/telegram-rich.js';

type Refresh<T> = {
  attached: boolean;
  canRecoverRich: boolean;
  stillCurrent(): boolean;
  edit(): Promise<T>;
  needsRichRepair(result: T): boolean;
  findTargets(): Promise<readonly number[]>;
  sendReply(id: number): Promise<T>;
  uncertainty(): void;
  replace(result: T, richRepair: boolean, expectedAnchor: number): void;
};

/** Verified lost anchors may be reattached once; ambiguous sends are never repeated. */
export async function maintainPlayerReply<T>(io: Refresh<T>) {
  if (!io.stillCurrent()) return;
  let richRepair = false;
  if (io.attached) {
    try {
      const edited = await io.edit();
      if (!io.canRecoverRich || !io.needsRichRepair(edited)) return;
      richRepair = true;
    } catch (error) {
      if (!missingReply(error)) return;
    }
  }
  if (!io.stillCurrent()) return;
  for (const id of (await io.findTargets()).slice(0, 5)) {
    if (!io.stillCurrent()) return;
    try {
      const sent = await io.sendReply(id);
      io.replace(sent, richRepair, id);
      return;
    } catch (error) {
      if (missingReply(error)) continue;
      io.uncertainty();
      return;
    }
  }
}
