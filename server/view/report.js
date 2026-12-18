// What the dashboard and the tools show, read only from the scans and findings tables (Spec:
// "Numbers come only from the scans and findings tables"). Plain code: every word is built here.
// CRM text (deal titles, names, notes, quotes) is passed on as untrusted_text, never as markup.

import { RULE_ORDER, BUCKET } from '../money/headline.js';
import { daysBetween } from '../util/dates.js';
import { stripHtml } from '../util/text.js';
import { money, roughK } from '../money/format.js';
import { crmKind, crmName } from '../crm/names.js';
import { cleanUntrusted } from '../util/untrusted.js';

/** @typedef {import('../db/engine.js').Db} Db */

export const RULE_NAMES = {
  Q1: 'Stalled proposals', L1: 'Lost to timing or budget', L2: 'Lost, now shipped', L3: 'Come back later',
  C1: 'Ex-customers', B1: 'Won, never paid', B2: 'Paying, not in the CRM', B3: 'Failed payments', F1: 'Slow first touch',
};

/** Fixed causes table (Spec: The ending). Order is the table's order. */
export const CAUSES = [
  { id: 'lost_owner', rules: ['L1', 'L2', 'L3', 'C1'], cause: 'Nobody owns lost deals once they close.', fix: 'A reactivation play, tested on half and held back on half.' },
  { id: 'q1_rule', rules: ['Q1'], cause: 'Proposals have no follow-up rule.', fix: 'A follow-up task on every proposal, day 3 and day 10.' },
  { id: 'billing', rules: ['B1', 'B2'], cause: "Billing and the CRM don't talk.", fix: 'Stripe connected to your CRM, so won means billed.' },
  { id: 'failed_pay', rules: ['B3'], cause: 'Failed payments go to nobody.', fix: 'An alert to the account owner on the first failure.' },
  { id: 'slow_touch', rules: ['F1'], cause: 'New leads wait too long.', fix: 'Lead routing with a first-touch target.' },
  { id: 'blank_reasons', rules: [], cause: 'Lost reasons are blank or vague.', fix: 'A required, short lost-reason list.' },
];

/** Shown next to every £ headline and in the README, word for word (Spec: What heyife.io needs before launch, Disclaimer). */
/**
 * The disclaimer for one scan: names the CRM it read, and Stripe only when billing was read.
 * @param {string} crm @param {boolean} [stripe]
 */
export const disclaimerFor = (crm, stripe = false) => DISCLAIMER
  .replace('CRM and billing data', stripe ? 'CRM and billing data' : 'CRM data')
  .replace('Not affiliated with Pipedrive or Stripe.', `Not affiliated with ${crm || 'your CRM vendor'}${stripe ? ' or Stripe' : ''}.`);

export const DISCLAIMER = 'Estimates from your own CRM and billing data, using the rules shown. They are not financial, legal or accounting advice. Check before you act. Provided as is under Apache-2.0, without warranty. Not affiliated with Pipedrive or Stripe.';

export const DISMISS_REASONS = { outside_crm: 'Handled outside the CRM', bad_data: 'Bad data', not_real: 'Not a real deal' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * The scan's base currency, from the settings version it ran on. Every amount of a scan is in it.
 * @param {Db} db @param {number} scanId
 */
export function scanCurrency(db, scanId) {
  const r = db.all('SELECT v.json FROM scans s JOIN settings_versions v ON v.version = s.settings_version WHERE s.id = ?', [scanId])[0];
  return r ? String(JSON.parse(String(r.json)).base_currency ?? 'GBP') : 'GBP';
}
/** 14 DEC 2026 @param {string} ymd */
export const shortDate = (ymd) => `${+ymd.slice(8, 10)} ${MONTHS[+ymd.slice(5, 7) - 1]} ${ymd.slice(0, 4)}`;

/**
 * @param {Db} db
 * @returns {number | null}
 */
export function latestScanId(db) {
  const r = db.all('SELECT max(id) AS id FROM scans')[0];
  return r?.id == null ? null : Number(r.id);
}

/**
 * Findings of a scan, parsed. Dismissed ones are left out of every number.
 * @param {Db} db @param {number} scanId
 */
export function findingsOf(db, scanId) {
  const currency = scanCurrency(db, scanId);
  return promoteOnOrg(db.all('SELECT * FROM findings WHERE scan_id = ? ORDER BY value_pence DESC, entity_key', [scanId]).map((r) => {
    const ev = JSON.parse(String(r.evidence_json ?? '{}'));
    return {
      id: Number(r.id),
      rule_id: String(r.rule_id),
      entity_key: String(r.entity_key),
      bucket: /** @type {'idle' | 'leaking' | 'untracked' | 'flagged'} */ (String(r.bucket)),
      value_pence: Number(r.value_pence),
      currency,
      confidence: /** @type {'High' | 'Medium' | 'Low'} */ (String(r.confidence)),
      inferred: Boolean(r.inferred),
      dismissed_reason: r.dismissed_reason == null ? null : String(r.dismissed_reason),
      full_value_pence: Number(ev.full_value_pence ?? r.value_pence),
      deal_id: ev.deal_id == null ? null : Number(ev.deal_id),
      org_id: ev.org_id ?? null,
      owner_id: ev.owner_id ?? null,
      label: ev.label ?? null,
      listed_reason: ev.listed_reason ?? null,
      also_matched: /** @type {string[]} */ (ev.also_matched ?? []),
      numbers: /** @type {Record<string, string | number | null>} */ (ev.numbers ?? {}),
      records: /** @type {{ type: string, id: number }[]} */ (ev.records ?? []),
      quote: /** @type {{ source: { type: string, id: number }, untrusted_text: string } | null} */ (ev.quote ?? null),
    };
  }));
}

/**
 * One org, one revival, after "Not right?": when every counted idle deal on an org is dismissed,
 * the biggest live deal listed as "smaller deal on org" counts in its place. Otherwise dismissing
 * the biggest deal would take the whole org out of the total.
 * @template {{ bucket: string, value_pence: number, full_value_pence: number, listed_reason: string | null, dismissed_reason: string | null, org_id: unknown, entity_key: string }} T
 * @param {T[]} rows
 * @returns {T[]}
 */
function promoteOnOrg(rows) {
  /** @type {Map<string, T[]>} */
  const byOrg = new Map();
  for (const f of rows) {
    if (f.bucket !== 'idle' || f.org_id == null) continue;
    const k = String(f.org_id);
    byOrg.set(k, [...(byOrg.get(k) ?? []), f]);
  }
  for (const list of byOrg.values()) {
    if (list.some((f) => !f.dismissed_reason && f.value_pence > 0)) continue;
    const next = list.filter((f) => !f.dismissed_reason && f.listed_reason === 'smaller_deal_on_org' && f.full_value_pence > 0)
      .sort((a, b) => b.full_value_pence - a.full_value_pence || a.entity_key.localeCompare(b.entity_key))[0];
    if (next) Object.assign(next, { value_pence: next.full_value_pence, listed_reason: null });
  }
  return rows.sort((a, b) => b.value_pence - a.value_pence || a.entity_key.localeCompare(b.entity_key));
}

/** @typedef {ReturnType<typeof findingsOf>[number]} Row */

/**
 * The scan's numbers, from its findings (so "Not right?" takes a finding out at once).
 * @param {Db} db @param {number} scanId
 */
export function scanSummary(db, scanId) {
  const scan = db.all('SELECT * FROM scans WHERE id = ?', [scanId])[0];
  if (!scan) return null;
  const meta = JSON.parse(String(scan.meta_json ?? '{}'));
  const all = findingsOf(db, scanId);
  const live = all.filter((f) => !f.dismissed_reason);
  const sum = (/** @type {string} */ b) => live.filter((f) => f.bucket === b).reduce((s, f) => s + f.value_pence, 0);
  const idle = sum('idle');
  const leaking = sum('leaking');
  const settings = db.all('SELECT json FROM settings_versions WHERE version = ?', [scan.settings_version])[0];
  const rates = settings ? JSON.parse(String(settings.json)).win_back_rates : { idle: 0.1, leaking: 0.6 };
  const counted = live.filter((f) => f.value_pence > 0);
  /** @type {{ rule_id: string, name: string, count: number, pence: number, high: number, medium: number, low: number }[]} */
  const perRule = [];
  for (const rule of [...RULE_ORDER, 'B2']) {
    const list = live.filter((f) => f.rule_id === rule);
    if (!list.length) continue;
    perRule.push({
      rule_id: rule, name: RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (rule)] ?? rule,
      count: list.length, pence: list.reduce((s, f) => s + (f.bucket === 'untracked' ? f.full_value_pence : f.value_pence), 0),
      high: list.filter((f) => f.confidence === 'High').length,
      medium: list.filter((f) => f.confidence === 'Medium').length,
      low: list.filter((f) => f.confidence === 'Low').length,
    });
  }
  perRule.sort((a, b) => b.pence - a.pence || RULE_ORDER.indexOf(a.rule_id) - RULE_ORDER.indexOf(b.rule_id));
  const lookback = settings ? Number(JSON.parse(String(settings.json)).thresholds?.fixed_lookback_months ?? 24) : 24;
  return {
    scan_id: scanId,
    run_at: String(scan.run_at),
    as_of: String(scan.as_of),
    settings_version: scan.settings_version == null ? null : Number(scan.settings_version),
    sift_passed: Boolean(scan.sift_passed),
    /** The tie-out check: every total adds up and every finding ties to records in the CRM copy. */
    tie_out_passed: Boolean(scan.sift_passed),
    demo: Boolean(meta.demo),
    crm: crmName(crmKind(db)),
    currency: settings ? String(JSON.parse(String(settings.json)).base_currency ?? 'GBP') : 'GBP',
    sources: /** @type {string[]} */ (meta.sources ?? ['pipedrive']),
    sellers: /** @type {{ sellers_total: number, sellers_seen: number, partial: boolean } | null} */ (meta.visibility ?? null),
    email_coverage: /** @type {{ open: number, with_email: number, share: number } | null} */ (meta.email_coverage ?? null),
    email_min: settings ? JSON.parse(String(settings.json)).api.email_coverage_min : 0.3,
    lost_months: /** @type {[number, number]} */ (settings ? ((t) => [t.lost_min_months, t.lost_max_months])(JSON.parse(String(settings.json)).thresholds) : [3, 12]),
    feature_warnings: meta.feature_warnings ?? [],
    lost_total: Number(meta.lost_total ?? 0),
    lost_blank: Number(meta.lost_blank ?? 0),
    features_count: Number(meta.features_count ?? 0),
    stage_map_approved: meta.stage_map_approved !== false,
    win_back_rates: /** @type {{ idle: number, leaking: number }} */ ({ idle: Number(rates.idle), leaking: Number(rates.leaking) }),
    /** Lost deals the lost-deal rules could not check: blank lost reason, lost within the lookback. Null on scans from before 0.1.5. */
    could_not_check: meta.lost_blank_recent == null ? null : { blank_lost_reason: Number(meta.lost_blank_recent), lookback_months: lookback },
    since_last: sinceLast(db, scanId, all),
    headline: {
      total_pence: idle + leaking,
      idle_pence: idle,
      leaking_pence: leaking,
      untracked_pence: live.filter((f) => f.bucket === 'untracked').reduce((s, f) => s + f.full_value_pence, 0),
      flagged_count: live.filter((f) => f.bucket === 'flagged').length,
      counted_findings: counted.length,
      expected_pence: Math.round(idle * rates.idle + leaking * rates.leaking),
      dismissed_count: all.length - live.length,
    },
    per_rule: perRule,
  };
}

/**
 * What a second scan can count: of the deals the scan before listed (counted, not dismissed),
 * how many are still on this scan's list and how many have left it.
 * @param {Db} db @param {number} scanId @param {Row[]} current every finding of this scan
 * @returns {{ previous_scan_id: number, listed_before: number, still_listed: number, off_list: number } | null}
 */
function sinceLast(db, scanId, current) {
  const prev = db.all('SELECT max(id) AS id FROM scans WHERE id < ?', [scanId])[0]?.id;
  if (prev == null) return null;
  // A deal marked "Not right?" since is not progress: leave it out of both sides.
  const dismissedNow = new Set(current.filter((f) => f.dismissed_reason).map((f) => f.entity_key));
  const before = findingsOf(db, Number(prev)).filter((f) => !f.dismissed_reason && f.value_pence > 0 && !dismissedNow.has(f.entity_key)).map((f) => f.entity_key);
  const now = new Set(current.filter((f) => !f.dismissed_reason).map((f) => f.entity_key));
  const still = before.filter((k) => now.has(k)).length;
  return { previous_scan_id: Number(prev), listed_before: before.length, still_listed: still, off_list: before.length - still };
}

/** @typedef {NonNullable<ReturnType<typeof scanSummary>>} Summary */

/** 0.1 -> "10%" @param {number} r */
const pct = (r) => `${Math.round(r * 1000) / 10}%`;

/**
 * The realistic figure, said as what it is: an assumption, with the raw total beside it.
 * @param {Summary} s
 */
export function assumption(s) {
  const r = s.win_back_rates;
  return {
    label: 'Assumption',
    text: `We assume ${pct(r.idle)} of stalled and ${pct(r.leaking)} of leaking value is recoverable.`,
    amount: `about ${roughK(s.headline.expected_pence, s.currency)}`,
    raw_total: money(s.headline.total_pence, s.currency),
  };
}

/** "Could not check": lost deals with a blank lost reason. Empty when there are none. @param {Summary} s */
export function couldNotCheck(s) {
  const n = s.could_not_check?.blank_lost_reason ?? 0;
  if (!n) return '';
  return `Could not check ${n} lost ${n === 1 ? 'deal' : 'deals'} from the last ${s.could_not_check?.lookback_months} months: the lost reason is blank.`;
}

/** The tie-out line under the report. @param {Summary} s */
export function tieOut(s) {
  return s.tie_out_passed
    ? 'Tie-out check passed: every total adds up and every finding ties to the records behind it.'
    : 'Tie-out check failed: a total does not add up, or a finding points at a record that is missing. Treat these numbers with care and run the scan again.';
}

/** "Since your last scan" line, or empty on a first scan. @param {Summary} s */
export function sinceLastLine(s) {
  const d = s.since_last;
  if (!d || !d.listed_before) return '';
  return `Since your last scan: ${d.off_list} of ${d.listed_before} ${d.listed_before === 1 ? 'deal' : 'deals'} ${d.off_list === 1 ? 'is' : 'are'} off the list, ${d.still_listed} still on it.`;
}

/**
 * The 3 reveal lines (Spec: Screen copy, Reveal lines). High-confidence counted findings only.
 * The 3 rules with the most High £, one line each; a leaking rule that fired always takes one.
 * L2 names its biggest feature but ranks on the rule's whole High £.
 * @param {Db} db @param {number} scanId @param {Summary} s
 */
export function revealLines(db, scanId, s) {
  const live = findingsOf(db, scanId).filter((f) => !f.dismissed_reason && f.confidence === 'High' && f.value_pence > 0 && !f.inferred);
  /** @type {Map<string, Row[]>} */
  const byRule = new Map();
  for (const f of live) {
    // Bars a rule must clear to make a line (Spec: Reveal lines, how each can be wrong).
    if (f.rule_id === 'Q1' && (!s.stage_map_approved || (s.email_coverage?.share ?? 0) < s.email_min)) continue;
    if (f.rule_id === 'L3' && f.numbers.date_kind !== 'explicit') continue;
    if (!['Q1', 'L1', 'L2', 'L3', 'B1', 'B3'].includes(f.rule_id)) continue;
    byRule.set(f.rule_id, [...(byRule.get(f.rule_id) ?? []), f]);
  }
  const ranked = [...byRule.entries()]
    .map(([rule, list]) => ({ rule, list, pence: list.reduce((t, f) => t + f.value_pence, 0) }))
    .sort((a, b) => b.pence - a.pence || RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule));
  let pick = ranked.slice(0, 3);
  const leaking = ranked.find((r) => BUCKET[r.rule] === 'leaking');
  if (leaking && !pick.includes(leaking)) pick = [...pick.slice(0, 2), leaking];
  const titles = (/** @type {number[]} */ ids) => ids.slice(0, 3).map((id) => {
    // ids here are cleaned: no nulls, no repeats (see below).
    const r = db.all('SELECT title FROM deals WHERE id = ?', [id])[0];
    return { id, title: { untrusted_text: String(r?.title ?? `Deal ${id}`), source: { type: 'deal', id } } };
  });
  return pick.map(({ rule, list, pence }) => {
    const raw = lineFor(rule, list, pence, s);
    // A B3 on an unmatched Stripe customer has no deal; several invoices can share one.
    const ids = [...new Set(raw.deal_ids.filter((x) => Number.isInteger(x)))];
    const line = { ...raw, deal_ids: ids };
    // The line names its deals: the three biggest, by name, each opening to its records.
    return { ...line, deals: titles(ids), more: Math.max(0, ids.length - 3) };
  });
}

/**
 * @param {string} rule @param {Row[]} list @param {number} pence @param {Summary} s
 * @returns {{ rule_id: string, text: string, pence: number, deal_ids: number[] }}
 */
function lineFor(rule, list, pence, s) {
  const deals = list.map((f) => /** @type {number} */ (f.deal_id));
  const n = list.length;
  const plural = (/** @type {number} */ k, /** @type {string} */ one, /** @type {string} */ many) => (k === 1 ? one : many);
  if (rule === 'L2') {
    /** @type {Map<string, Row[]>} */
    const byFeature = new Map();
    for (const f of list) byFeature.set(String(f.numbers.feature), [...(byFeature.get(String(f.numbers.feature)) ?? []), f]);
    const [rawFeature, rows] = [...byFeature.entries()].sort((a, b) => sumOf(b[1]) - sumOf(a[1]) || a[0].localeCompare(b[0]))[0];
    // Feature names can come from changelog text: cleaned, one line, capped before they go in a line.
    const feature = cleanUntrusted(rawFeature, 60).replace(/\s+/g, ' ').trim();
    const shipped = String(rows[0].numbers.shipped_on);
    const k = rows.length;
    return {
      rule_id: rule,
      text: `${k} ${plural(k, 'deal was', 'deals were')} lost for ${feature}. You shipped ${feature} in ${LONG_MONTHS[+shipped.slice(5, 7) - 1]}.`,
      pence: sumOf(rows),
      deal_ids: rows.map((f) => /** @type {number} */ (f.deal_id)),
    };
  }
  /** @type {Record<string, string>} */
  const words = {
    Q1: `${n} ${plural(n, 'proposal has', 'proposals have')} had no reply for ${list.reduce((m, f) => Math.min(m, Number(f.numbers.days_quiet ?? 14)), Infinity) >= 14 ? '14' : 'many'}+ days.`,
    L1: `${n} ${plural(n, 'deal was', 'deals were')} lost to timing or budget ${s.lost_months[0]} to ${s.lost_months[1]} months ago.`,
    L3: `${n} lost ${plural(n, 'deal has', 'deals have')} a come-back date that passed with no follow-up.`,
    B1: `${n} won ${plural(n, 'deal has', 'deals have')} no payment found in Stripe.`,
    B3: `${n} failed ${plural(n, 'payment has', 'payments have')} nothing logged in ${s.crm}.`,
  };
  return { rule_id: rule, text: words[rule], pence, deal_ids: deals };
}

const sumOf = (/** @type {Row[]} */ rows) => rows.reduce((t, f) => t + f.value_pence, 0);

/**
 * Coverage prompts that apply in M1 (Spec: Coverage prompts). Each ends on the next thing to do.
 * @param {Summary} s
 */
export function coveragePrompts(s) {
  const out = [];
  if (s.sellers?.partial) out.push({ id: 'partial', text: `Seeing deals from ${s.sellers.sellers_seen} of ${s.sellers.sellers_total} reps. Use an admin's token to scan the whole team.` });
  if (!s.features_count && s.lost_total) out.push({ id: 'changelog', text: `Add what you've shipped to check ${s.lost_total} lost deals against it.` });
  if (s.email_coverage && s.email_coverage.open && s.email_coverage.share < s.email_min) {
    out.push({ id: 'email', text: `Your reps' emails aren't visible to Salvage, so "no reply" uses calls, notes and tasks only. Ask reps to share synced email in ${s.crm} to make Stalled proposals sharper.` });
  }
  return out;
}

/**
 * Up to 3 causes from the fixed table, by the rules that fired.
 * @param {Summary} s
 */
export function causes(s) {
  const fired = new Set(s.per_rule.filter((r) => r.pence > 0 || r.rule_id === 'B2').map((r) => r.rule_id));
  const out = CAUSES.filter((c) => c.rules.some((r) => fired.has(r)));
  if (s.lost_total && s.lost_blank / s.lost_total > 0.3) out.push(/** @type {any} */ (CAUSES.find((c) => c.id === 'blank_reasons')));
  return out.slice(0, 3).map(({ id, cause, fix }) => ({ id, cause, fix }));
}

/**
 * The reveal screen, every word built here.
 * @param {Db} db @param {number} scanId
 */
export function revealModel(db, scanId) {
  const s = scanSummary(db, scanId);
  if (!s) return null;
  const h = s.headline;
  const partial = s.sellers?.partial ? ` (${s.sellers.sellers_seen} of ${s.sellers.sellers_total} sellers)` : '';
  const leaks = h.counted_findings;
  /** @type {'full' | 'small' | 'zero'} */
  const kind = leaks === 0 ? 'zero' : h.total_pence < 1_000_000 || leaks < 5 ? 'small' : 'full';
  const headline = kind === 'zero'
    ? 'No leaks found in what we can see.'
    : kind === 'small'
      ? `${money(h.total_pence, s.currency)} stalled or leaking. Your CRM is in decent shape.`
      : `${money(h.total_pence, s.currency)} is stalled or leaking in your CRM.`;
  const fallback = Boolean(s.email_coverage && s.email_coverage.open && s.email_coverage.share < s.email_min && s.per_rule.some((r) => r.rule_id === 'Q1'));
  return {
    scan_id: scanId,
    demo: s.demo,
    currency: s.currency,
    kind,
    label: `${Number(db.all('SELECT min(id) AS id FROM scans')[0].id) === scanId ? 'First scan' : 'Scan'} · ${shortDate(s.as_of)}`.toUpperCase(),
    headline_pence: h.total_pence,
    headline: headline + partial,
    big: kind === 'zero' ? '' : money(h.total_pence, s.currency),
    rest: (kind === 'zero' ? headline : kind === 'small' ? 'stalled or leaking. Your CRM is in decent shape.' : 'is stalled or leaking in your CRM.') + partial,
    under: kind === 'zero' ? '' : `${money(h.leaking_pence, s.currency)} leaking now · ${money(h.idle_pence, s.currency)} stalled · from ${leaks} ${leaks === 1 ? 'leak' : 'leaks'}`,
    split: { leaking_pence: h.leaking_pence, idle_pence: h.idle_pence },
    realistic: kind === 'zero' ? '' : (({ label, text, amount, raw_total }) => `${label}: ${text} That is ${amount} of the ${raw_total} total.`)(assumption(s)),
    assumption: kind === 'zero' ? null : assumption(s),
    untracked: h.untracked_pence ? `Plus ${money(h.untracked_pence, s.currency)} paying but not in ${s.crm}` : '',
    flagged: h.flagged_count ? `${h.flagged_count} flagged, not counted yet` : '',
    fallback_notice: fallback ? 'Stalled proposals are based on logged activity only.' : '',
    fallback_why: s.crm === 'Pipedrive' ? "Pipedrive keeps each rep's email private unless they share it, so this app can't see replies." : `Salvage can't see email replies in ${s.crm} for these deals, so it counts calls, notes and tasks only.`,
    small_lead: kind === 'small' ? "Small numbers can be noise. Here's what we couldn't check yet:" : kind === 'zero' ? whatWeSaw(db, s) : '',
    lines: kind === 'zero' ? [] : revealLines(db, scanId, s).map((l) => ({ ...l, money: money(l.pence, s.currency) })),
    button: 'See the 10 to reopen this week',
    coverage: coveragePrompts(s),
    could_not_check: couldNotCheck(s),
    since_last: sinceLastLine(s),
    causes: causes(s),
    close: CLOSE_COPY,
    close_small: 'Or I can build them with you in two weeks. Michael, heyife.',
    footer: `Counted by code from your ${s.sources.includes('stripe') ? `${s.crm} and Stripe` : s.crm}. Every number opens to the deals behind it. Nothing was sent to heyife.`,
    crm: s.crm,
    sift_passed: s.sift_passed,
    tie_out_passed: s.tie_out_passed,
    tie_out: tieOut(s),
    disclaimer: disclaimerFor(s.crm, s.sources.includes('stripe')),
  };
}

/** The report's last words before Get help. Only what a second scan can count. */
export const CLOSE_COPY = 'You can fix these yourself. Run the scan again next week: it will count how many of these deals are still on the list.';

/** @param {Db} db @param {Summary} s */
function whatWeSaw(db, s) {
  const deals = Number(db.all('SELECT count(*) AS n FROM deals WHERE is_deleted = 0')[0].n);
  const reps = s.sellers ? `${s.sellers.sellers_seen} of ${s.sellers.sellers_total} reps` : 'every rep';
  return `What we could see: ${deals} ${deals === 1 ? 'deal' : 'deals'}, ${reps}, ${s.sources.includes('stripe') ? 'billing from Stripe' : 'no billing'}.`;
}

/**
 * Leak list rows. Filters: rule_id, bucket, owner_id, min_value (pence). At most `limit` rows (cap 50 for tools).
 * @param {Db} db @param {number} scanId
 * @param {{ rule_id?: string, bucket?: string, owner_id?: number, min_value_pence?: number, limit?: number }} [q]
 */
export function leakRows(db, scanId, q = {}) {
  const scan = db.all('SELECT as_of FROM scans WHERE id = ?', [scanId])[0];
  if (!scan) return { rows: [], total: 0 };
  const asOf = String(scan.as_of);
  const names = userNames(db);
  const company = pipedriveCompany(db);
  const kind = crmKind(db);
  const live = findingsOf(db, scanId).filter((f) => !f.dismissed_reason)
    .filter((f) => !q.rule_id || f.rule_id === q.rule_id)
    .filter((f) => !q.bucket || f.bucket === q.bucket)
    .filter((f) => q.owner_id == null || f.owner_id === q.owner_id)
    .filter((f) => !q.min_value_pence || f.value_pence >= q.min_value_pence);
  const rows = live.slice(0, q.limit ?? 500).map((f) => {
    const deal = f.deal_id == null ? null : db.all('SELECT id, title, org_id, value, currency, status, lost_time, stage_change_time, add_time, url FROM deals WHERE id = ?', [f.deal_id])[0];
    const org = deal?.org_id == null ? null : db.all('SELECT name FROM orgs WHERE id = ?', [deal.org_id])[0];
    const since = deal ? String(deal.lost_time ?? deal.stage_change_time ?? deal.add_time ?? '').slice(0, 10) : '';
    return {
      finding_id: f.id,
      rule_id: f.rule_id,
      rule_name: RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (f.rule_id)] ?? f.rule_id,
      bucket: f.bucket,
      deal_id: f.deal_id,
      pipedrive_url: kind === 'pipedrive' && company && f.deal_id != null ? `https://${company}.pipedrive.com/deal/${f.deal_id}` : null,
      crm_url: dealUrl(kind, company, f.deal_id, deal?.url),
      deal: { untrusted_text: String(deal?.title ?? `Deal ${f.deal_id}`), source: { type: 'deal', id: f.deal_id } },
      org: org?.name == null ? null : { untrusted_text: String(org.name), source: { type: 'org', id: Number(deal?.org_id) } },
      rep: f.owner_id == null ? null : { untrusted_text: names.get(f.owner_id) ?? `User ${f.owner_id}`, source: { type: 'user', id: f.owner_id } },
      owner_id: f.owner_id,
      value_pence: f.value_pence,
      money: money(f.value_pence, f.currency),
      listed: f.listed_reason === 'smaller_deal_on_org' ? 'Same company as another deal: not counted twice' : f.listed_reason === 'no_value' ? 'No value on the deal' : f.listed_reason === 'no_fx_rate' ? 'Add a rate to count this' : f.listed_reason === 'needs_approval' ? 'Flagged: not counted until you approve' : null,
      confidence: f.confidence,
      label: f.label,
      age: since ? ageWords(since, asOf) : '',
      reason: reasonWords(f),
    };
  });
  return { rows, total: live.length };
}

/**
 * The deal's page in the CRM: Pipedrive's is built from the company domain; HubSpot, Attio and
 * Close keep the link their API gave (https only).
 * @param {string} kind @param {string | null} company @param {number | null} dealId @param {unknown} stored
 * @returns {string | null}
 */
export function dealUrl(kind, company, dealId, stored) {
  if (dealId == null) return null;
  if (kind === 'pipedrive') return company ? `https://${company}.pipedrive.com/deal/${dealId}` : null;
  return typeof stored === 'string' && /^https:\/\/[^/\s]+\//.test(stored) ? stored : null;
}

/**
 * Totals per rep over the findings that match the filters (before the owner filter and the row
 * limit), biggest first. Counted findings only add to value_pence; every finding adds to count.
 * @param {Db} db @param {number} scanId
 * @param {{ rule_id?: string, bucket?: string, min_value_pence?: number }} [q]
 */
export function repTotals(db, scanId, q = {}) {
  const names = userNames(db);
  const currency = scanCurrency(db, scanId);
  /** @type {Map<number | null, { owner_id: number | null, count: number, counted: number, value_pence: number }>} */
  const by = new Map();
  for (const f of findingsOf(db, scanId)) {
    if (f.dismissed_reason) continue;
    if (q.rule_id && f.rule_id !== q.rule_id) continue;
    if (q.bucket && f.bucket !== q.bucket) continue;
    if (q.min_value_pence && f.value_pence < q.min_value_pence) continue;
    const key = f.owner_id == null ? null : Number(f.owner_id);
    const t = by.get(key) ?? { owner_id: key, count: 0, counted: 0, value_pence: 0 };
    t.count += 1;
    if (f.value_pence > 0) t.counted += 1;
    t.value_pence += f.value_pence;
    by.set(key, t);
  }
  return [...by.values()]
    .sort((a, b) => b.value_pence - a.value_pence || b.count - a.count || Number(a.owner_id) - Number(b.owner_id))
    .map((t) => ({
      ...t,
      rep: t.owner_id == null ? null : { untrusted_text: names.get(t.owner_id) ?? `User ${t.owner_id}`, source: { type: 'user', id: t.owner_id } },
      money: money(t.value_pence, currency),
    }));
}

/** @param {Row} f */
function reasonWords(f) {
  const n = f.numbers;
  if (f.rule_id === 'Q1') return `No reply for ${n.days_quiet} days${f.label ? `, ${f.label}` : ''}`;
  if (f.rule_id === 'L1') return `Lost to ${n.reason_group} on ${shortDate(String(n.lost_on))}`;
  if (f.rule_id === 'L2') return `Lost for a feature you shipped on ${shortDate(String(n.shipped_on))}`;
  if (f.rule_id === 'L3') return `Said come back ${shortDate(String(n.revisit_on))}`;
  return RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (f.rule_id)] ?? f.rule_id;
}

/** "16 d", "7 mo" @param {string} from @param {string} to */
function ageWords(from, to) {
  const d = daysBetween(from, to);
  return d < 60 ? `${d} d` : `${Math.floor(d / 30.44)} mo`;
}

/** The founder's Pipedrive company domain, checked to be a plain host label. @param {Db} db */
export function pipedriveCompany(db) {
  const v = db.all("SELECT value FROM meta WHERE key = 'pipedrive_company'")[0]?.value;
  return v != null && /^[a-z0-9-]{1,63}$/i.test(String(v)) ? String(v) : null;
}

/** @param {Db} db */
function userNames(db) {
  return new Map(db.all('SELECT id, name FROM users').map((u) => [Number(u.id), u.name == null ? `User ${u.id}` : String(u.name)]));
}

/**
 * Everything about one deal: the records behind its finding. CRM text as untrusted_text.
 * @param {Db} db @param {number} dealId @param {number | null} scanId
 */
export function dealContext(db, dealId, scanId) {
  const d = db.all('SELECT * FROM deals WHERE id = ?', [dealId])[0];
  if (!d) return null;
  const t = (/** @type {unknown} */ v, /** @type {string} */ type, /** @type {number} */ id) => (v == null ? null : { untrusted_text: String(v), source: { type, id } });
  const person = d.person_id == null ? null : db.all('SELECT id, name, emails FROM people WHERE id = ?', [d.person_id])[0];
  const org = d.org_id == null ? null : db.all('SELECT id, name FROM orgs WHERE id = ?', [d.org_id])[0];
  const stage = d.stage_id == null ? null : db.all('SELECT name FROM stages WHERE id = ?', [d.stage_id])[0];
  const names = userNames(db);
  const activities = db.all('SELECT id, subject, done, add_time, marked_as_done_time, due_date FROM activities WHERE deal_id = ? OR (person_id = ? AND person_id IS NOT NULL) ORDER BY add_time DESC LIMIT 20', [dealId, d.person_id]);
  const notes = db.all('SELECT id, content, add_time FROM notes WHERE deal_id = ? ORDER BY add_time DESC LIMIT 20', [dealId]);
  const findings = scanId == null ? [] : findingsOf(db, scanId).filter((f) => f.deal_id === dealId);
  /** @type {{ on: string, kind: string, text: { untrusted_text: string, source: { type: string, id: number } } | string }[]} */
  const timeline = [
    { on: String(d.add_time), kind: 'Added', text: 'Deal added' },
    ...(d.stage_change_time ? [{ on: String(d.stage_change_time), kind: 'Moved to stage', text: stage?.name == null ? 'a stage' : /** @type {any} */ (t(stage.name, 'stage', Number(d.stage_id))) }] : []),
    ...(d.won_time ? [{ on: String(d.won_time), kind: 'Won', text: 'Won' }] : []),
    ...(d.lost_time ? [{ on: String(d.lost_time), kind: 'Lost', text: d.lost_reason == null ? 'Lost, no reason given' : /** @type {any} */ (t(d.lost_reason, 'deal', dealId)) }] : []),
    ...(d.last_outgoing_mail_time ? [{ on: String(d.last_outgoing_mail_time), kind: 'Email', text: 'Email sent' }] : []),
    ...(d.last_incoming_mail_time ? [{ on: String(d.last_incoming_mail_time), kind: 'Email', text: 'Email received' }] : []),
    ...activities.map((a) => ({ on: String(a.marked_as_done_time ?? a.add_time), kind: a.done ? 'Done' : 'Task', text: /** @type {any} */ (t(a.subject ?? '(no subject)', 'activity', Number(a.id))) })),
    ...notes.map((n) => ({ on: String(n.add_time), kind: 'Note', text: /** @type {any} */ (t(stripTags(String(n.content ?? '')), 'note', Number(n.id))) })),
  ].sort((a, b) => (a.on < b.on ? 1 : -1));
  const company = pipedriveCompany(db);
  const kind = crmKind(db);
  return {
    pipedrive_url: kind === 'pipedrive' && company ? `https://${company}.pipedrive.com/deal/${dealId}` : null,
    crm_url: dealUrl(kind, company, dealId, d.url),
    crm: crmName(kind),
    deal: {
      id: dealId,
      title: t(d.title ?? `Deal ${dealId}`, 'deal', dealId),
      status: String(d.status),
      stage: t(stage?.name, 'stage', Number(d.stage_id)),
      value: d.value == null ? null : Number(d.value),
      currency: d.currency == null ? null : String(d.currency),
      owner: d.owner_id == null ? null : t(names.get(Number(d.owner_id)) ?? `User ${d.owner_id}`, 'user', Number(d.owner_id)),
      lost_reason: t(d.lost_reason, 'deal', dealId),
    },
    person: person ? { id: Number(person.id), name: t(person.name, 'person', Number(person.id)) } : null,
    org: org ? { id: Number(org.id), name: t(org.name, 'org', Number(org.id)) } : null,
    findings: findings.map((f) => ({
      finding_id: f.id, rule_id: f.rule_id, rule_name: RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (f.rule_id)] ?? f.rule_id,
      bucket: f.bucket, money: money(f.value_pence, f.currency), value_pence: f.value_pence, confidence: f.confidence, label: f.label,
      dismissed_reason: f.dismissed_reason, why: reasonWords(f), quote: f.quote, records: f.records,
      feature: f.rule_id === 'L2' ? { name: t(f.numbers.feature, 'feature', 0), shipped_on: f.numbers.shipped_on } : null,
    })),
    timeline: timeline.slice(0, 30),
  };
}

/** Notes can arrive as HTML (Pipedrive): show their words only. @param {string} html */
function stripTags(html) {
  return stripHtml(html).replace(/\s+/g, ' ').trim();
}

/**
 * The rule a dismissal is kept under: '*' (any rule) for reasons about the record itself.
 * @param {string} reason @param {string} rule
 */
export const dismissalRule = (reason, rule) => (reason === 'bad_data' || reason === 'not_real' ? '*' : rule);

/**
 * "Not right?": drops the finding from every number at once and keeps why.
 * @param {Db} db @param {number} findingId @param {keyof typeof DISMISS_REASONS} reason @param {string} [now] ISO
 */
export function dismissFinding(db, findingId, reason, now = new Date().toISOString()) {
  if (!Object.hasOwn(DISMISS_REASONS, reason)) throw Object.assign(new Error('Unknown reason'), { code: 'bad_reason', status: 400 });
  const row = db.all('SELECT id, scan_id, entity_key, rule_id FROM findings WHERE id = ?', [findingId])[0];
  if (!row) throw Object.assign(new Error('No such finding'), { code: 'not_found', status: 404 });
  // "Bad data" and "Not a real deal" are about the record, whichever rule lists it next time;
  // "Handled outside the CRM" is about this reason to follow up, so it stays with the rule.
  const key = dismissalRule(reason, String(row.rule_id));
  db.tx(() => {
    db.run('UPDATE findings SET dismissed_reason = ? WHERE id = ?', [reason, findingId]);
    db.run('INSERT OR REPLACE INTO dismissals (entity_key, rule_id, reason, finding_id, scan_id, at) VALUES (?,?,?,?,?,?)', [
      String(row.entity_key), key, reason, findingId, Number(row.scan_id), now,
    ]);
    // Dismissed on an older scan: the latest scan's matching finding goes too.
    db.run(`UPDATE findings SET dismissed_reason = ? WHERE scan_id = (SELECT max(id) FROM scans) AND entity_key = ? AND (? = '*' OR rule_id = ?) AND dismissed_reason IS NULL`, [
      reason, String(row.entity_key), key, key,
    ]);
  });
}
