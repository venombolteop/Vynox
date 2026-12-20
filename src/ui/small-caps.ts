import type { Icon } from './emoji.js';

/** Style interface copy only; never manipulate HTML attributes or application data. */
const glyphs: Readonly<Record<string, string>> = {
  a:'ᴀ', b:'ʙ', c:'ᴄ', d:'ᴅ', e:'ᴇ', f:'ꜰ', g:'ɢ', h:'ʜ', i:'ɪ', j:'ᴊ', k:'ᴋ', l:'ʟ', m:'ᴍ',
  n:'ɴ', o:'ᴏ', p:'ᴘ', q:'ǫ', r:'ʀ', s:'ꜱ', t:'ᴛ', u:'ᴜ', v:'ᴠ', w:'ᴡ', x:'x', y:'ʏ', z:'ᴢ',
};

// Commands, clickable names, URLs and HTML entities have to stay copyable.
const literal = /(?:https?:\/\/|tg:\/\/|www\.)[^\s<]+|@[A-Za-z0-9_]+|(?<![\p{L}\p{N}_/])[\/#][A-Za-z][A-Za-z0-9_-]*(?:@[A-Za-z0-9_]+)?(?: +(?:on|off|open|admins|enable|disable|track|queue|file|noformat|confirm)(?![\p{L}\p{N}_]))?|&lt;[A-Za-z][A-Za-z0-9 _-]{0,40}&gt;|<[A-Za-z][A-Za-z0-9 _-]{0,40}>|&(?:#[0-9]+|#x[0-9a-f]+|[A-Za-z]+);|\b(?:MTProto|mtcute|Node\.js|NTgCalls|FFmpeg|YouTube|IST|UTC|SQLite|(?:VM|RPC)_[A-Z0-9_]+|v\d+(?:\.\d+){1,3}|(?=[a-f0-9]*\d)[a-f0-9]{8,40})\b|“[^”]*”/giu;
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
export function styleInterface(fragment: string) {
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
export type RichStyle = {
  firstHeadingIsData?: boolean; styleRowLabels?: boolean; styleButtons?: boolean; styleReplyValues?: boolean;
  icon?: (role: Icon) => string;
};
const alreadyIcon = /^\s*(?:<tg-emoji\b|<img\b|[\p{Extended_Pictographic}\p{Emoji_Presentation}])/u;
const headerIcon = /^(?:detail|metric|command|topic|#|track details|role|component|resource)$/i;

export function styleRichUi(markup: string, options: RichStyle = {}) {
  const decorate = (value: string, role: Icon) => options.icon && !alreadyIcon.test(value)
    ? options.icon(role) + ' ' + value : value;
  let first = true;
  let themed = markup.replace(/(<h[1-6]\b[^>]*>)([\s\S]*?)(<\/h[1-6]>)/gi, (whole, start, value, end) => {
    if (first) { first = false; if (options.firstHeadingIsData) return whole; }
    return start + styleInterface(value) + end;
  }).replace(/(<aside><i>)([\s\S]*?)(<\/i><\/aside>)/gi,
    (_whole, start, value, end) => start + decorate(styleInterface(value), 'INFO') + end)
    .replace(/(<th\b[^>]*>)([\s\S]*?)(<\/th>)/gi,
      (_whole, start, value, end) => start + (headerIcon.test(value.trim()) ? decorate(styleInterface(value), 'QUEUE') : styleInterface(value)) + end)
    .replace(/(<tg-button\b[^>]*>)([\s\S]*?)(<\/tg-button>)/gi,
      (whole, start, value, end) => options.styleButtons === false ? whole : start + styleInterface(value) + end);
  const statusLabel = /^(?:status|state|player|mode|assistant|enabled|verified|premium|telegram premium|loop|session|voice chat|visibility|template|global ban|updates|member reports|start source|queue|up next)$/i;
  const statusValue = /^(?:on|off|online|offline|yes|no|playing|paused|idle|interrupted|open to members|admins only|current track|entire queue|not playing|stopped unexpectedly|queue is empty|empty|connected|authorized · online|idle at startup|on hold|enabled|disabled|reversed|published|not published|available|not available|not tracked|public|private|unknown|default|custom|not applicable|not set|start with argument|start without argument)$/i;
  const generatedValue = /^(?:details|applies to|saved|media sources|privacy|destination|format|reason)$/i;
  themed = themed.replace(/(<tr>\s*<td>)([\s\S]*?)(<\/td>\s*<td>)([\s\S]*?)(<\/td>)/gi,
    (whole, start, label, between, value, end) => {
      const bare = label.replace(/<tg-emoji\b[^>]*>[\s\S]*?<\/tg-emoji>|<[^>]+>|[^a-z ]/gi, '').trim();
      if ((statusLabel.test(bare) && statusValue.test(value.trim())) ||
          (options.styleReplyValues && generatedValue.test(bare) && !/<(?:a|code|pre)\b/i.test(value)))
        return start + label + between + styleInterface(value) + end;
      return whole;
    });
  if (options.styleRowLabels !== false) themed = themed.replace(/(<tr>\s*<td>)([\s\S]*?)(<\/td>)/gi,
    (whole, start, value, end) => /^(?:\s*#|\s*\/)/.test(value) || /^\s*<b>\s*[#/]/.test(value)
      ? whole : start + styleInterface(value) + end);
  return themed;
}
