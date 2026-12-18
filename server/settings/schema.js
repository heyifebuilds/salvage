// Settings: defaults and the Sift checks that guard every saved version.
// Claude only ever proposes changes; the counting code reads these values.

export const LOST_GROUPS = ['timing', 'budget', 'feature', 'competitor', 'no_decision', 'do_not_contact', 'other'];

export const FREE_EMAIL_DOMAINS = [
  'gmail.com', 'googlemail.com', 'outlook.com', 'outlook.co.uk', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'live.co.uk', 'msn.com',
  'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'aol.co.uk', 'proton.me', 'protonmail.com',
  'gmx.com', 'gmx.co.uk', 'mail.com', 'zoho.com', 'fastmail.com', 'hey.com',
  // UK ISPs
  'btinternet.com', 'btopenworld.com', 'sky.com', 'virginmedia.com', 'ntlworld.com', 'blueyonder.co.uk', 'talktalk.net',
  'tiscali.co.uk', 'plus.net', 'o2.co.uk', 'orange.net', 'tesco.net',
];

/**
 * @typedef {object} Feature
 * @property {string} name
 * @property {string[]} aliases
 * @property {string} shipped_on YYYY-MM-DD
 */

/**
 * @typedef {object} Settings
 * @property {number} version
 * @property {string} time_zone
 * @property {string} base_currency
 * @property {Record<string, number>} fx_rates 1 unit of the key currency in base currency
 * @property {{ proposal: number[] }} stages
 * @property {{ map: Record<string, string> }} lost_reasons
 * @property {{ quiet_days: number, lost_min_months: number, lost_max_months: number, fixed_lookback_months: number, revisit_lookback_months: number }} thresholds
 * @property {{ dnc_person_label_ids: number[], customer_org_label_ids: number[], cooldown_days: number }} skips
 * @property {string[]} free_email_domains
 * @property {Feature[]} features
 * @property {{ email_coverage_min: number, api_budget_share: number }} api
 * @property {{ idle: number, leaking: number }} win_back_rates
 * @property {number[]} sellers user ids; empty means all
 * @property {string} app_marker tag the app puts on anything it writes (v2)
 * @property {Recontact} [recontact] drafts (v2): footer, sender company, postal address, ex-customer age
 */

/**
 * @typedef {object} Recontact
 * @property {string} footer opt-out line for L1, L2, L3 and C1 drafts (Q1 and F1 have a fixed line)
 * @property {string} company_name the sender's company, in every draft footer
 * @property {string} postal_address added to drafts for US contacts
 * @property {number | null} max_customer_age_months set by the founder, blank (null) until set
 */

/** @returns {Recontact} */
export function defaultRecontact() {
  return { footer: "If you'd rather not hear from me, just reply no and I won't get in touch again.", company_name: '', postal_address: '', max_customer_age_months: null };
}

/** @returns {Settings} */
export function defaultSettings() {
  return {
    version: 1,
    time_zone: 'Europe/London',
    base_currency: 'GBP',
    fx_rates: {},
    stages: { proposal: [] },
    lost_reasons: { map: {} },
    thresholds: { quiet_days: 14, lost_min_months: 3, lost_max_months: 12, fixed_lookback_months: 24, revisit_lookback_months: 18 },
    skips: { dnc_person_label_ids: [], customer_org_label_ids: [], cooldown_days: 90 },
    free_email_domains: [...FREE_EMAIL_DOMAINS],
    features: [],
    api: { email_coverage_min: 0.3, api_budget_share: 0.25 },
    win_back_rates: { idle: 0.1, leaking: 0.6 },
    sellers: [],
    app_marker: 'rls:',
    recontact: defaultRecontact(),
  };
}

const RANGES = {
  quiet_days: [3, 90],
  lost_min_months: [1, 24],
  lost_max_months: [2, 36],
  fixed_lookback_months: [3, 36],
  revisit_lookback_months: [1, 36],
};

/**
 * Sift checks for a settings version. Returns reasons; empty means it may be saved.
 * @param {Settings} s
 * @param {{ stageIds?: number[] }} [crm] ids that exist in the CRM, when known
 * @returns {string[]}
 */
export function checkSettings(s, crm = {}) {
  const errs = [];
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    const v = /** @type {any} */ (s.thresholds)[k];
    if (!Number.isInteger(v) || v < lo || v > hi) errs.push(`thresholds.${k} must be a whole number from ${lo} to ${hi}`);
  }
  if (s.thresholds.lost_min_months >= s.thresholds.lost_max_months) errs.push('thresholds.lost_min_months must be under lost_max_months');
  for (const [reason, group] of Object.entries(s.lost_reasons.map)) {
    if (!LOST_GROUPS.includes(group)) errs.push(`lost reason "${reason}" maps to unknown group "${group}"`);
  }
  if (crm.stageIds) {
    for (const id of s.stages.proposal) if (!crm.stageIds.includes(id)) errs.push(`stage ${id} is not in the CRM`);
  }
  if (s.features.length > 10) errs.push('Quick setup takes at most 10 features');
  for (const f of s.features) {
    if (!f.name || !Array.isArray(f.aliases) || !f.aliases.length) errs.push(`feature "${f.name}" needs at least one alias`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.shipped_on)) errs.push(`feature "${f.name}" needs a shipped date`);
  }
  for (const k of ['idle', 'leaking']) {
    const r = /** @type {any} */ (s.win_back_rates)?.[k];
    if (!(typeof r === 'number' && r >= 0 && r <= 1)) errs.push(`win_back_rates.${k} must be from 0 to 1`);
  }
  for (const [cur, rate] of Object.entries(s.fx_rates)) {
    if (!(typeof rate === 'number' && rate > 0)) errs.push(`fx rate for ${cur} must be above 0`);
  }
  if (s.recontact) {
    const r = s.recontact;
    const age = r.max_customer_age_months;
    if (age != null && (!Number.isInteger(age) || age < 1 || age > 120)) errs.push('recontact.max_customer_age_months must be blank or a whole number from 1 to 120');
    if (typeof r.footer !== 'string' || !r.footer.trim() || r.footer.length > 300) errs.push('recontact.footer must be 1 to 300 characters');
    if (typeof r.company_name !== 'string' || r.company_name.length > 120) errs.push('recontact.company_name must be at most 120 characters');
    if (typeof r.postal_address !== 'string' || r.postal_address.length > 300) errs.push('recontact.postal_address must be at most 300 characters');
  }
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: s.time_zone });
  } catch {
    errs.push(`unknown time zone ${s.time_zone}`);
  }
  return errs;
}
