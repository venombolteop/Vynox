// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

/**
 * Telegram keeps `need_age_video_verification` in help.getAppConfig, a
 * user-only method (bots receive BOT_METHOD_INVALID).  We still probe it so a
 * future bot-accessible path starts working automatically, and fall back to an
 * display-only operator setting. Media spoilers are tap-to-reveal, not
 * part of Telegram age verification.
 */
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-age');

export type AgeSettings = Readonly<{
  override?: boolean;
  country?: string;
  minAge?: number;
  botUsername?: string;
}>;

export type AgeStatus = Readonly<{
  required: boolean;
  source: 'telegram' | 'operator' | 'unknown';
  country?: string;
  minAge?: number;
  botUsername?: string;
  detail: string;
}>;

type ConfigObject = Record<string, unknown>;

const text = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : undefined;

const ageNumber = (value: unknown) =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 120
    ? value : undefined;

const username = (value: unknown) =>
  text(value)?.replace(/^@/, '').match(/^[a-z][a-z0-9_]{3,31}$/i)?.[0];

export function ageStatusFrom(config: ConfigObject | null | undefined,
  settings: AgeSettings = {}): AgeStatus {
  const country = text(config?.verify_age_country) ?? settings.country;
  const minAge = ageNumber(config?.verify_age_min) ?? settings.minAge;
  const botUsername = username(config?.verify_age_bot_username) ?? settings.botUsername;
  const common = {
    ...(country ? { country } : {}),
    ...(minAge ? { minAge } : {}),
    ...(botUsername ? { botUsername } : {}),
  };
  if (settings.override !== undefined) {
    return {
      required: settings.override, source: 'operator', ...common,
      detail: settings.override
        ? 'The operator has marked the status as required. This does not enforce age verification.'
        : 'The operator has marked the status as not required. This does not change Telegram policy.',
    };
  }
  const flag = config?.need_age_video_verification;
  if (typeof flag === 'boolean') {
    return {
      required: flag, source: 'telegram', ...common,
      detail: flag
        ? 'Reported by Telegram for this account’s jurisdiction.'
        : 'Telegram reports no age check for this account’s jurisdiction.',
    };
  }
  return {
    required: false, source: 'unknown', ...common,
    detail: 'Telegram stores this flag in help.getAppConfig, a user-only method; bot accounts receive BOT_METHOD_INVALID.',
  };
}

export class AgeVerifier {
  private cached?: { until: number; status: AgeStatus };
  constructor(
    private readonly readConfig: () => Promise<ConfigObject>,
    private readonly settings: AgeSettings = {},
    private readonly now: () => number = Date.now,
    private readonly ttlMs = 10 * 60_000,
  ) {}

  async status(): Promise<AgeStatus> {
    if (this.cached && this.cached.until > this.now()) return this.cached.status;
    let config: ConfigObject | null = null;
    let failure = '';
    // An explicit operator setting needs no network probe.
    if (this.settings.override === undefined) {
      try { config = await this.readConfig(); }
      catch (error) {
        failure = error instanceof Error ? error.message : String(error);
        log.debug('Age verification config lookup failed', error);
      }
    }
    let status = ageStatusFrom(config, this.settings);
    if (!config && status.source === 'unknown') {
      status = {
        ...status,
        detail: /BOT_METHOD_INVALID/.test(failure)
          ? 'help.getAppConfig is user-only, so bot accounts get BOT_METHOD_INVALID.'
          : 'The platform age-verification flag could not be read.',
      };
    }
    this.cached = { until: this.now() + this.ttlMs, status };
    return status;
  }

  invalidate() { this.cached = undefined; }
}

export function ageSourceLabel(status: AgeStatus): string {
  if (status.source === 'telegram') return 'Telegram config';
  if (status.source === 'operator') return 'Operator setting';
  return 'Unknown';
}
