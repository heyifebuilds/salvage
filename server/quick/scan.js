// Quick mode: scan deals Claude has already read through the CRM's own connector (HubSpot,
// Pipedrive, Attio, Close or any other), with no key and no setup. Claude passes the deals in;
// this code maps them into the neutral model and runs the same rules as full mode. Code does the
// counting, Claude writes the words. Pure: reads nothing, sends nothing, saves nothing.

import { runScan } from '../scan.js';
import { defaultSettings, checkSettings, LOST_GROUPS } from '../settings/schema.js';
import { guessGroup } from '../app/scanner.js';
import { localDate, isValidDate } from '../util/dates.js';
import { money, moneyUnits } from '../money/format.js';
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
const WAITING_STAGE = /(?<![a-z])(proposals?|quot(?:e|es|ed|ations?)|contract(?:s|ing|ed)?|negotiat[a-z]*|pricing|offer(?:s|ed)?|sent)(?![a-z])/i;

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
 * @property {string | null} [close_date] YYYY-MM-DD, the close date set on an open deal
 * @property {string | null} [next_step_at] YYYY-MM-DD, the due date of the next open task, call or meeting; null when none is booked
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

/** Milliseconds a time zone is ahead of UTC at an instant. @param {number} ms @param {string} tz */
function zoneOffset(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * A CRM time as a UTC ISO string, or null. A time with Z or an offset is taken as given. A time
 * with no offset is read in the team's time zone, never the computer's. A bare date is that local
 * day (at noon, clear of daylight-saving changes).
 * @param {unknown} v @param {string} tz @returns {string | null}
 */
export function quickTime(v, tz) {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(t);
  if (!m || !isValidDate(m[1])) return null;
  if (m[3]) {
    const ms = Date.parse(t.replace(' ', 'T'));
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  const wall = Date.parse(`${m[1]}T${m[2] ?? '12:00'}Z`);
  if (!Number.isFinite(wall)) return null;
  let ms = wall - zoneOffset(wall, tz);
  ms = wall - zoneOffset(ms, tz);
  return new Date(ms).toISOString();
}

/** 'Jun 2026' from 'YYYY-MM-DD'. @param {unknown} d */
const month = (d) => (typeof d === 'string' && isValidDate(d.slice(0, 10))
  ? new Date(`${d.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })
  : null);

/**
 * Why a deal is on the list, in plain words, built from the finding's numbers. Code writes it,
 * so it says the same thing every time.
 * @param {string} rule @param {Record<string, any>} x
 */
export function whyLine(rule, x) {
  if (rule === 'Q1') return `Proposal stalled, nothing for ${x.days_quiet} days`;
  if (rule === 'L1') return `Lost on ${x.reason_group === 'budget' ? 'budget' : 'timing'}${month(x.lost_on) ? `, ${month(x.lost_on)}` : ''}`;
  if (rule === 'L2') return `Lost for a feature that shipped${month(x.shipped_on) ? ` ${month(x.shipped_on)}` : ''}`;
  if (rule === 'L3') return `Asked to come back${month(x.revisit_on) ? ` ${month(x.revisit_on)}` : ' later'}`;
  return rule;
}

/**
 * A link to the deal, or null: https only, parsed, and with the characters that could end a
 * Markdown link encoded, so CRM text can't add a link or image of its own.
 * @param {unknown} v
 */
function safeUrl(v) {
  if (typeof v !== 'string') return null;
  try {
    const u = new URL(v.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href.replace(/[()<>\s\[\]]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`);
  } catch {
    return null;
  }
}

/** Settings errors, in the names the team used in rules. @param {string} e */
const ruleWords = (e) => e
  .replace(/thresholds\.quiet_days/g, 'stalled_after_days')
  .replace(/(thresholds\.)?lost_min_months/g, 'lost_revisit_from_months')
  .replace(/(thresholds\.)?lost_max_months/g, 'lost_revisit_to_months');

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
  const tz = validZone(input.time_zone) ? /** @type {string} */ (input.time_zone) : 'Europe/London';
  const at = (/** @type {unknown} */ v) => quickTime(v, tz);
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
  const gaps = { no_created: 0, no_stage_time: 0, no_dates: 0, no_currency: 0, no_activity_time: 0, no_value: 0, lost_no_time: 0 };
  /** @type {Set<string>} */
  const repeated = new Set();
  /** Open deals where Claude said whether a next step is booked (a null counts: it says none is). */
  let nextKnown = 0;
  /** The open deals that said whether a next step is booked, and the deals whose created date couldn't be read. */
  /** @type {Set<number>} */
  const nextKnownIds = new Set();
  /** @type {Set<number>} */
  const createdUnknown = new Set();
  /** Owner display names by local id, as the CRM gave them (untrusted text). */
  /** @type {Map<number, string>} */
  const ownerNames = new Map();

  for (const d of deals) {
    const id = /** @type {number} */ (dealIds.get(String(d.id)));
    if (refs.has(id)) { repeated.add(String(d.id)); continue; } // the same deal again: keep the first
    const created = at(d.created_at);
    const status = d.status === 'won' || d.status === 'lost' ? d.status : 'open';
    const stageAt = at(d.stage_entered_at);
    const activityAt = at(d.last_activity_at);
    const lostAt = status === 'lost' ? at(d.lost_at) : null;
    // Neither date: its age can't be known, so it is never stalled. Say so, once.
    if (status === 'open' && !stageAt && !created) gaps.no_dates += 1;
    else {
      if (status === 'open' && !stageAt) gaps.no_stage_time += 1;
      if (!created && !(status === 'open' && !stageAt)) gaps.no_created += 1;
    }
    if (status === 'open' && !activityAt) gaps.no_activity_time += 1;
    if (status === 'lost' && !lostAt) gaps.lost_no_time += 1;
    const value = typeof d.value === 'number' && Number.isFinite(d.value) && d.value > 0 ? d.value : null;
    if (value == null && status !== 'won') gaps.no_value += 1;
    const currencyOk = /^[A-Z]{3}$/.test((d.currency ?? '').toUpperCase());
    if (!currencyOk && value != null) gaps.no_currency += 1;
    const currency = currencyOk ? String(d.currency).toUpperCase() : base;
    const inAt = at(d.last_email_in_at);
    const outAt = at(d.last_email_out_at);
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
      lost_time: lostAt,
      won_time: status === 'won' ? at(d.won_at) : null,
      stage_change_time: stageAt,
      expected_close_date: status === 'open' ? quickDay(d.close_date) : null,
      add_time: created ?? now,
      last_incoming_mail_time: inAt,
      last_outgoing_mail_time: outAt,
      email_messages_count: inAt || outAt ? 1 : 0,
    });
    // The latest activity stands in for the activity list a full read would have.
    if (activityAt) {
      activities.push({ id: activities.length + 1, deal_id: id, person_id: null, org_id: null, subject: null, done: true, add_time: activityAt, marked_as_done_time: activityAt });
    }
    // The next booked step stands in for an open task with a due date.
    const nextDay = quickDay(d.next_step_at);
    if (status === 'open' && nextDay) {
      activities.push({ id: activities.length + 1, deal_id: id, person_id: null, org_id: null, subject: null, done: false, add_time: created ?? now, marked_as_done_time: null, due_date: nextDay });
    }
    if (status === 'open' && 'next_step_at' in d) { nextKnown += 1; nextKnownIds.add(id); }
    if (!created) createdUnknown.add(id);
    for (const n of (d.notes ?? []).slice(0, QUICK_MAX_NOTES)) {
      const noteAt = n ? at(n.at) : null;
      if (!n || !noteAt || typeof n.text !== 'string') continue;
      notes.push({ id: notes.length + 1, deal_id: id, person_id: null, org_id: null, content: cleanUntrusted(n.text, 2000), add_time: noteAt });
    }
    refs.set(id, { url: safeUrl(d.url), crm_id: String(d.id) });
  }

  const orgs = [...orgIds.values()].map((id) => ({ id, label_ids: [] }));
  const reasons = [...new Set(out.map((d) => d.lost_reason).filter((r) => r != null))];
  const settings = {
    ...defaultSettings(),
    time_zone: tz,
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
  const errs = checkSettings(settings).map(ruleWords);
  if (errs.length) throw Object.assign(new Error(errs.join('; ')), { code: 'rules_refused', reasons: errs });
  /** @type {import('../crm/model.js').Crm} */
  const crm = { deals: out, activities, notes, people: [], orgs };
  const waitingNames = stageNames.filter((s) => waiting.includes(key(s)));
  for (const d of deals) {
    const oid = ownerIds.get(key(d.owner));
    if (oid != null && !ownerNames.has(oid) && cleanUntrusted(String(d.owner), 120).trim()) ownerNames.set(oid, cleanUntrusted(String(d.owner), 120).trim());
  }
  /** Stage names by local id (untrusted text), for the review. */
  const stages = stageNames.map((n) => ({ id: /** @type {number} */ (stageIds.get(key(n))), name: cleanUntrusted(n, 120), order_nr: null, pipeline_id: null }))
    .filter((s, i, all) => all.findIndex((x) => x.id === s.id) === i);
  return { crm, settings, refs, gaps, repeated: repeated.size, nextKnown, nextKnownIds, createdUnknown, ownerNames, stages, zoneOk: tz === input.time_zone || input.time_zone == null, waitingNames, truncated: Math.max(0, input.deals.length - QUICK_MAX_DEALS) };
}

/** A plain YYYY-MM-DD date that exists, else null. Times are cut to their date. @param {unknown} v */
export function quickDay(v) {
  if (typeof v !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(v.trim());
  return m && isValidDate(m[1]) ? m[1] : null;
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
  const asOfOk = typeof input.as_of === 'string' && isValidDate(input.as_of);
  const asOf = asOfOk ? /** @type {string} */ (input.as_of) : localDate(now, m.settings.time_zone);
  // A short plain label, not a sentence: it is CRM-side text that ends up in Claude's answer.
  const crmName = cleanUntrusted(input.crm || '', 40).replace(/[^\p{L}\p{N} .&'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 24).trim() || 'your CRM';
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
        crm_id: { untrusted_text: ref?.crm_id ?? String(d.id) },
        deal: { untrusted_text: d.title ?? '' },
        rule_id: it.rule_id,
        rule: RULE_NAMES[/** @type {keyof typeof RULE_NAMES} */ (it.rule_id)] ?? it.rule_id,
        why: whyLine(it.rule_id, it.finding.numbers ?? {}),
        // No exchange rate: show the deal's own amount in its own currency, not 0.
        value: it.listed_reason === 'no_fx_rate' && d.value != null ? moneyUnits(d.value, d.currency ?? undefined) : money(it.full_value_pence, cur),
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
  const was = (/** @type {number} */ k) => (k === 1 ? 'was' : 'were');
  const its = (/** @type {number} */ k) => (k === 1 ? 'its' : 'their');
  const otherCurrency = scan.items.filter((it) => it.listed_reason === 'no_fx_rate').length;
  if (m.truncated) blind.push(`${n(m.truncated, 'deal', 'deals')} over the ${QUICK_MAX_DEALS} limit ${was(m.truncated)} left out.`);
  if (!m.zoneOk) blind.push(`Time zone not recognised, so ${m.settings.time_zone} was used.`);
  if (typeof input.as_of === 'string' && !asOfOk) blind.push(`${cleanUntrusted(input.as_of, 10)} is not a real date, so today (${asOf}) was used.`);
  if (m.repeated) blind.push(`${n(m.repeated, 'deal was', 'deals were')} passed more than once; the extra copies were left out.`);
  if (m.gaps.no_dates) blind.push(`${n(m.gaps.no_dates, 'open deal', 'open deals')} had no created or stage date, so ${m.gaps.no_dates === 1 ? 'it was' : 'they were'} not checked.`);
  if (!m.waitingNames.length) blind.push('No stage looked like "waiting on the buyer" (proposal, quote, contract), so stalled proposals were not checked. Name the stages to check them.');
  if (m.gaps.no_stage_time) blind.push(`${n(m.gaps.no_stage_time, 'open deal', 'open deals')} had no stage date, so ${its(m.gaps.no_stage_time)} age was counted from when ${m.gaps.no_stage_time === 1 ? 'it was' : 'they were'} created.`);
  if (m.gaps.no_activity_time) blind.push(`${n(m.gaps.no_activity_time, 'open deal', 'open deals')} had no last activity date, so a recent call or email may have been missed.`);
  if (m.gaps.lost_no_time) blind.push(`${n(m.gaps.lost_no_time, 'lost deal', 'lost deals')} had no lost date and ${m.gaps.lost_no_time === 1 ? 'was' : 'were'} not checked.`);
  if (m.gaps.no_created) blind.push(`${n(m.gaps.no_created, 'deal', 'deals')} had no created date.`);
  if (m.gaps.no_currency) blind.push(`${n(m.gaps.no_currency, 'deal', 'deals')} had no currency, so ${cur} was assumed.`);
  if (m.gaps.no_value) blind.push(`${n(m.gaps.no_value, 'deal', 'deals')} had no value, so ${m.gaps.no_value === 1 ? 'it is' : 'they are'} listed at 0 if found.`);
  if (otherCurrency) blind.push(`${n(otherCurrency, 'deal', 'deals')} in another currency ${otherCurrency === 1 ? 'is' : 'are'} listed in ${otherCurrency === 1 ? 'its' : 'their'} own currency but not counted.`);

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
      own: Boolean(input.rules && (input.rules.stalled_after_days != null || input.rules.lost_revisit_from_months != null || input.rules.lost_revisit_to_months != null || Object.keys(input.rules.lost_reason_groups ?? {}).length)),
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
    full_mode: `Quick mode read ${n(m.crm.deals.length, 'deal', 'deals')} through ${crmName}'s own connection, and saw only the latest activity on each. Full mode reads every deal's whole history with a key of your own, so the numbers are exact. Salvage only reads, in both modes.`,
  };
}
