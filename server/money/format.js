// Money on screen, in the scan's base currency: the CRM's own (see accountCurrency in
// server/app/scanner.js). Amounts are whole hundredths of that currency ("pence" in field names).
// Whole units only, British number style, the currency's short symbol: £6,000, $6,000, €6,000.

/** @type {Map<string, Intl.NumberFormat>} */
const formats = new Map();

/** @param {string} currency ISO 4217 */
function fmt(currency) {
  const code = /^[A-Z]{3}$/.test(String(currency)) ? String(currency) : 'GBP';
  let f = formats.get(code);
  if (!f) {
    f = new Intl.NumberFormat('en-GB', { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol', minimumFractionDigits: 0, maximumFractionDigits: 0 });
    formats.set(code, f);
  }
  return f;
}

/** "£6,000" from 600000. @param {number} pence @param {string} [currency] */
export const money = (pence, currency = 'GBP') => fmt(currency).format(Math.round(pence / 100));

/** "£2,000" from 2000 (whole units, for rule labels). @param {number} amount @param {string} [currency] */
export const moneyUnits = (amount, currency = 'GBP') => fmt(currency).format(Math.round(amount));

/** "about £41k": thousands from £1,000 up. @param {number} pence @param {string} [currency] */
export const roughK = (pence, currency = 'GBP') => (pence >= 100_000 ? fmt(currency).format(Math.round(pence / 100_000)).replace(/(\d)(?!.*\d)/, '$1k') : money(pence, currency));

/** Any currency sign: £ $ € ¥ ₹ and the rest (Unicode Sc). */
export const CURRENCY_SIGN = /\p{Sc}/u;

/** ISO 4217 codes Node knows, for "USD 6,000" and "6,000 EUR". */
const CODES = new Set(Intl.supportedValuesOf('currency'));

/**
 * Money figures in a text, as whole hundredths, whatever the sign. "£6,000" or "$6,000" → 600000.
 * Codes count too: "USD 6,000", "6,000 EUR".
 * @param {string} text
 */
export function amountsIn(text) {
  const num = String.raw`(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(k)?`;
  const re = new RegExp(String.raw`(?:\p{Sc}|\b([A-Z]{3})\s?|\b[A-Z]{1,2}\p{Sc})\s?${num}|\b${num}\s?([A-Z]{3})\b`, 'gu');
  const out = [];
  for (const m of String(text).matchAll(re)) {
    const lead = m[2] != null;
    if (lead ? m[1] != null && !CODES.has(m[1]) : !CODES.has(m[8])) continue;
    const [whole, cents, k] = lead ? [m[2], m[3], m[4]] : [m[5], m[6], m[7]];
    const n = Number(whole.replace(/,/g, ''));
    out.push(k ? n * 100_000 : n * 100 + Number(cents ?? 0));
  }
  return out;
}
