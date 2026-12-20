import type { VoicePort } from '../playback/rooms.js';

interface AssistantAccount {
  readonly isBot: boolean;
  readonly isDeleted: boolean;
}
interface AssistantClient<A extends AssistantAccount> {
  connect(): Promise<void>;
  getMe(): Promise<A>;
  destroy(): Promise<void>;
}
export type AssistantConnectionState = 'offline' | 'connecting' | 'updating' | 'connected';

interface Options<A extends AssistantAccount, C extends AssistantClient<A>, V extends VoicePort> {
  create(): C;
  prepare?(client: C, signal: AbortSignal): Promise<void>;
  voice(client: C): V;
  watchConnection?(client: C, listener: (state: AssistantConnectionState) => void): () => void;
  fallback: VoicePort;
  timeoutMs?: number;
  initialRetryMs?: number;
  maxRetryMs?: number;
  onOnline?(account: A): void;
  onFailure?(error: unknown): void;
}

/** Owns one assistant client at a time. Rooms keeps the same port while auth recovers. */
export class AssistantRecovery<A extends AssistantAccount, C extends AssistantClient<A>, V extends VoicePort> {
  private active?: { client: C; account: A; voice: V; online(): boolean; unwatch?(): void };
  private attempt?: Promise<void>;
  private disposing?: Promise<void>;
  private retry?: ReturnType<typeof setTimeout>;
  private closing = false;
  private readonly cancelLogin = new AbortController();
  private readonly initialRetryMs: number;
  private readonly maxRetryMs: number;
  private backoff: number;

  constructor(private readonly options: Options<A, C, V>) {
    this.initialRetryMs = options.initialRetryMs ?? 2_000;
    this.maxRetryMs = options.maxRetryMs ?? 300_000;
    this.backoff = this.initialRetryMs;
  }

  get account(): A | null { return this.active?.account ?? null; }
  /** Only the verified, currently connected assistant may fetch linked public media. */
  get mediaClient(): C | undefined {
    const active = this.active;
    return !this.closing && active?.online() ? active.client : undefined;
  }
  get voice(): V | undefined { return this.active?.voice; }
  get online(): boolean {
    return this.active?.online() ?? false;
  }

  // Don't switch an already running session to the offline port when Telegram
  // is briefly disconnected; cleanup still belongs to the authorized client.
  private get target(): VoicePort { return this.active?.voice ?? this.options.fallback; }
  readonly port: VoicePort = {
    start: (...args) => this.target.start(...args),
    pause: chat => this.target.pause(chat),
    resume: chat => this.target.resume(chat),
    stop: chat => this.target.stop(chat),
    detachTrack: chat => this.target.detachTrack?.(chat) ?? this.target.stop(chat),
    endSession: chat => this.target.endSession?.(chat) ?? this.target.stop(chat),
    hasSession: chat => this.target.hasSession?.(chat) ?? false,
    prepareNext: (chat, track) => this.target.prepareNext?.(chat, track),
  };

  async start(): Promise<void> {
    if (this.closing || this.active || this.retry || this.disposing) return;
    if (this.attempt) return this.attempt;
    // Defer one turn so the attempt is registered even when create() throws.
    this.attempt = Promise.resolve().then(() => this.login()).finally(() => { this.attempt = undefined; });
    return this.attempt;
  }

  private schedule() {
    if (this.closing || this.active) return;
    this.retry = setTimeout(() => {
      this.retry = undefined;
      void this.start();
    }, this.backoff);
    this.retry.unref();
    this.backoff = Math.min(this.backoff * 2, this.maxRetryMs);
  }

  private failure(error: unknown) {
    try { this.options.onFailure?.(error); } catch { /* reporting cannot break recovery */ }
  }

  private async destroy(candidate: C) {
    try { await candidate.destroy(); } catch (error) { this.failure(error); }
  }

  private async login() {
    if (this.closing) return;
    let candidate: C | undefined;
    const timeout = new AbortController();
    const signal = AbortSignal.any([this.cancelLogin.signal, timeout.signal]);
    const timer = setTimeout(() => timeout.abort(new Error('Playback assistant login timed out.')),
      this.options.timeoutMs ?? 10_000);
    let onAbort: (() => void) | undefined;
    let unwatch: (() => void) | undefined;
    let connection: AssistantConnectionState | undefined;
    try {
      const client = candidate = this.options.create();
      unwatch = this.options.watchConnection?.(client, state => { connection = state; });
      const account = await Promise.race([
        (async () => {
          if (this.options.prepare) await this.options.prepare(client, signal);
          signal.throwIfAborted();
          await client.connect();
          signal.throwIfAborted();
          return client.getMe();
        })(),
        new Promise<never>((_resolve, reject) => {
          onAbort = () => reject(signal.reason);
          signal.addEventListener('abort', onAbort, { once: true });
          if (signal.aborted) onAbort();
        }),
      ]);
      signal.throwIfAborted();
      if (account.isBot || account.isDeleted) throw new Error('Assistant must be an authorized user account.');
      this.active = {
        client, account, voice: this.options.voice(client), unwatch,
        online: () => connection !== 'offline' && connection !== 'connecting',
      };
      this.backoff = this.initialRetryMs;
      try { this.options.onOnline?.(account); } catch (error) { this.failure(error); }
    } catch (error) {
      if (!this.closing) this.failure(error);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
      if (!this.active && candidate) {
        unwatch?.();
        // Keep the boot wait bounded, but never open a second client against the
        // same on-disk session until cleanup of the timed-out client finishes.
        this.disposing = this.destroy(candidate).finally(() => {
          this.disposing = undefined;
          this.schedule();
        });
      } else this.schedule();
    }
  }

  /** Cancel only login attempts first; the active voice stays usable until Rooms closes. */
  stopAttempts() {
    this.closing = true;
    clearTimeout(this.retry);
    this.retry = undefined;
    this.cancelLogin.abort();
  }

  async close() {
    this.stopAttempts();
    await this.attempt;
    await this.disposing;
    const active = this.active;
    this.active = undefined;
    if (active) {
      active.unwatch?.();
      await this.destroy(active.client);
    }
  }
}
