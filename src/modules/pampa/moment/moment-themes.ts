// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { ButtonStyle } from '../ui/cards.js';

type Theme = {
  label: string; icon: string; style: ButtonStyle;
  accent: string; soft: string; glow: string; edge: string; surface: string;
};

export const momentThemes = {
  crimson: { label: 'Crimson', icon: '🔴', style: 'danger',
    accent: '#ff526e', soft: '#ff8ca0', glow: '#921e42', edge: '#241019', surface: '#1a1419' },
  sapphire: { label: 'Sapphire', icon: '🔵', style: 'primary',
    accent: '#55a8ff', soft: '#91d0ff', glow: '#2044a3', edge: '#101b34', surface: '#111827' },
  emerald: { label: 'Emerald', icon: '🟢', style: 'success',
    accent: '#40e5a9', soft: '#8cf5ce', glow: '#116f54', edge: '#11261d', surface: '#111e1a' },
  violet: { label: 'Violet', icon: '🟣', style: 'primary',
    accent: '#b586ff', soft: '#d6baff', glow: '#63399e', edge: '#211438', surface: '#1b1428' },
  gold: { label: 'Gold', icon: '🟡', style: 'primary',
    accent: '#ffbf53', soft: '#ffe2a0', glow: '#8d5b19', edge: '#291d11', surface: '#211910' },
} as const satisfies Record<string, Theme>;

export type MomentTheme = keyof typeof momentThemes;
export const momentThemeRows = [['crimson', 'sapphire'], ['emerald', 'violet'], ['gold']] as const;
export const isMomentTheme = (key: string | undefined): key is MomentTheme =>
  key !== undefined && Object.hasOwn(momentThemes, key);

export function momentWatermark(username?: string) {
  const handle = username?.replace(/^@/, '');
  return handle && /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(handle) ? '@' + handle : '@PampaRobot';
}
