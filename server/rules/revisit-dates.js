// Finds "come back later" dates in CRM text for L3. Plain code, no AI.
// A date counts only in a sentence that also asks for a revisit ("come back", "revisit", ...).
// Anything unclear fails safe as no date: numeric dates like 03/04/2026 (day or month first?),
// holidays ("after Easter"), and vague spans ("in a few months").

import { addMonths, addDays, ymd, isValidDate } from '../util/dates.js';

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, 'a couple of': 2, couple: 2 };

const CUE = /\b(come back|coming back|get back|revisit|circle back|check back|check in|follow[- ]?up|reconnect|re-?engage|try (us )?again|reach (back )?out|touch base|call (back|again)|speak again|talk again|back in touch|get in touch|pick (this|it) (back )?up|reopen|look again|look at (this|it) again|reach back)\b/i;

/** @param {string} name */
const monthNum = (name) => MONTHS.findIndex((m) => m.startsWith(name.toLowerCase().slice(0, 3))) + 1;

/**
 * @typedef {{ date: string, kind: 'explicit' | 'relative', quote: string }} Revisit
 */

/**
 * Next occurrence of month m (1-12) after the anchor's month. Same month means next year.
 * @param {string} anchor @param {number} m
 */
function nextMonth(anchor, m) {
  const ay = +anchor.slice(0, 4);
  const am = +anchor.slice(5, 7);
  return m > am ? ay : ay + 1;
}

/**
 * Find revisit dates in text.
 * @param {string} text plain text (HTML already stripped)
 * @param {string} anchor 'YYYY-MM-DD' the text was written (note add_time, lost_time)
 * @returns {Revisit[]}
 */
export function findRevisits(text, anchor) {
  /** @type {Revisit[]} */
  const out = [];
  for (const raw of String(text ?? '').split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = raw.trim();
    if (!sentence || !CUE.test(sentence)) continue;
    const hit = parseDate(sentence, anchor);
    // A date on or before the day it was written is not a plan to come back (a typo, or history): fail safe.
    if (hit && hit.date > anchor) out.push({ ...hit, quote: sentence });
  }
  return out;
}

/**
 * The first date in a sentence, or null.
 * @param {string} s @param {string} anchor
 * @returns {{ date: string, kind: 'explicit' | 'relative' } | null}
 */
export function parseDate(s, anchor) {
  // "mid-March", "end-of-March" read like "mid March", "end of March".
  const t = s.toLowerCase().replace(/\b(end|start|beginning)-of-/g, '$1 of ').replace(/\b(early|mid|late)-(?=[a-z])/g, '$1 ');
  // Ambiguous numeric dates: 03/04/2026, 3.4.26, 03-04-2026. Fail safe for the whole sentence.
  if (/\b\d{1,2}[/.\-]\d{1,2}[/.\-]\d{2,4}\b/.test(t)) return null;

  /** @param {string} d @param {'explicit' | 'relative'} kind */
  const ok = (d, kind) => (isValidDate(d) ? { date: d, kind } : null);
  /** A calendar date only if that day exists: "31 April" fails safe, never rolls into May. */
  const exact = (/** @type {number} */ y, /** @type {number} */ mo, /** @type {number} */ day) => {
    const d = ymd(y, mo, day);
    return +d.slice(5, 7) === mo && +d.slice(8, 10) === day ? d : null;
  };
  let m;

  if ((m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(t))) return ok(`${m[1]}-${m[2]}-${m[3]}`, 'explicit');

  // 4 March 2026, 4th of March, 2026
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\b,?\\s+(\\d{4})\\b`).exec(t))) {
    const d = exact(+m[3], monthNum(m[2]), +m[1]);
    return d ? ok(d, 'explicit') : null;
  }
  // March 4, 2026 / March 4th 2026
  if ((m = new RegExp(`\\b${MON}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`).exec(t))) {
    const d = exact(+m[3], monthNum(m[1]), +m[2]);
    return d ? ok(d, 'explicit') : null;
  }
  // March 2026, early March 2026, end of March 2026, after March 2026
  if ((m = new RegExp(`\\b(?:(early|mid|late|end of|start of|beginning of|after)\\s+)?${MON}\\s+(\\d{4})\\b`).exec(t)))
    return ok(partOfMonth(+m[3], monthNum(m[2]), m[1]), 'explicit');
  // 4 March / 4th of March (no year)
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\b`).exec(t))) {
    const mon = monthNum(m[2]);
    const y = +anchor.slice(0, 4);
    const d = exact(y, mon, +m[1]);
    const next = d && d > anchor ? d : exact(y + 1, mon, +m[1]);
    return next ? ok(next, 'explicit') : null;
  }
  // in March, after March, early March (needs a lead word: "may" is also a verb)
  if ((m = new RegExp(`\\b(in|after|from|by|until|till|around|early|mid|late|end of|start of|beginning of)\\s+${MON}\\b`).exec(t))) {
    const mon = monthNum(m[2]);
    // The anchor's own month counts only if the day it points at is still ahead ("end of March",
    // written on 5 March, is 31 March this year). Otherwise it is the next one.
    const y = +anchor.slice(0, 4);
    const sameMonth = mon === +anchor.slice(5, 7) ? partOfMonth(y, mon, m[1]) : null;
    return ok(sameMonth && sameMonth > anchor ? sameMonth : partOfMonth(nextMonth(anchor, mon), mon, m[1]), 'explicit');
  }
  // Q3 2026
  if ((m = /\bq([1-4])\s+(\d{4})\b/.exec(t))) return ok(ymd(+m[2], (+m[1] - 1) * 3 + 1, 1), 'explicit');
  // Q3 (next one after the anchor)
  if ((m = /\bq([1-4])\b/.exec(t))) {
    const start = (+m[1] - 1) * 3 + 1;
    const y = +anchor.slice(0, 4);
    const d = ymd(y, start, 1);
    return ok(d > anchor ? d : ymd(y + 1, start, 1), 'relative');
  }
  if (/\bnext quarter\b/.test(t)) {
    const am = +anchor.slice(5, 7);
    const nextStart = Math.floor((am - 1) / 3) * 3 + 4;
    const y = +anchor.slice(0, 4) + (nextStart > 12 ? 1 : 0);
    return ok(ymd(y, ((nextStart - 1) % 12) + 1, 1), 'relative');
  }
  if (/\bnext month\b/.test(t)) return ok(addMonths(anchor.slice(0, 8) + '01', 1), 'relative');
  if (/\b(next year|the new year|new year)\b/.test(t)) return ok(ymd(+anchor.slice(0, 4) + 1, 1, 1), 'relative');
  if (/\bend of (the |this )?year\b/.test(t)) return ok(ymd(+anchor.slice(0, 4), 12, 31), 'relative');
  if ((m = /\bin\s+(\d{1,2}|a couple of|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(week|month)s?\b/.exec(t))) {
    const n = /^\d+$/.test(m[1]) ? +m[1] : NUMBER_WORDS[/** @type {keyof typeof NUMBER_WORDS} */ (m[1])];
    if (!n) return null;
    return ok(m[2] === 'week' ? addDays(anchor, n * 7) : addMonths(anchor, n), 'relative');
  }
  return null;
}

/**
 * The day a month phrase points at. "after March" means from 1 April.
 * @param {number} y @param {number} m @param {string | undefined} part
 */
function partOfMonth(y, m, part) {
  if (part === 'after') return m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1);
  if (part === 'mid') return ymd(y, m, 15);
  if (part === 'late') return ymd(y, m, 20);
  if (part === 'end of') return addDays(m === 12 ? ymd(y + 1, 1, 1) : ymd(y, m + 1, 1), -1);
  return ymd(y, m, 1);
}
