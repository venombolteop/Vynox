import { premiumIcon as icon, type EmojiPalette, type Icon } from './emoji.js';

export const escape = (value: unknown) => String(value).replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const quote = (value: string, ids: EmojiPalette, symbol?: Icon) =>
  `<aside><i>${symbol ? icon(symbol, ids) + ' ' : ''}${escape(value)}</i></aside>`;
export const title = (text: string, ids: EmojiPalette, symbol: Icon = 'MUSIC') =>
  `<h4>${icon(symbol, ids)} ${escape(text)}</h4>`;
const rowIcons: Readonly<Record<string, Icon>> = {
  Progress: 'CLOCK', Position: 'CLOCK', 'Requested by': 'USER', 'Up next': 'QUEUE', Queue: 'QUEUE',
  Queued: 'QUEUE', Loop: 'UPDATE', 'Skip votes': 'VOTES', Recovery: 'UPDATE', Lyrics: 'LYRICS',
  Artist: 'USER', Track: 'MUSIC', Bot: 'BOT', Assistant: 'USER', Player: 'PLAY', 'Chat access': 'SETTINGS',
  'Group access': 'GROUP', Music: 'MUSIC', Source: 'SOURCE', 'Media sources': 'SOURCE', 'Group settings': 'SETTINGS',
  Status: 'STATUS', Uptime: 'CLOCK', Start: 'PLAY', Find: 'SEARCH', Playlist: 'QUEUE', Controls: 'SETTINGS',
};
type Row = readonly [label: string, escapedValue: string, symbol?: Icon];
export function table(rows: readonly Row[], ids: EmojiPalette, headings: readonly [string, string] = ['DETAIL','VALUE']) {
  return `<table bordered striped compact><tr><th>${escape(headings[0])}</th><th>${escape(headings[1])}</th></tr>` +
    rows.map(([label, value, symbol]) => {
      const role = symbol ?? (Object.hasOwn(rowIcons, label) ? rowIcons[label]! : /^\d{2}$/.test(label) ? 'QUEUE' : 'INFO');
      return `<tr><td>${icon(role, ids)} <b>${escape(label)}</b></td><td>${value}</td></tr>`;
    }).join('') + '</table>';
}
type Button = { text: string; icon: Icon; symbol?: string; style?: 'primary' | 'success' | 'danger' } &
  ({ data: string; url?: never } | { url: string; data?: never });
export function buttonRow(items: readonly Button[], ids: EmojiPalette) {
  const markup = items.map(item => {
    const themed = icon(item.icon, ids);
    const glyph = item.symbol && !themed.startsWith('<tg-emoji ') ? escape(item.symbol) : themed;
    return `<tg-button type="${item.url ? 'url' : 'callback_data'}" style="${item.style ?? 'primary'}" ` +
      (item.url ? `url="${escape(item.url)}">` : `data="${escape(item.data)}">`) +
      `${glyph} ${escape(item.text)}</tg-button>`;
  }).join('');
  return markup ? `<tg-button-row align="center">${markup}</tg-button-row>` : '';
}
