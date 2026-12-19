// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import { randomBytes } from 'node:crypto';
import type { Chat, Message, TelegramClient, User } from '@mtcute/node';
import { profileMention, type View } from '../ui/cards.js';
import { chatMode } from '../ui/delivery.js';
import { setupSettingKeys, type GroupState, type SetupChange, type SetupSetting, type SetupSnapshot } from './group-state.js';
import { mayManageRules } from './rules.js';
import { createLogger } from '../../../logger.js';

const log = createLogger('pampa-setup');

export const SETUP_CALLBACK_PREFIX = 'pampa:setup:';
const PREVIEW_TTL = 3 * 60_000;
const UNDO_TTL = 5 * 60_000;
const MAX_PENDING = 256;
const labels = { 'karma.on': 'Karma', reports: 'Member reports', goodbye: 'Goodbye messages' } satisfies Record<SetupSetting, string>;

const presets = {
  public: { title: 'Public Community', description: 'Encourage participation and make it easy to report problems.',
    target: { 'karma.on': 'on', reports: 'on', goodbye: null } },
  support: { title: 'Support Group', description: 'Keep the group focused on support with reports, not social notifications.',
    target: { 'karma.on': null, reports: 'on', goodbye: null } },
  private: { title: 'Private Club', description: 'Keep karma and goodbye cards on, with public report notifications off.',
    target: { 'karma.on': 'on', reports: null, goodbye: 'on' } },
} as const satisfies Record<string, { title: string; description: string; target: Record<SetupSetting, 'on' | null> }>;

type Preset = keyof typeof presets;
type Client = Pick<TelegramClient, 'getChatMember'>;
type Pending = Readonly<{ kind: 'apply' | 'undo'; chat: number; actor: number; expiresAt: number;
  preset: Preset; changes: readonly SetupChange[] }>;

function findPreset(value: string): Preset | undefined {
  const name = value.trim().toLowerCase().replace(/[\s_]+/g, '-');
  if (name === 'public' || name === 'public-community') return 'public';
  if (name === 'support' || name === 'support-group') return 'support';
  if (name === 'private' || name === 'private-club') return 'private';
}

function base(title: string, quote: string, options: Partial<View> = {}): View {
  return { title, quote, icon: 'signal', iconEmoji: '⚙️', ...options };
}

function turn(value: string | null) { return value === 'on' ? 'On' : 'Off'; }

function settingsRows(changes: readonly SetupChange[]): NonNullable<View['rows']> {
  return changes.map(({ key, before, next }) =>
    [labels[key], turn(before.value) === turn(next) ? turn(next) + ' · unchanged' : turn(before.value) + ' → ' + turn(next)]);
}

function planned(snapshot: SetupSnapshot, preset: Preset): SetupChange[] {
  return setupSettingKeys.map(key => {
    const before = snapshot[key];
    const desired = presets[preset].target[key];
    // Do not rewrite a logically unchanged legacy value.
    return { key, before, next: turn(before.value) === turn(desired) ? before.value : desired };
  });
}

async function authorized(tg: Client, chat: Chat, actor: Message['sender'] | User): Promise<boolean> {
  if (chatMode(chat) !== 'group' || !Number.isSafeInteger(chat.id) || chat.id >= 0 ||
      actor.type !== 'user' || actor.isBot || actor.isDeleted || !Number.isSafeInteger(actor.id) || actor.id <= 0) return false;
  const member = await tg.getChatMember({ chatId: chat.inputPeer, userId: actor }).catch(error => {
    log.debug('Setup admin membership lookup failed', error);
    return null;
  });
  return mayManageRules(member?.status) && !member?.permissions?.anonymous;
}

export class SetupPresets {
  private readonly pending = new Map<string, Pending>();
  constructor(private readonly state: GroupState, private readonly clock = Date.now) {}

  private remember(action: Omit<Pending, 'expiresAt'>) {
    const now = this.clock();
    for (const [token, pending] of this.pending) {
      if (pending.expiresAt <= now) this.pending.delete(token);
      if (pending.kind === 'apply' && action.kind === 'apply' && pending.chat === action.chat &&
          pending.actor === action.actor) this.pending.delete(token);
    }
    if (this.pending.size >= MAX_PENDING) {
      const older = this.pending.keys().next().value;
      if (older !== undefined) this.pending.delete(older);
    }
    const token = randomBytes(12).toString('base64url');
    this.pending.set(token, { ...action, expiresAt: now + (action.kind === 'apply' ? PREVIEW_TTL : UNDO_TTL) });
    return SETUP_CALLBACK_PREFIX + token;
  }

  async command(tg: Client, chat: Chat, message: Message, args: string): Promise<View> {
    const actor = message.sender;
    if (!await authorized(tg, chat, actor)) {
      return base('Group setup', 'Group admins only', { featured: 'Use a named admin account in your group.' });
    }
    const preset = findPreset(args);
    if (!preset) {
      return base('Group setup', 'Choose a preset to preview', {
        featured: args.trim() ? 'Preset not found. Choose one below.' : undefined,
        columns: ['PRESET', 'PREVIEW'],
        rows: [['Public Community', '/setup public'], ['Support Group', '/setup support'], ['Private Club', '/setup private']],
        noteLines: ['A preview never changes your settings.'],
      });
    }
    const before = this.state.setupSnapshot(chat.id);
    const changes = planned(before, preset);
    const changed = changes.some(change => change.next !== change.before.value);
    const previewNotes = changed ? ['Apply within 3 minutes. Log destinations, rules and moderation protections won’t change.'] :
      ['This group already matches the preset.'];
    if (before.reports.value !== 'on' && presets[preset].target.reports === 'on' &&
        this.state.setting(chat.id, 'log.channel.verified')) {
      previewNotes.push('New reports will also go to the existing linked logger.');
    }
    return base(presets[preset].title, 'Setup preview · nothing changed yet', {
      featured: presets[preset].description,
      columns: ['SETTING', 'CURRENT → PRESET'],
      rows: settingsRows(changes),
      noteLines: previewNotes,
      buttons: changed ? [[{ label: 'Apply preset', style: 'success', iconEmoji: '✅',
        callback: this.remember({ kind: 'apply', chat: chat.id, actor: actor.id, preset, changes }) }]] : undefined,
    });
  }

  async callback(tg: Client, chat: Chat, actor: User, data: string): Promise<{ view?: View; toast?: string }> {
    const token = data.startsWith(SETUP_CALLBACK_PREFIX) ? data.slice(SETUP_CALLBACK_PREFIX.length) : '';
    if (!/^[\w-]{16}$/.test(token)) return { toast: 'This setup button is invalid.' };
    const item = this.pending.get(token);
    if (!item || item.expiresAt <= this.clock()) {
      this.pending.delete(token);
      return { toast: 'This setup button expired. Start with /setup.' };
    }
    if (item.chat !== chat.id || item.actor !== actor.id) {
      return { toast: 'This button belongs to the admin who requested it in this group.' };
    }
    if (!await authorized(tg, chat, actor)) return { toast: 'You need to be a current group admin.' };

    // Re-read after permission lookup: concurrent taps must not both use the token.
    if (this.pending.get(token) !== item || item.expiresAt <= this.clock()) {
      return { toast: 'This setup button expired or was already used.' };
    }
    this.pending.delete(token);
    const after = this.state.compareSetupChanges(chat.id, item.changes);
    if (!after) {
      return {
        toast: 'Settings changed. Nothing was overwritten.',
        view: base('Settings changed', 'Setup stopped safely', {
          featured: 'A newer change was detected. Nothing was overwritten.',
          noteLines: item.kind === 'apply' ? ['Open /setup again to get a fresh preview.'] : undefined,
        }),
      };
    }
    const changed = item.changes.filter(change => change.next !== change.before.value);
    const rows: NonNullable<View['rows']> = [...settingsRows(changed),
      [item.kind === 'apply' ? 'Applied by' : 'Restored by', profileMention(actor)]];
    if (item.kind === 'undo') {
      return { toast: 'Previous settings restored.', view: base('Preset undone', presets[item.preset].title, {
        columns: ['SETTING', 'RESULT'], rows,
      }) };
    }
    const reverse = changed.map(({ key, before }) => ({ key, before: after[key], next: before.value }));
    const undo = this.remember({ kind: 'undo', chat: chat.id, actor: actor.id, preset: item.preset, changes: reverse });
    return { toast: 'Preset applied.', view: base('Preset applied', presets[item.preset].title, {
      columns: ['SETTING', 'CHANGE'], rows,
      noteLines: ['Undo is available for 5 minutes. It won’t overwrite newer edits.'],
      buttons: [[{ label: 'Undo setup', iconEmoji: '↩️', style: 'primary', callback: undo }]],
    }) };
  }
}
