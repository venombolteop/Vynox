// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

import type { CardCell, View } from './cards.js';

/**
 * Give short runtime replies the same table treatment as detailed group cards.
 * Preserve existing sections, mentions, media, lengthy note text and all callbacks.
 */
export function themedGroupReply(view: View): View {
  if (view.linesAreData || view.featuredIsData || view.rows?.length || view.rawRows?.length || view.sections?.length || view.detailSections?.length ||
      view.noteLines?.length || view.nativePhoto || view.img) return view;
  const lines = view.lines?.filter(line => line.trim()) ?? [];
  const values = [...(view.featured ? [view.featured] : []), ...lines];
  if (!values.length || values.length > 3 || values.some(line => line.length > 240 || line.includes('\n'))) return view;
  const result: (readonly [string, CardCell])[] = [];
  if (view.featured) result.push(['Result', view.featured]);
  for (const [i, line] of lines.entries()) {
    const label = /^use |^try |^run |^send |^reply /i.test(line) ? 'Next step' :
      lines.length > 1 ? 'Detail ' + (i + 1) : 'Details';
    result.push([label, line]);
  }
  return {
    ...view, quote: view.quote ?? 'Group Tools · Command result', featured: undefined, lines: undefined,
    columns: ['DETAIL', 'RESULT'], rows: result, interfaceRows: true,
  };
}
