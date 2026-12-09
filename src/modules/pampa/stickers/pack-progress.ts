// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { View } from '../ui/cards.js';

export type PackProgress = Readonly<{ ready: number; total: number; stage: 'converting' | 'checking' | 'publishing' | 'verifying' }>;

export function segmentedPackBar(ready: number, total: number) {
  const percent = total ? Math.floor(100 * ready / total) : 0;
  const filled = Math.floor(percent / 10);
  const bar = '▰'.repeat(filled) + '▱'.repeat(10 - filled);
  return `${bar}  ${percent}%`;
}

export function packProgressView(source: string, progress: PackProgress, mode: 'convert' | 'copy' = 'convert'): View {
  const total = Math.max(0, progress.total);
  const ready = Math.min(total, Math.max(0, progress.ready));
  const publishing = progress.stage === 'publishing';
  const verifying = progress.stage === 'verifying';
  const copying = mode === 'copy';
  return {
    title: copying ? 'Copying pack' : 'Converting to custom emoji',
    quote: copying ? 'Sticker toolkit' : 'Emoji pack conversion',
    iconEmoji: '🎨', icon: 'guide',
    featured: verifying ? 'Checking whether Telegram published the pack…' : publishing ? 'Publishing pack…' : copying ? 'Checking the source pack…' : 'Converting stickers…',
    columns: ['DETAIL', 'VALUE'],
    rows: [['Source', source], ['Progress', segmentedPackBar(ready, total)],
      ['Items ready', `${ready} / ${total}`]],
    noteLines: verifying ? ['The publish request timed out. The bot is checking the result, not creating another pack.'] : publishing
      ? ['The pack link appears after Telegram confirms it.']
      : [copying ? 'Telegram copies the pack in one step after the source is verified.' :
        'This card updates as items become ready.'],
  };
}

/** Coalesce intermediate edits; wait for an in-flight edit before writing the final result. */
export class PackProgressEdits {
  private queued?: View;
  private timer?: ReturnType<typeof setTimeout>;
  private editing?: Promise<void>;
  private closed = false;
  private next: number;

  constructor(private readonly edit: (view: View) => Promise<unknown>, private readonly intervalMs = 3500) {
    this.next = Date.now() + intervalMs;
  }

  push(view: View) {
    if (this.closed) return;
    this.queued = view;
    this.schedule();
  }

  private schedule() {
    if (this.closed || !this.queued || this.editing || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.closed) return;
      const view = this.queued;
      this.queued = undefined;
      if (!view) return;
      this.next = Date.now() + this.intervalMs;
      this.editing = Promise.resolve().then(() => this.edit(view)).then(() => undefined, () => undefined);
      void this.editing.then(() => {
        this.editing = undefined;
        this.schedule();
      });
    }, Math.max(0, this.next - Date.now()));
    this.timer.unref();
  }

  async close() {
    this.closed = true;
    this.queued = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.editing;
  }
}
