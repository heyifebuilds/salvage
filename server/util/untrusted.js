// CRM text going out of Salvage, to Claude or to the dashboard (Security pass, 14 Dec).
// Every untrusted_text is stripped of characters a reader can't see and capped, so a note can't
// hide instructions in invisible characters or flood Claude's context.

/**
 * Control characters (except newline and tab), zero-width, bidi marks and overrides, the line and
 * paragraph separators, soft hyphen, Arabic letter mark, Mongolian vowel separator, interlinear
 * annotation marks, the BOM, and Unicode tag characters (U+E0000 to U+E007F, which can spell out
 * hidden ASCII).
 */
// eslint-disable-next-line no-control-regex
export const INVISIBLE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u180E\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\uFFF9-\uFFFB\u{E0000}-\u{E007F}]/gu;

/** Field caps, in characters. A note is the only long field. */
export const CAPS = { field: 500, note: 2000, result_bytes: 64 * 1024 };

/** @param {unknown} s */
export function stripInvisible(s) {
  return String(s ?? '').replace(INVISIBLE, '');
}

/**
 * Strip and cap one piece of CRM text. Cut text ends in "..." so the reader can tell.
 * @param {unknown} s @param {number} [max]
 */
export function cleanUntrusted(s, max = CAPS.field) {
  const t = stripInvisible(s);
  if (t.length <= max) return t;
  // Don't cut a surrogate pair in half.
  let end = max - 3;
  const c = t.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end--;
  return `${t.slice(0, end)}...`;
}

/**
 * Walk a result and clean every { untrusted_text } it holds, in place on a copy.
 * Notes get the longer cap; everything else the field cap.
 * @template T @param {T} value @returns {T}
 */
export function sanitiseUntrusted(value) {
  return walk(value, 0);
}

/** @param {any} v @param {number} depth @returns {any} */
function walk(v, depth) {
  if (depth > 20 || v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const [k, x] of Object.entries(v)) out[k] = walk(x, depth + 1);
  if (typeof v.untrusted_text === 'string') {
    out.untrusted_text = cleanUntrusted(v.untrusted_text, v.source?.type === 'note' ? CAPS.note : CAPS.field);
  }
  return out;
}

/** Bytes of a result as JSON. @param {unknown} v */
export const jsonBytes = (v) => Buffer.byteLength(JSON.stringify(v ?? null), 'utf8');
