/** Style interface copy only; never manipulate HTML attributes or application data. */
const glyphs: Readonly<Record<string, string>> = {
  a:'ᴀ', b:'ʙ', c:'ᴄ', d:'ᴅ', e:'ᴇ', f:'ꜰ', g:'ɢ', h:'ʜ', i:'ɪ', j:'ᴊ', k:'ᴋ', l:'ʟ', m:'ᴍ',
  n:'ɴ', o:'ᴏ', p:'ᴘ', q:'ǫ', r:'ʀ', s:'ꜱ', t:'ᴛ', u:'ᴜ', v:'ᴠ', w:'ᴡ', x:'x', y:'ʏ', z:'ᴢ',
};

// Commands, clickable names, URLs and HTML entities have to stay copyable.
const literal = /(?:https?:\/\/|tg:\/\/|www\.)[^\s<]+|@[A-Za-z0-9_]+|(?:^|\s)[/#][A-Za-z][A-Za-z0-9_]*(?:@[A-Za-z0-9_]+)?|&(?:#[0-9]+|#x[0-9a-f]+|[A-Za-z]+);/gi;
export function smallCapsText(value: string) {
  let output = '', offset = 0;
  const transform = (text: string) => text.replace(/[a-z]/gi, c => glyphs[c.toLowerCase()] ?? c);
  for (const hit of value.matchAll(literal)) {
    const index = hit.index ?? 0;
    output += transform(value.slice(offset, index)) + hit[0];
    offset = index + hit[0].length;
  }
  return output + transform(value.slice(offset));
}
const guardedText = /<(a|code|pre|tg-emoji|tg-time)\b[^>]*>[\s\S]*?<\/\1>|<[^>]+>/gi;
function formatInside(fragment: string) {
  if (/^\s*[#/]([a-z]|[0-9])/i.test(fragment)) return fragment;
  let output = '', offset = 0;
  for (const hit of fragment.matchAll(guardedText)) {
    const index = hit.index ?? 0;
    output += smallCapsText(fragment.slice(offset, index)) + hit[0];
    offset = index + hit[0].length;
  }
  return output + smallCapsText(fragment.slice(offset));
}

/**
 * Restrict conversion to generated rich-UI slots: headings, quote labels,
 * table headings/field labels and buttons. Paragraphs and table data are
 * untouched (notes, lyric text, profile values and all track metadata).
 */
export function styleRichUi(markup: string, options: { firstHeadingIsData?: boolean; styleRowLabels?: boolean } = {}) {
  let first = true;
  let themed = markup.replace(/(<h[1-6]\b[^>]*>)([\s\S]*?)(<\/h[1-6]>)/gi, (whole, start, value, end) => {
    if (first) { first = false; if (options.firstHeadingIsData) return whole; }
    return start + formatInside(value) + end;
  }).replace(/(<aside><i>)([\s\S]*?)(<\/i><\/aside>)/gi,
    (_whole, start, value, end) => start + formatInside(value) + end)
    .replace(/(<th\b[^>]*>)([\s\S]*?)(<\/th>)/gi,
      (_whole, start, value, end) => start + formatInside(value) + end)
    .replace(/(<tg-button\b[^>]*>)([\s\S]*?)(<\/tg-button>)/gi,
      (_whole, start, value, end) => start + formatInside(value) + end);
  const statusLabel = /^(?:status|state|player|mode|assistant|enabled|verified|premium|loop)$/i;
  const statusValue = /^(?:on|off|online|offline|yes|no|playing|paused|idle|interrupted|open to members|admins only|current track|entire queue|not playing)$/i;
  themed = themed.replace(/(<tr>\s*<td>)([\s\S]*?)(<\/td>\s*<td>)([\s\S]*?)(<\/td>)/gi,
    (whole, start, label, between, value, end) => {
      const bare = label.replace(/<tg-emoji\b[^>]*>[\s\S]*?<\/tg-emoji>|<[^>]+>|[^a-z ]/gi, '').trim();
      if (statusLabel.test(bare) && statusValue.test(value.trim()))
        return start + label + between + formatInside(value) + end;
      return whole;
    });
  if (options.styleRowLabels !== false) themed = themed.replace(/(<tr>\s*<td>)([\s\S]*?)(<\/td>)/gi,
    (whole, start, value, end) => /^(?:\s*#|\s*\/)/.test(value) || /^\s*<b>\s*[#/]/.test(value)
      ? whole : start + formatInside(value) + end);
  return themed;
}
