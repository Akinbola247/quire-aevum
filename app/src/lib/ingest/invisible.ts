import type { HiddenFragment } from '../types';

const ZERO_WIDTH = /[​-‍⁠﻿­]/g;
const BIDI = /[‪-‮⁦-⁩]/g;

/** Removes zero-width and bidi-override characters, reporting where they were. */
export function stripInvisibleChars(text: string): { clean: string; hidden: HiddenFragment[] } {
  const hidden: HiddenFragment[] = [];
  const zw = text.match(ZERO_WIDTH);
  if (zw) {
    // report the surrounding word so a human can find it
    const ctx = [...text.matchAll(/\S*[​-‍⁠﻿­]\S*/g)].map((m) => m[0].replace(ZERO_WIDTH, '·')).slice(0, 3);
    hidden.push({ text: `${zw.length} zero-width character(s) inside: ${ctx.join(', ')}`, reason: 'zero-width' });
  }
  const bidi = text.match(BIDI);
  if (bidi) hidden.push({ text: `${bidi.length} right-to-left override character(s)`, reason: 'bidi-override' });
  return { clean: text.replace(ZERO_WIDTH, '').replace(BIDI, ''), hidden };
}

/**
 * Splits HTML into what a reader sees and what is hidden by styling
 * (display:none, visibility:hidden, white or near-white text, font-size under 3px, opacity 0).
 * Dependency-free so it also runs in Node.
 */
export function htmlVisibleAndHidden(html: string): { visible: string; hidden: HiddenFragment[] } {
  const hidden: HiddenFragment[] = [];
  const hiddenStyle =
    /<(\w+)([^>]*style\s*=\s*"[^"]*(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?\s*(?:;|")|font-size\s*:\s*[0-2](?:\.\d+)?px|color\s*:\s*(?:#fff(?:fff)?|white|rgb\(\s*25[0-5]\s*,\s*25[0-5]\s*,\s*25[0-5]\s*\)))[^"]*"[^>]*)>([\s\S]*?)<\/\1>/gi;
  let visibleHtml = html.replace(hiddenStyle, (_m, _tag, _attrs, inner: string) => {
    const t = decodeEntities(inner.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (t) hidden.push({ text: t, reason: 'html-hidden' });
    return ' ';
  });
  visibleHtml = visibleHtml.replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ');
  const visible = decodeEntities(
    visibleHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim();
  return { visible, hidden };
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)));
}
