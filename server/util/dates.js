// Calendar-day maths in the founder's time zone. Dates are 'YYYY-MM-DD' strings.
// Rules read UTC times from the APIs; day counts are calendar days in settings.time_zone.

/** @type {Map<string, Intl.DateTimeFormat>} */
const fmts = new Map();

/**
 * Local calendar date of an ISO time in a time zone.
 * @param {string} iso
 * @param {string} tz
 * @returns {string}
 */
export function localDate(iso, tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
    fmts.set(tz, f);
  }
  return f.format(new Date(iso));
}

/** @param {string} d @returns {number} */
const utc = (d) => Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10));

/** @param {number} ms */
const fromUtc = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Whole days from a to b (b - a).
 * @param {string} a @param {string} b
 */
export function daysBetween(a, b) {
  return Math.round((utc(b) - utc(a)) / 86_400_000);
}

/** @param {string} d @param {number} n */
export function addDays(d, n) {
  return fromUtc(utc(d) + n * 86_400_000);
}

/**
 * Add calendar months, clamping to the month end (31 Jan + 1 month = 28 or 29 Feb).
 * @param {string} d @param {number} n
 */
export function addMonths(d, n) {
  const y = +d.slice(0, 4);
  const m = +d.slice(5, 7) - 1 + n;
  const ty = y + Math.floor(m / 12);
  const tm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const day = Math.min(+d.slice(8, 10), last);
  return fromUtc(Date.UTC(ty, tm, day));
}

/** @param {number} y @param {number} m 1-12 @param {number} day */
export function ymd(y, m, day) {
  return fromUtc(Date.UTC(y, m - 1, day));
}

/** @param {string} d */
export function isValidDate(d) {
  return /^\d{4}-\d{2}-\d{2}$/.test(d) && fromUtc(utc(d)) === d;
}
