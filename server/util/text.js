// Text helpers. CRM text is untrusted: these only read it, never run or render it.

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: "'", lsquo: "'", rdquo: '"', ldquo: '"',
  ndash: '-', mdash: '-', hellip: '...', pound: '£', euro: '€', shy: '',
};

/** @param {string} m @param {string} e */
function decodeEntity(m, e) {
  if (e[0] === '#') {
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return m;
    const ch = String.fromCodePoint(code);
    return ch === '\u2019' || ch === '\u2018' ? "'" : ch;
  }
  return ENTITIES[/** @type {keyof typeof ENTITIES} */ (e.toLowerCase())] ?? m;
}

/**
 * Strip HTML to plain text (Pipedrive note content is HTML). Linear in the input: script and style
 * blocks are cut with indexOf, and a tag is "<" then no "<" or ">" then ">", so a note of 100,000
 * "<" characters takes milliseconds, not seconds (Security pass, 14 Dec).
 * @param {string | null | undefined} html
 */
export function stripHtml(html) {
  if (!html) return '';
  return dropBlocks(String(html))
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{1,10});/gi, decodeEntity)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[ \t\r\f\v]+/g, ' ')
    .replace(/ ?\n[\n ]*/g, '\n')
    .trim();
}

/** Remove <script>...</script> and <style>...</style> blocks in one pass. @param {string} s */
function dropBlocks(s) {
  const lower = s.toLowerCase();
  let out = '';
  let i = 0;
  for (;;) {
    const a = lower.indexOf('<script', i);
    const b = lower.indexOf('<style', i);
    const start = a < 0 ? b : b < 0 ? a : Math.min(a, b);
    if (start < 0) return out + s.slice(i);
    const close = start === a ? '</script>' : '</style>';
    const end = lower.indexOf(close, start);
    // No closing tag: keep the text as it is; the tag stripper below takes the opening tag.
    if (end < 0) return out + s.slice(i);
    out += `${s.slice(i, start)} `;
    i = end + close.length;
  }
}

/**
 * Clean text for matching: lower case, punctuation to spaces, simple plural stemming.
 * @param {string | null | undefined} s
 * @returns {string[]} tokens
 */
export function tokens(s) {
  if (!s) return [];
  return String(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map(stem);
}

/** @param {string} w */
function stem(w) {
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/**
 * Does the token list contain the phrase's tokens contiguously?
 * @param {string[]} hay @param {string[]} needle
 */
export function containsPhrase(hay, needle) {
  if (!needle.length || needle.length > hay.length) return false;
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * Domain of an email address, lower case, or '' if none.
 * @param {string | null | undefined} email
 */
export function emailDomain(email) {
  const m = /@([^@\s<>]+)>?\s*$/.exec(String(email ?? '').trim());
  return m ? m[1].toLowerCase() : '';
}
