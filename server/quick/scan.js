// Quick mode: scan deals Claude has already read through the CRM's own connector (HubSpot,
// Pipedrive, Attio, Close or any other), with no key and no setup. Claude passes the deals in;
// this code maps them into the neutral model and runs the same rules as full mode. Code does the
// counting, Claude writes the words. Pure: reads nothing, sends nothing, saves nothing.

import { runScan } from '../scan.js';
import { defaultSettings, checkSettings, LOST_GROUPS } from '../settings/schema.js';
import { guessGroup } from '../app/scanner.js';
import { localDate } from '../util/dates.js';
import { money } from '../money/format.js';
import { RULE_NAMES } from '../view/report.js';
import { cleanUntrusted } from '../util/untrusted.js';

/** At most this many deals in one quick scan. Bigger pipelines belong in full mode. */
export const QUICK_MAX_DEALS = 2000;
/** At most this many notes per deal (they are only read for "come back in March" dates). */
export const QUICK_MAX_NOTES = 5;
/** Findings returned to Claude, biggest first. */
export const QUICK_MAX_ROWS = 25;

export { LOST_GROUPS };

/** Stage names that usually mean "waiting on the buyer". The founder can name their own. */
const WAITING_STAGE = /proposal|quote|contract|negotiat|pricing|offer|sent/i;

/**
 * A deal as Claude passes it in, read from any CRM. Ids are the CRM's own, kept as text.
 * @typedef {object} QuickDeal
 * @property {string} id
 * @property {string} [title]
 * @property {'open' | 'won' | 'lost'} status
 * @property {number | null} [value]
 * @property {string | null} [currency] ISO 4217
 * @property {string | null} [stage] stage name
 * @property {string | null} [stage_entered_at] ISO, when it entered its current stage
 * @property {string} created_at ISO
 * @property {string | null} [last_activity_at] ISO, latest done activity, call, meeting or note
 * @property {string | null} [last_email_in_at] ISO, latest email from the buyer
 * @property {string | null} [last_email_out_at] ISO, latest email from the rep
 * @property {string | null} [company]
 * @property {string | null} [owner]
 * @property {string | null} [lost_reason]
 * @property {string | null} [lost_at] ISO
 * @property {string | null} [won_at] ISO
 * @property {{ text: string, at: string }[]} [notes]
 * @property {string | null} [url] link to the deal in the CRM
 *
 * @typedef {object} QuickInput
 * @property {string} crm the CRM's name, for labels: "HubSpot"
 * @property {QuickDeal[]} deals
 * @property {string} [currency] base currency; default: the one most deals use
 * @property {string} [time_zone] IANA; default Europe/London
 * @property {string} [as_of] YYYY-MM-DD; default today in the time zone
 * @property {string[]} [waiting_stages] stage names that mean "waiting on the buyer"
 * @property {QuickRules} [rules] the team's own dials, checked against the same limits as full mode
 *
 * @typedef {object} QuickRules
 * @property {number} [stalled_after_days] days in a waiting stage with nothing since (default 14, 3 to 90)
 * @property {number} [lost_revisit_from_months] a lost deal is worth a look from this many months (default 3)
 * @property {number} [lost_revisit_to_months] ...until this many months (default 12)
 * @property {Record<string, string>} [lost_reason_groups] lost reason text to group (timing, budget, feature, competitor, no_decision, do_not_contact, other)
 */

/** @param {unknown} iso */
const okTime = (iso) => typeof iso === 'string' && Number.isFinite(Date.parse(iso));

/**
 * Number the CRM's own ids (text) 1, 2, 3... in a stable order, so the same deals give the same ids.
 * @template T @param {T[]} values @returns {Map<T, number>}
 */
function numberer(values) {
  /** @type {Map<T, number>} */
  const m = new Map();
  for (const v of values) if (!m.has(v)) m.set(v, m.size + 1);
  return m;
}

/**
 * Map Claude's deals into the neutral model and the settings quick mode uses.
 * @param {QuickInput} input
 * @param {{ now?: string }} [o]
 */
export function quickCrm(input, o = {}) {
  const now = o.now ?? new Date().toISOString();
  const deals = input.deals.slice(0, QUICK_MAX_DEALS);
  const key = (/** @type {string | null | undefined} */ s) => (s ?? '').trim().toLowerCase();

  const dealIds = numberer(deals.map((d) => String(d.id)));
  const orgIds = numberer(deals.map((d) => key(d.company)).filter(Boolean));
  const ownerIds = numberer(deals.map((d) => key(d.owner)).filter(Boolean));
  const stageNames = [...new Set(deals.map((d) => (d.stage ?? '').trim()).filter(Boolean))];
  const stageIds = numberer(stageNames.map(key));

  const named = (input.waiting_stages ?? []).map(key).filter((s) => stageIds.has(s));
  const waiting = named.length ? named : stageNames.map(key).filter((s) => WAITING_STAGE.test(s));

  // Base currency: given, else the one most deals use, else GBP.
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const d of deals) {
    const c = (d.currency ?? '').toUpperCase();
    if (/^[A-Z]{3}$/.test(c)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  const top = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const given = (input.currency ?? '').toUpperCase();
  const base = /^[A-Z]{3}$/.test(given) ? given : top ?? 'GBP';

  /** @type {import('../crm/model.js').Activity[]} */
  const activities = [];
  /** @type {import('../crm/model.js').Note[]} */
  const notes = [];
  /** @type {import('../crm/model.js').Deal[]} */
  const out = [];
  /** @type {Map<number, { url: string | null, crm_id: string }>} */
  const refs = new Map();
  const gaps = { no_created: 0, no_stage_time: 0, no_activity_time: 0, no_value: 0, other_currency: 0, lost_no_time: 0 };

  for (const d of deals) {
    const id = /** @type {number} */ (dealIds.get(String(d.id)));
    if (out.some((x) => x.id === id)) continue; // the same deal twice: keep the first
    const created = okTime(d.created_at) ? String(d.created_at) : null;
    if (!created) gaps.no_created += 1;
    const status = d.status === 'won' || d.status === 'lost' ? d.status : 'open';
    if (status === 'open' && !okTime(d.stage_entered_at)) gaps.no_stage_time += 1;
    if (status === 'open' && !okTime(d.last_activity_at)) gaps.no_activity_time += 1;
    if (status === 'lost' && !okTime(d.lost_at)) gaps.lost_no_time += 1;
    const value = typeof d.value === 'number' && Number.isFinite(d.value) && d.value > 0 ? d.value : null;
    if (value == null) gaps.no_value += 1;
    const currency = /^[A-Z]{3}$/.test((d.currency ?? '').toUpperCase()) ? String(d.currency).toUpperCase() : base;
    if (currency !== base) gaps.other_currency += 1;
    const stageKey = key(d.stage);
    out.push({
      id,
      title: d.title == null ? null : cleanUntrusted(d.title),
      org_id: orgIds.get(key(d.company)) ?? null,
      person_id: null,
      owner_id: ownerIds.get(key(d.owner)) ?? null,
      stage_id: stageKey ? stageIds.get(stageKey) ?? null : null,
      status,
      value,
      currency,
      lost_reason: d.lost_reason == null || !String(d.lost_reason).trim() ? null : cleanUntrusted(d.lost_reason),
      lost_time: status === 'lost' && okTime(d.lost_at) ? String(d.lost_at) : null,
      won_time: status === 'won' && okTime(d.won_at) ? String(d.won_at) : null,
      stage_change_time: okTime(d.stage_entered_at) ? String(d.stage_entered_at) : null,
      add_time: created ?? now,
      last_incoming_mail_time: okTime(d.last_email_in_at) ? String(d.last_email_in_at) : null,
      last_outgoing_mail_time: okTime(d.last_email_out_at) ? String(d.last_email_out_at) : null,
      email_messages_count: okTime(d.last_email_in_at) || okTime(d.last_email_out_at) ? 1 : 0,
    });
    // The latest activity stands in for the activity list a full read would have.
    if (okTime(d.last_activity_at)) {
      const at = String(d.last_activity_at);
      activities.push({ id: activities.length + 1, deal_id: id, person_id: null, org_id: null, subject: null, done: true, add_time: at, marked_as_done_time: at });
    }
    for (const n of (d.notes ?? []).slice(0, QUICK_MAX_NOTES)) {
      if (!n || !okTime(n.at) || typeof n.text !== 'string') continue;
      notes.push({ id: notes.length + 1, deal_id: id, person_id: null, org_id: null, content: cleanUntrusted(n.text, 2000), add_time: n.at });
    }
    refs.set(id, { url: typeof d.url === 'string' && /^https:\/\//.test(d.url) ? d.url : null, crm_id: String(d.id) });
  }

  const orgs = [...orgIds.values()].map((id) => ({ id, label_ids: [] }));
  const reasons = [...new Set(out.map((d) => d.lost_reason).filter((r) => r != null))];
  const settings = {
    ...defaultSettings(),
    time_zone: validZone(input.time_zone) ? /** @type {string} */ (input.time_zone) : 'Europe/London',
    base_currency: base,
    stages: { proposal: waiting.map((s) => /** @type {number} */ (stageIds.get(s))) },
    lost_reasons: { map: Object.fromEntries(reasons.map((r) => [r, guessGroup(/** @type {string} */ (r))])) },
  };
  // The team's own dials. Same limits as full mode's Quick setup: a bad value is refused, not bent.
  const r = input.rules ?? {};
  const t = settings.thresholds;
  if (r.stalled_after_days != null) t.quiet_days = r.stalled_after_days;
  if (r.lost_revisit_from_months != null) t.lost_min_months = r.lost_revisit_from_months;
  if (r.lost_revisit_to_months != null) t.lost_max_months = r.lost_revisit_to_months;
  const ownGroups = Object.entries(r.lost_reason_groups ?? {});
  for (const [text, group] of ownGroups) {
    // Match the CRM's reason text the way the rules do: trimmed, any case.
    const hit = reasons.find((x) => String(x).trim().toLowerCase() === text.trim().toLowerCase());
    settings.lost_reasons.map[hit ?? text] = group;
  }
  const errs = checkSettings(settings);
  if (errs.length) throw Object.assign(new Error(errs.join('; ')), { code: 'rules_refused', reasons: errs });
  /** @type {import('../crm/model.js').Crm} */
  const crm = { deals: out, activities, notes, people: [], orgs };
  const waitingNames = stageNames.filter((s) => waiting.includes(key(s)));
  return { crm, settings, refs, gaps, waitingNames, truncated: Math.max(0, input.deals.length - QUICK_MAX_DEALS) };
}

/** @param {unknown} tz */
function validZone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * Run a quick scan. Returns the headline, the findings (biggest first) and what quick mode
 * couldn't see, so Claude can say so plainly and point to full mode.
 * @param {QuickInput} input
 * @param {{ now?: string }} [o]
 */
export function quickScan(input, o = {}) {
  const now = o.now ?? new Date().toISOString();
  const m = quickCrm(input, { now });
  const asOf = typeof input.as_of === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.as_of) ? input.as_of : localDate(now, m.settings.time_zone);
  const crmName = cleanUntrusted(input.crm || 'your CRM', 40);
  const scan = runScan(m.crm, m.settings, asOf, { crmName, v2: false });
  const cur = m.settings.base_currency;
  const byId = new Map(m.crm.deals.map((d) => [d.id, d]));

  const rows = scan.items
    .filter((it) => it.finding.deal_id != null)
    .slice(0, QUICK_MAX_ROWS)
    .map((it) => {
      const d = /** @type {import('../crm/model.js').Deal} */ (byId.get(/** @type {number} */ (it.finding.deal_id)));
      const ref = m.refs.get(d.id);
      return {
        crm_id: ref?.crm_id ?? String(d.id),
        deal: { untrusted_text: d.title ?? '' },
        rule_id: it.rule_id,
        rule: RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (it.rule_id)] ?? it.rule_id,
        value: money(it.full_value_pence, cur),
        counted: it.value_pence > 0,
        listed: it.listed_reason,
        confidence: it.finding.confidence,
        numbers: it.finding.numbers,
        quote: it.finding.quote ? { untrusted_text: it.finding.quote.untrusted_text } : null,
        crm_url: ref?.url ?? null,
      };
    });

  /** @type {Map<string, { count: number, pence: number }>} */
  const tally = new Map();
  for (const it of scan.items) {
    const name = RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (it.rule_id)] ?? it.rule_id;
    const t = tally.get(name) ?? { count: 0, pence: 0 };
    t.count += 1;
    t.pence += it.value_pence;
    tally.set(name, t);
  }
  /** @type {Record<string, { count: number, value: string }>} */
  const perRule = Object.fromEntries([...tally].map(([name, t]) => [name, { count: t.count, value: money(t.pence, cur) }]));

  const open = m.crm.deals.filter((d) => d.status === 'open').length;
  const lost = m.crm.deals.filter((d) => d.status === 'lost').length;
  /** What quick mode couldn't see. Each line is plain and short, for Claude to pass on. */
  const blind = [];
  const n = (/** @type {number} */ k, /** @type {string} */ one, /** @type {string} */ many) => `${k} ${k === 1 ? one : many}`;
  if (m.truncated) blind.push(`${m.truncated} deals over the ${QUICK_MAX_DEALS} limit were left out.`);
  if (!m.waitingNames.length) blind.push('No stage looked like "waiting on the buyer" (proposal, quote, contract), so stalled proposals were not checked. Name the stages to check them.');
  if (m.gaps.no_stage_time) blind.push(`${n(m.gaps.no_stage_time, 'open deal', 'open deals')} had no stage date, so their age was counted from when they were created.`);
  if (m.gaps.no_activity_time) blind.push(`${n(m.gaps.no_activity_time, 'open deal', 'open deals')} had no last activity date, so a recent call or email may have been missed.`);
  if (m.gaps.lost_no_time) blind.push(`${n(m.gaps.lost_no_time, 'lost deal', 'lost deals')} had no lost date and ${m.gaps.lost_no_time === 1 ? 'was' : 'were'} not checked.`);
  if (m.gaps.other_currency) blind.push(`${n(m.gaps.other_currency, 'deal', 'deals')} in another currency ${m.gaps.other_currency === 1 ? 'is' : 'are'} listed but not counted.`);

  return {
    mode: 'quick',
    crm: crmName,
    as_of: asOf,
    currency: cur,
    read: { deals: m.crm.deals.length, open, lost, won: m.crm.deals.length - open - lost },
    waiting_stages: m.waitingNames.map((s) => ({ untrusted_text: s })),
    rules_used: {
      stalled_after_days: m.settings.thresholds.quiet_days,
      lost_revisit_months: [m.settings.thresholds.lost_min_months, m.settings.thresholds.lost_max_months],
      lost_reason_groups: Object.entries(m.settings.lost_reasons.map).map(([reason, group]) => ({ reason: { untrusted_text: reason }, group })),
      own: Boolean(input.rules && Object.keys(input.rules).length),
    },
    headline: {
      stalled_or_lost: money(scan.headline.idle_pence, cur),
      stalled_or_lost_pence: scan.headline.idle_pence,
      counted_findings: scan.headline.counted_findings,
      likely_to_win_back: money(scan.headline.expected_pence, cur),
      win_back_rate: m.settings.win_back_rates.idle,
    },
    per_rule: perRule,
    rows,
    more: Math.max(0, scan.items.length - rows.length),
    quick_mode_could_not_see: blind,
    full_mode: `Quick mode read ${m.crm.deals.length} deals through ${crmName}'s own connection, with only the latest activity on each. Full mode reads every deal and its whole history with a read-only key, so the numbers are exact and Salvage can't change anything in ${crmName}.`,
  };
}
