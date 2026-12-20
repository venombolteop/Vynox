export class PlaybackPreparationCancelled extends Error {
  constructor() { super('Playback preparation was cancelled.'); }
}

type Admission = Readonly<{ requestedBy: number; signal: AbortSignal }>;
type Active = { ticket: Admission; controller: AbortController };

/** One pre-queue playback request per room. Stale callers cannot cancel a replacement. */
export class PlaybackAdmissions {
  private readonly active = new Map<number, Active>();
  begin(room: number, requestedBy: number): Admission | undefined {
    if (this.active.has(room)) return;
    const controller = new AbortController();
    const ticket = Object.freeze({ requestedBy, signal: controller.signal });
    this.active.set(room, { ticket, controller });
    return ticket;
  }
  get(room: number) { return this.active.get(room)?.ticket; }
  finish(room: number, ticket: Admission) {
    if (this.active.get(room)?.ticket === ticket) this.active.delete(room);
  }
  cancel(room: number, ticket: Admission) {
    const active = this.active.get(room);
    if (!active || active.ticket !== ticket || ticket.signal.aborted) return false;
    active.controller.abort(new PlaybackPreparationCancelled());
    return true;
  }
  cancelAll() {
    for (const [room, active] of this.active) this.cancel(room, active.ticket);
  }
}

/** Stop waiting for a shared read without cancelling it for other rooms. */
export async function waitForAdmission<T>(ticket: Admission | undefined, read: () => Promise<T>): Promise<T> {
  if (!ticket) return read();
  const { signal } = ticket;
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  try {
    const stop = new Promise<never>((_resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    const result = await Promise.race([stop, Promise.resolve().then(() => {
      signal.throwIfAborted();
      return read();
    })]);
    signal.throwIfAborted();
    return result;
  } finally {
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}
