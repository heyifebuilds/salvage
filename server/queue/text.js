// Text that goes into Pipedrive (Spec: Text written into Pipedrive). A fixed template with only
// <p> and <br>; every slot escaped; control, zero-width and bidi characters removed; markdown links
// reduced to their words; lengths capped. Code never relies on Pipedrive to clean anything.

export const LIMITS = { why_now: 280, draft: 1200, note: 4000 };

import { INVISIBLE } from '../util/untrusted.js';

/** @param {unknown} s */
export function clean(s) {
  return String(s ?? '').replace(/\r\n?|[\u2028\u2029]/g, '\n').replace(INVISIBLE, '').replace(/\t/g, ' ').replace(/\[([^\]]*)\]\(([^)]*)\)/g, '$1').trim();
}

/** @param {string} s */
export function esc(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Escaped, line breaks as <br>. @param {string} s */
const slot = (s) => esc(s).replace(/\n/g, '<br>');

/**
 * The task note. Only <p> and <br>; nothing else adds tags.
 * @param {{ whyNow: string, draft: string | null, footer: string | null, endLine: string }} o
 */
export function noteHtml(o) {
  const parts = [`<p>${slot(clean(o.whyNow))}</p>`];
  if (o.draft) {
    parts.push(`<p>${slot('DRAFT, NOT SENT. Copy it into your own email if it helps.')}</p>`);
    parts.push(`<p>${slot(clean(o.draft))}${o.footer ? `<br><br>${slot(clean(o.footer))}` : ''}</p>`);
  }
  parts.push(`<p>${slot(clean(o.endLine))}</p>`);
  return parts.join('');
}

// Any scheme, any www., any IPv4 address, and any bare host.tld (a final label of 2 to 24 letters),
// so bit.ly, t.co and evil.xyz are caught, not only a fixed list of endings (Security pass, 14 Dec).
// Checked word by word with an anchored pattern, so hostile text can't make it slow. Common file
// names ("proposal.pdf") are not links.
const URL_WORD = /^(?:[a-z][a-z0-9+.-]{1,15}:\/\/\S*|www\.\S+|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?:\/\S*)?|(?:[a-z0-9-]{1,63}\.)+[a-z]{2,24}(?::\d+)?(?:\/\S*)?)$/i;
const FILE_EXT = /\.(pdf|docx?|xlsx?|pptx?|csv|txt|png|jpe?g|gif|md|js|json)$/i;
/** @param {string} text */
const linksIn = (text) => text.split(/[\s<>"'(),;[\]]+/)
  .map((w) => w.replace(/^[^a-z0-9]+/i, '').replace(/[.!?:]+$/, ''))
  .filter((w) => w && URL_WORD.test(w) && (/[/:]/.test(w) || !FILE_EXT.test(w)));
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PHONE_RE = /(?:\+?\d[\d\s().-]{7,}\d)/g;
/** Looks like a phone number, not a run of ids: a +, a leading 0, or brackets or dashes. */
const phoneLike = (/** @type {string} */ p) => /^\s*(\+|0|\()/.test(p) || /[()-]/.test(p);

/**
 * Red flags in a draft or why-now (Spec: Drafts from untrusted text): any link, and any email
 * address or phone number not already on the person's record. A red flag blocks approve.
 * @param {string} text @param {{ emails: string[], phones?: string[] }} known
 * @returns {string[]}
 */
export function redFlags(text, known) {
  const flags = [];
  const t = clean(text);
  // Longer than any note can be: refuse to check it, and say so (fails closed, and keeps the
  // patterns below fast; Security pass, 14 Dec).
  if (t.length > LIMITS.note) return [`Too long to check (over ${LIMITS.note} characters).`];
  const emails = new Set(known.emails.map((e) => e.toLowerCase()));
  const foundEmails = t.match(EMAIL_RE) ?? [];
  for (const e of foundEmails) if (!emails.has(e.toLowerCase())) flags.push(`An email address that isn't on the deal: ${e}`);
  const withoutEmails = t.replace(EMAIL_RE, ' ');
  for (const u of linksIn(withoutEmails)) flags.push(`A link that isn't on the deal: ${u}`);
  const phones = new Set((known.phones ?? []).map((x) => x.replace(/\D/g, '')));
  for (const p of t.match(PHONE_RE) ?? []) if (p.replace(/\D/g, '').length >= 9 && phoneLike(p) && !phones.has(p.replace(/\D/g, ''))) flags.push(`A phone number that isn't on the deal: ${p.trim()}`);
  return flags;
}

/** £ figures in a text, as whole pence. "£6,000" → 600000. @param {string} text */
export function poundsIn(text) {
  return [...clean(text).matchAll(/£\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?(k)?/gi)].map((m) => {
    const whole = Number(m[1].replace(/,/g, ''));
    return m[3] ? whole * 100_000 : whole * 100 + Number(m[2] ?? 0);
  });
}
