// Re-contact guards for drafted follow-ups (v2). Spec: Trust and safety, How the app enforces it,
// and Drafts: footer by rule (legal research applied, 14 Dec). Pure functions on synced fields:
// no network call, no AI. Code writes every footer; Claude never does.

/** Opt-out lines by rule. Each one covers all marketing, not one deal (14 Dec). */
export const OPT_OUT = {
  /** Q1 and F1: live deals, a lighter wording. */
  live: "If the timing's not right, just say and I won't email you about this again or anything else.",
  /** L1, L2, L3, C1: recontact.footer, this by default. */
  revival: "If you'd rather not hear from me, just reply no and I won't get in touch again.",
};
const LIVE_RULES = new Set(['Q1', 'F1']);

/** Fixed words for the checks below. */
export const RECONTACT_COPY = {
  usNoAddress: 'Add your postal address in Settings to send this to a US contact.',
  noCompany: 'Add your company name in Settings, so the draft says who it is from.',
  mentionsUs: 'The draft mentions Salvage or heyife. Drafts never do.',
  soleTrader: 'Held: this may be a sole trader or a personal address. Confirm "This is a company, or we offered an opt-out when we got their details." to go on.',
  soleTraderConfirm: 'This is a company, or we offered an opt-out when we got their details.',
  amber: 'Consent rules are stricter in this country. Check before sending.',
  grey: 'Check local rules for email to this country.',
  tooOld: (/** @type {number} */ m) => `They stopped paying more than ${m} months ago, the limit you set. Not proposed.`,
  lastPaid: (/** @type {string} */ when) => `Last paid ${when}. You can set how long ago is too long in Settings.`,
};

/**
 * The footer code appends to a draft: rep and company, the opt-out line for the rule, and for a US
 * contact the postal address and the sales-email line.
 * @param {{ rule: string, rep: string, company: string, footer?: string | null, us: boolean, postal?: string | null }} o
 * @returns {{ footer: string | null, blocked: string[] }}
 */
export function draftFooter(o) {
  const blocked = [];
  const company = String(o.company ?? '').trim();
  const postal = String(o.postal ?? '').trim();
  if (!company) blocked.push(RECONTACT_COPY.noCompany);
  if (o.us && !postal) blocked.push(RECONTACT_COPY.usNoAddress);
  const line = LIVE_RULES.has(o.rule) ? OPT_OUT.live : String(o.footer ?? '').trim() || OPT_OUT.revival;
  const parts = [`${o.rep}, ${company || '[company]'}`, line];
  if (o.us) parts.push(postal || '[postal address]', `This is a sales email from ${company || '[company]'}.`);
  return { footer: parts.join('\n'), blocked };
}

/** Drafts never mention Salvage or heyife, and carry no heyife link or address. @param {string} text */
export const mentionsUs = (text) => /salvage|heyife/i.test(String(text ?? ''));

// ---------- country ----------

/** Consent needed even for B2B email: amber. */
export const AMBER = new Set(['DE', 'AT', 'PL', 'HU', 'CH']);
/** EU member states. Those not amber get the grey line. */
export const EU = new Set(['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE']);

/** Country names as Pipedrive's address field or a person may hold them, lower case → ISO code. */
const NAMES = {
  germany: 'DE', deutschland: 'DE', austria: 'AT', 'österreich': 'AT', oesterreich: 'AT', poland: 'PL', polska: 'PL',
  hungary: 'HU', 'magyarország': 'HU', magyarorszag: 'HU', switzerland: 'CH', schweiz: 'CH', suisse: 'CH', svizzera: 'CH',
  belgium: 'BE', bulgaria: 'BG', croatia: 'HR', cyprus: 'CY', czechia: 'CZ', 'czech republic': 'CZ', denmark: 'DK', estonia: 'EE',
  finland: 'FI', france: 'FR', greece: 'GR', ireland: 'IE', italy: 'IT', latvia: 'LV', lithuania: 'LT', luxembourg: 'LU',
  malta: 'MT', netherlands: 'NL', 'the netherlands': 'NL', portugal: 'PT', romania: 'RO', slovakia: 'SK', slovenia: 'SI',
  spain: 'ES', sweden: 'SE', 'united kingdom': 'GB', uk: 'GB', 'great britain': 'GB', england: 'GB', scotland: 'GB', wales: 'GB',
  'northern ireland': 'GB', 'united states': 'US', 'united states of america': 'US', usa: 'US', 'u.s.': 'US', 'u.s.a.': 'US', us: 'US',
};
/** Country-code domains that point to a country. Weak evidence, used only with no country field. */
const TLD = { gr: 'GR', uk: 'GB', us: 'US' };

/** A country field's value as an ISO code, or null. @param {unknown} v */
export function countryCode(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!s) return null;
  if (Object.hasOwn(NAMES, s)) return /** @type {string} */ (NAMES[/** @type {keyof typeof NAMES} */ (s)]);
  return /^[a-z]{2}$/.test(s) ? s.toUpperCase() : null;
}

/**
 * The contact's country: the person's country field, then the org's, then the email domain.
 * @param {{ person?: string | null, org?: string | null, emails?: string[] }} o
 * @returns {{ code: string, from: 'person' | 'org' | 'domain' } | null}
 */
export function contactCountry(o) {
  const p = countryCode(o.person);
  if (p) return { code: p, from: 'person' };
  const g = countryCode(o.org);
  if (g) return { code: g, from: 'org' };
  for (const e of o.emails ?? []) {
    const tld = String(e).toLowerCase().split('@')[1]?.split('.').pop() ?? '';
    const code = TLD[/** @type {keyof typeof TLD} */ (tld)] ?? (tld.length === 2 ? tld.toUpperCase() : null);
    if (code && (AMBER.has(code) || EU.has(code) || code === 'US' || code === 'GB')) return { code, from: 'domain' };
  }
  return null;
}

/** The warning for a country: amber, grey or none. A warning, never a block. @param {string | null | undefined} code */
export function countryWarning(code) {
  if (!code) return null;
  if (AMBER.has(code)) return { level: /** @type {const} */ ('amber'), text: RECONTACT_COPY.amber };
  if (EU.has(code)) return { level: /** @type {const} */ ('grey'), text: RECONTACT_COPY.grey };
  return null;
}

// ---------- sole traders ----------

/** Words in an org name that say it is a company, not a person trading alone. */
const COMPANY_WORDS = /(^|[\s,.(&])(ltd|limited|llp|plc|cic|inc|incorporated|llc|corp|corporation|co|company|gmbh|ag|kg|ug|sa|sas|sarl|sàrl|srl|spa|s\.p\.a|bv|nv|oy|oyj|ab|aps|as|asa|pty|pte|kft|zrt|sp\.?\s?z\s?o\.?o|s\.a|s\.l|sl|lda|group|holdings)\.?($|[\s,.)])/i;

/**
 * Held until the founder confirms: an org with no Ltd, Limited, LLP, PLC or similar in its name, a
 * deal with no org, or a person on a webmail domain. Local check on synced fields only.
 * @param {{ orgName?: string | null, emails?: string[], freeDomains: string[] }} o
 * @returns {'no_org' | 'no_company_word' | 'webmail' | null}
 */
export function soleTraderReason(o) {
  const free = new Set(o.freeDomains.map((d) => d.toLowerCase()));
  if ((o.emails ?? []).some((e) => free.has(String(e).toLowerCase().split('@')[1] ?? ''))) return 'webmail';
  const name = String(o.orgName ?? '').trim();
  if (!name) return 'no_org';
  if (!COMPANY_WORDS.test(name)) return 'no_company_word';
  return null;
}

// ---------- ex-customer age ----------

/**
 * Ex-customers (C1) by when they last paid. The founder sets the limit; blank means no limit, and
 * each draft shows when they last paid. Presented as the founder's choice, not as law.
 * @param {{ endedOn: string, asOf: string, maxMonths: number | null | undefined, when: string }} o endedOn and asOf YYYY-MM-DD
 * @returns {{ tooOld: boolean, line: string | null }}
 */
export function customerAge(o) {
  if (o.maxMonths == null) return { tooOld: false, line: RECONTACT_COPY.lastPaid(o.when) };
  const [y1, m1, d1] = o.endedOn.split('-').map(Number);
  const [y2, m2, d2] = o.asOf.split('-').map(Number);
  const months = (y2 - y1) * 12 + (m2 - m1) - (d2 < d1 ? 1 : 0);
  return months > o.maxMonths ? { tooOld: true, line: RECONTACT_COPY.tooOld(o.maxMonths) } : { tooOld: false, line: null };
}
