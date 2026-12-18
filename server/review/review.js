// Pipeline review (0.1.6). Five read-only views a sales leader rebuilds by hand each week:
//   stalled   open deals that look stuck, each with the rule that flagged it, grouped by owner
//   changes   what moved since a date: new, won, lost, stage moves, slipped close dates, value changes
//   check     how much of the CRM can be trusted: blank close dates, no value, no next step, vague lost reasons
//   lost      lost deals grouped by reason, with the age and value behind each reason
//   board     a small set of numbers for a period, each with its definition and the deals behind it
// Pure: the same records, settings and day give the same answer. Code counts; nothing here guesses.
// Money is summed only in the base currency: deals in another currency are listed and counted apart.

import { daysBetween, addDays, addMonths, localDate, isValidDate } from '../util/dates.js';
import { cleanUntrusted } from '../util/untrusted.js';

/** @typedef {import('../crm/model.js').Deal} Deal */
/** @typedef {import('../crm/model.js').Crm} Crm */

const DAY_FMT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "16 Sept 2026" from 2026-09-16, for the definitions people read. @param {string} d */
const nice = (d) => DAY_FMT.format(new Date(`${d}T12:00:00Z`));

/** The review's own dials and their limits. A value outside the limits is refused, not bent. */
export const REVIEW_DEFAULTS = Object.freeze({
  no_activity_days: 21, // nothing logged for this long
  stage_days: 45, // in one stage this long, when the team has too few won deals to learn its own pace
  stage_multiple: 2, // in one stage longer than this many times the usual time to win
  since_days: 7, // "what changed" looks back this far by default
  lost_months: 24, // lost deals this far back
  board_days: 90, // board numbers cover this period by default
});
export const REVIEW_LIMITS = Object.freeze({
  no_activity_days: [3, 365], stage_days: [7, 365], stage_multiple: [1, 10], since_days: [1, 120], lost_months: [1, 60], board_days: [7, 730],
});

/** Lost reasons that say nothing about why. Compared trimmed, any case, without punctuation. */
export const VAGUE_REASONS = Object.freeze([
  'other', 'others', 'misc', 'miscellaneous', 'unknown', 'n a', 'na', 'none', 'no reason', 'not specified', 'tbc', 'tbd',
  'lost', 'closed lost', 'closedlost', 'lost interest', 'no interest', 'not interested', 'no response', 'unresponsive',
  'no reply', 'went dark', 'ghosted', 'went quiet', 'no decision', 'dead', 'stalled', 'cold',
]);

/** @param {string | null | undefined} r */
const reasonKey = (r) => String(r ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** True when a lost reason is blank. @param {string | null | undefined} r */
export const blankReason = (r) => !reasonKey(r);
/** True when a lost reason is one of the catch-alls. @param {string | null | undefined} r */
export const vagueReason = (r) => VAGUE_REASONS.includes(reasonKey(r));

/**
 * Check the review dials against their limits.
 * @param {Partial<Record<keyof typeof REVIEW_DEFAULTS, number>>} [given]
 * @returns {{ dials: typeof REVIEW_DEFAULTS, errors: string[] }}
 */
export function reviewDials(given = {}) {
  /** @type {any} */
  const dials = { ...REVIEW_DEFAULTS };
  const errors = [];
  for (const [k, v] of Object.entries(given ?? {})) {
    if (v == null) continue;
    const lim = /** @type {any} */ (REVIEW_LIMITS)[k];
    if (!lim) { errors.push(`${k} is not a review setting`); continue; }
    if (typeof v !== 'number' || !Number.isFinite(v) || v < lim[0] || v > lim[1]) errors.push(`${k} must be between ${lim[0]} and ${lim[1]}`);
    else dials[k] = k === 'stage_multiple' ? v : Math.round(v);
  }
  return { dials, errors };
}

/**
 * What the review needs beside the records.
 * @typedef {object} ReviewInput
 * @property {Crm} crm
 * @property {string} asOf YYYY-MM-DD
 * @property {string} timeZone IANA
 * @property {string} currency base currency, ISO 4217
 * @property {{ id: number, name: string | null, order_nr?: number | null, pipeline_id?: number | null }[]} [stages]
 * @property {Map<number, string>} [owners] owner id to name (CRM text: untrusted)
 * @property {Snapshot[]} [snapshots] the local daily copies, any order (full mode only)
 * @property {boolean} [nextStepsKnown] false when the CRM gave no open tasks at all, so "no next step" can't be told
 * @property {Set<number>} [nextStepKnownFor] quick mode: only these deals said whether a next step is booked
 * @property {Set<number>} [createdUnknown] quick mode: deals whose created date couldn't be read
 */

/** @typedef {{ snapshot_date: string, deal_id: number, status: string | null, stage_id: number | null, value: number | null, expected_close_date: string | null, owner_id: number | null, lost_reason?: string | null }} Snapshot */

/** A deal reference every list carries, so each number ties to records. */
/** @typedef {{ deal_id: number, title: string | null, owner_id: number | null, stage_id: number | null, value: number | null, currency: string | null, counted: boolean }} DealRef */

/**
 * @param {ReviewInput} inp
 */
function prepare(inp) {
  const tz = inp.timeZone;
  const day = (/** @type {string | null | undefined} */ iso) => (iso && Number.isFinite(Date.parse(iso)) ? localDate(iso, tz) : null);
  /** The day a deal was created, or null when it can't be known. @param {Deal} d */
  const created = (d) => (inp.createdUnknown?.has(d.id) ? null : day(d.add_time));
  const live = inp.crm.deals.filter((d) => !d.is_deleted && !(d.is_archived && d.status === 'open'));
  const open = live.filter((d) => d.status === 'open');
  /** Latest touch on each deal: a done activity, a note, or an email either way. */
  /** @type {Map<number, string>} */
  const lastTouch = new Map();
  const touch = (/** @type {number | null} */ id, /** @type {string | null | undefined} */ iso) => {
    if (id == null || !iso || !Number.isFinite(Date.parse(iso))) return;
    const prev = lastTouch.get(id);
    if (!prev || Date.parse(iso) > Date.parse(prev)) lastTouch.set(id, iso);
  };
  for (const a of inp.crm.activities) if (a.done) touch(a.deal_id, a.marked_as_done_time ?? a.add_time);
  for (const n of inp.crm.notes) touch(n.deal_id, n.add_time);
  for (const d of live) { touch(d.id, d.last_incoming_mail_time); touch(d.id, d.last_outgoing_mail_time); }
  /** Earliest open task due today or later, per deal. */
  /** @type {Map<number, string>} */
  const nextStep = new Map();
  let anyOpenTask = false;
  for (const a of inp.crm.activities) {
    if (a.done || a.deal_id == null) continue;
    const due = typeof a.due_date === 'string' && isValidDate(a.due_date.slice(0, 10)) ? a.due_date.slice(0, 10) : null;
    if (!due) continue;
    anyOpenTask = true;
    if (due < inp.asOf) continue;
    const prev = nextStep.get(a.deal_id);
    if (!prev || due < prev) nextStep.set(a.deal_id, due);
  }
  const nextKnown = inp.nextStepsKnown ?? anyOpenTask;
  /** Whether this deal's next step can be told. @param {number} id */
  const knows = (id) => (inp.nextStepKnownFor ? inp.nextStepKnownFor.has(id) : nextKnown);
  const stageById = new Map((inp.stages ?? []).map((s) => [s.id, s]));
  const counted = (/** @type {Deal} */ d) => (d.currency ?? inp.currency) === inp.currency;
  /** @returns {DealRef} */
  const ref = (/** @type {Deal} */ d) => ({ deal_id: d.id, title: d.title ?? null, owner_id: d.owner_id, stage_id: d.stage_id, value: d.value, currency: d.currency ?? inp.currency, counted: counted(d) });
  return { tz, day, created, live, open, lastTouch, nextStep, nextKnown, knows, stageById, counted, ref };
}

/** Sum of values in the base currency, and how many deals were left out for another currency. @param {Deal[]} ds @param {(d: Deal) => boolean} counted */
function total(ds, counted) {
  let sum = 0;
  let other = 0;
  for (const d of ds) {
    if (!counted(d)) { if (d.value) other += 1; continue; }
    sum += d.value ?? 0;
  }
  return { value: Math.round(sum * 100) / 100, other_currency: other };
}

/** Median of numbers, or null. @param {number[]} xs */
function median(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

/**
 * The team's usual time from created to won, from won deals in the year before the day.
 * Needs at least 5 won deals; else null and the fixed stage_days applies.
 * @param {ReturnType<typeof prepare>} p @param {string} asOf
 */
function usualCycle(p, asOf) {
  const from = addMonths(asOf, -12);
  const days = p.live
    .filter((d) => d.status === 'won' && d.won_time)
    .map((d) => ({ won: p.day(d.won_time), add: p.created(d) }))
    .filter((x) => x.won && x.add && x.won >= from && x.won <= asOf)
    .map((x) => daysBetween(/** @type {string} */ (x.add), /** @type {string} */ (x.won)))
    .filter((n) => n >= 0);
  return days.length >= 5 ? { days: median(days), from: days.length } : null;
}

/**
 * Stalled deals: open deals that look stuck, each with every rule that fired and the numbers behind it.
 * A missing next step alone never lists a deal (it is a weak signal on its own); it is added to a listed deal.
 * @param {ReviewInput} inp @param {typeof REVIEW_DEFAULTS} dials
 */
export function stalledDeals(inp, dials = REVIEW_DEFAULTS) {
  const p = prepare(inp);
  const cycle = usualCycle(p, inp.asOf);
  const stageLimit = cycle?.days ? Math.max(7, Math.round(cycle.days * dials.stage_multiple)) : dials.stage_days;
  const rows = [];
  for (const d of p.open) {
    /** @type {{ rule: string, numbers: Record<string, number | string | null> }[]} */
    const reasons = [];
    const close = d.expected_close_date && isValidDate(d.expected_close_date) ? d.expected_close_date : null;
    if (close && close < inp.asOf) reasons.push({ rule: 'close_date_passed', numbers: { close_date: close, days_overdue: daysBetween(close, inp.asOf) } });
    const last = p.lastTouch.get(d.id);
    const lastDay = last ? p.day(last) : null;
    const fromDay = lastDay ?? p.created(d);
    const sinceTouch = fromDay ? daysBetween(fromDay, inp.asOf) : null;
    if (sinceTouch != null && sinceTouch >= dials.no_activity_days) reasons.push({ rule: 'no_activity', numbers: { days: sinceTouch, last_touch: lastDay } });
    // A deal still in its first stage has no stage change: it has been there since it was created.
    const stageDay = p.day(d.stage_change_time) ?? p.created(d);
    if (stageDay) {
      const inStage = daysBetween(stageDay, inp.asOf);
      if (inStage >= stageLimit) reasons.push({ rule: 'long_in_stage', numbers: { days: inStage, limit: stageLimit, usual_cycle_days: cycle?.days ?? null } });
    }
    if (!reasons.length) continue;
    if (p.knows(d.id) && !p.nextStep.has(d.id)) reasons.push({ rule: 'no_next_step', numbers: {} });
    rows.push({ ...p.ref(d), stage: p.stageById.get(/** @type {number} */ (d.stage_id))?.name ?? null, reasons });
  }
  rows.sort((a, b) => (b.counted ? b.value ?? 0 : -1) - (a.counted ? a.value ?? 0 : -1) || a.deal_id - b.deal_id);
  /** @type {Map<number | null, typeof rows>} */
  const byOwner = new Map();
  for (const r of rows) {
    const list = byOwner.get(r.owner_id);
    if (list) list.push(r);
    else byOwner.set(r.owner_id, [r]);
  }
  const dealsById = new Map(p.open.map((d) => [d.id, d]));
  const owners = [...byOwner].map(([owner_id, list]) => {
    const t = total(list.map((r) => /** @type {Deal} */ (dealsById.get(r.deal_id))), p.counted);
    return { owner_id, owner: owner_id != null ? inp.owners?.get(owner_id) || `User ${owner_id}` : null, count: list.length, value: t.value, other_currency: t.other_currency, deal_ids: list.map((r) => r.deal_id) };
  }).sort((a, b) => b.value - a.value || b.count - a.count);
  const all = total(rows.map((r) => /** @type {Deal} */ (dealsById.get(r.deal_id))), p.counted);
  const openTotal = total(p.open, p.counted);
  return {
    rules: { no_activity_days: dials.no_activity_days, stage_limit_days: stageLimit, stage_limit_from: cycle ? `${dials.stage_multiple}x the usual ${cycle.days} days to win, from ${cycle.from} won deals` : `a fixed limit: fewer than 5 deals won in the last year`, next_step_known: p.nextKnown },
    open: { count: p.open.length, value: openTotal.value },
    count: rows.length,
    value: all.value,
    other_currency: all.other_currency,
    share_of_open_value: openTotal.value ? Math.round((all.value / openTotal.value) * 1000) / 1000 : 0,
    owners,
    rows,
  };
}

/**
 * The snapshot to compare with: the latest on or before the day, else none.
 * @param {Snapshot[]} snaps @param {string} day
 */
function baselineAt(snaps, day) {
  const dates = [...new Set(snaps.map((s) => s.snapshot_date))].sort();
  // The last copy before the day: a copy taken on the day itself may already hold that day's changes.
  const on = dates.filter((x) => x < day).pop();
  return on ?? null;
}

/**
 * What changed since a day. From the records alone: new, won, lost, deals that changed stage and close
 * dates that passed. With a local snapshot on or before that day (full mode): close dates that slipped
 * or were pulled in, stage moves forward and back, value changes and owner changes, plus how many times
 * each slipped deal has slipped since Salvage started keeping copies.
 * @param {ReviewInput} inp @param {string} since YYYY-MM-DD
 */
export function changesSince(inp, since) {
  const p = prepare(inp);
  // From the start of the since day, that day included, to the scan day.
  const inRange = (/** @type {string | null} */ day) => Boolean(day && day >= since && day <= inp.asOf);
  const created = p.live.filter((d) => inRange(p.created(d)));
  const createdIds = new Set(created.map((d) => d.id));
  const won = p.live.filter((d) => d.status === 'won' && inRange(p.day(d.won_time)));
  const lost = p.live.filter((d) => d.status === 'lost' && inRange(p.day(d.lost_time)));
  const moved = p.open.filter((d) => !createdIds.has(d.id) && inRange(p.day(d.stage_change_time)));
  const closePassed = p.open.filter((d) => d.expected_close_date && d.expected_close_date >= since && d.expected_close_date < inp.asOf);
  const snaps = inp.snapshots ?? [];
  const base = baselineAt(snaps, since);
  /** @type {any} */
  let fromCopy = null;
  if (base) {
    const before = new Map(snaps.filter((s) => s.snapshot_date === base).map((s) => [s.deal_id, s]));
    // Copies from before Salvage kept close dates and owners hold none: say so, never "nothing changed".
    const baseOpen = [...before.values()].filter((b) => b.status === 'open');
    const hasClose = baseOpen.some((b) => b.expected_close_date);
    const hasOwner = baseOpen.some((b) => b.owner_id != null);
    const order = (/** @type {number | null} */ id) => (id == null ? null : p.stageById.get(id)?.order_nr ?? null);
    const pipe = (/** @type {number | null} */ id) => (id == null ? null : p.stageById.get(id)?.pipeline_id ?? null);
    // Slips per deal across every copy, in date order: each later close date counts once.
    /** @type {Map<number, number>} */
    const slipCount = new Map();
    /** @type {Map<number, Snapshot[]>} */
    const series = new Map();
    for (const s of [...snaps].sort((a, b) => a.snapshot_date.localeCompare(b.snapshot_date))) {
      const l = series.get(s.deal_id);
      if (l) l.push(s); else series.set(s.deal_id, [s]);
    }
    // The deal as it stands now is the last point in its series.
    for (const d of p.open) {
      const l = series.get(d.id);
      if (l) l.push({ snapshot_date: inp.asOf, deal_id: d.id, status: d.status, stage_id: d.stage_id, value: d.value, expected_close_date: d.expected_close_date ?? null, owner_id: d.owner_id });
    }
    for (const [id, l] of series) {
      let n = 0;
      for (let i = 1; i < l.length; i += 1) if (l[i - 1].expected_close_date && l[i].expected_close_date && /** @type {string} */ (l[i].expected_close_date) > /** @type {string} */ (l[i - 1].expected_close_date)) n += 1;
      slipCount.set(id, n);
    }
    /** @type {any[]} */ const slipped = [];
    /** @type {any[]} */ const pulledIn = [];
    /** @type {any[]} */ const forward = [];
    /** @type {any[]} */ const moved = [];
    /** @type {any[]} */ const backward = [];
    /** @type {any[]} */ const valueUp = [];
    /** @type {any[]} */ const valueDown = [];
    /** @type {any[]} */ const ownerChanged = [];
    for (const d of p.live) {
      const b = before.get(d.id);
      if (!b) continue;
      const nowClose = d.status === 'open' ? d.expected_close_date ?? null : null;
      if (b.status === 'open' && d.status === 'open' && b.expected_close_date && nowClose && nowClose !== b.expected_close_date) {
        const item = { ...p.ref(d), from: b.expected_close_date, to: nowClose, days: daysBetween(b.expected_close_date, nowClose), slips: slipCount.get(d.id) ?? 0 };
        if (nowClose > b.expected_close_date) slipped.push(item); else pulledIn.push(item);
      }
      if (b.status === 'open' && d.status === 'open' && b.stage_id != null && d.stage_id != null && b.stage_id !== d.stage_id) {
        const o1 = order(b.stage_id);
        const o2 = order(d.stage_id);
        const item = { ...p.ref(d), from_stage: p.stageById.get(b.stage_id)?.name ?? null, to_stage: p.stageById.get(d.stage_id)?.name ?? null };
        // Only stages in the same pipeline with an order can be called forward or back.
        if (o1 != null && o2 != null && pipe(b.stage_id) === pipe(d.stage_id)) (o2 > o1 ? forward : backward).push(item);
        else moved.push(item);
      }
      if (b.value != null && d.value != null && b.value !== d.value && d.status !== 'lost') {
        const item = { ...p.ref(d), from: b.value, to: d.value };
        (d.value > b.value ? valueUp : valueDown).push(item);
      }
      if (b.owner_id != null && d.owner_id != null && b.owner_id !== d.owner_id) ownerChanged.push({ ...p.ref(d), from_owner: inp.owners?.get(b.owner_id) || `User ${b.owner_id}`, to_owner: inp.owners?.get(d.owner_id) || `User ${d.owner_id}` });
    }
    slipped.sort((a, b) => b.slips - a.slips || (b.value ?? 0) - (a.value ?? 0));
    const sumMove = (/** @type {{ from: number, to: number, counted: boolean }[]} */ xs) => Math.round(xs.filter((x) => x.counted).reduce((s, x) => s + (x.to - x.from), 0) * 100) / 100;
    fromCopy = {
      baseline: base,
      has_close_dates: hasClose, has_owners: hasOwner,
      slipped, pulled_in: pulledIn, stage_forward: forward, stage_backward: backward, stage_moved: moved,
      value_up: { deals: valueUp, change: sumMove(valueUp) }, value_down: { deals: valueDown, change: sumMove(valueDown) },
      owner_changed: ownerChanged,
    };
  }
  const t = (/** @type {Deal[]} */ ds) => ({ count: ds.length, ...total(ds, p.counted), deals: ds.map(p.ref) });
  return {
    since,
    as_of: inp.asOf,
    basis: fromCopy ? 'copy' : 'records',
    new_deals: t(created), won: t(won), lost: t(lost), stage_changed: t(moved), close_date_passed: t(closePassed),
    from_copy: fromCopy,
    first_copy: snaps.length ? [...new Set(snaps.map((s) => s.snapshot_date))].sort()[0] : null,
    // The earliest since day that has a copy before it to compare with.
    copies_from: snaps.length ? addDays([...new Set(snaps.map((s) => s.snapshot_date))].sort()[0], 1) : null,
  };
}

/**
 * The CRM check: how much of the pipeline can be trusted, with the deals behind every count.
 * @param {ReviewInput} inp @param {typeof REVIEW_DEFAULTS} dials
 */
export function crmCheck(inp, dials = REVIEW_DEFAULTS) {
  const p = prepare(inp);
  const lostFrom = addMonths(inp.asOf, -12);
  const lost = p.live.filter((d) => d.status === 'lost' && (p.day(d.lost_time) ?? '') >= lostFrom && (p.day(d.lost_time) ?? '') <= inp.asOf);
  /** @param {string} key @param {Deal[]} pool @param {(d: Deal) => boolean} test */
  const check = (key, pool, test) => {
    const hit = pool.filter(test);
    const t = total(hit, p.counted);
    return { key, count: hit.length, of: pool.length, share: pool.length ? Math.round((hit.length / pool.length) * 1000) / 1000 : 0, value: t.value, other_currency: t.other_currency, deals: hit.map(p.ref) };
  };
  /** Days since the last touch, or since created; null when neither is known. @param {Deal} d */
  const touchedDays = (d) => {
    const last = p.lastTouch.get(d.id);
    const from = last ? p.day(last) : p.created(d);
    return from ? daysBetween(from, inp.asOf) : null;
  };
  const checks = [
    check('no_close_date', p.open, (d) => !d.expected_close_date),
    check('close_date_passed', p.open, (d) => Boolean(d.expected_close_date && d.expected_close_date < inp.asOf)),
    check('no_value', p.open, (d) => !(typeof d.value === 'number' && d.value > 0)),
    check('no_owner', p.open, (d) => d.owner_id == null),
    check('no_activity', p.open, (d) => (touchedDays(d) ?? 0) >= dials.no_activity_days),
    ...(p.open.some((d) => p.knows(d.id)) ? [check('no_next_step', p.open.filter((d) => p.knows(d.id)), (d) => !p.nextStep.has(d.id))] : []),
    check('lost_reason_blank', lost, (d) => blankReason(d.lost_reason)),
    check('lost_reason_vague', lost, (d) => !blankReason(d.lost_reason) && vagueReason(d.lost_reason)),
  ];
  // Per owner, the open-deal checks only: who has the gaps, so the leader knows who to ask.
  /** @type {Map<number | null, { open: number, gaps: Record<string, number> }>} */
  const per = new Map();
  for (const c of checks.filter((x) => !x.key.startsWith('lost_'))) {
    for (const r of c.deals) {
      const e = per.get(r.owner_id) ?? { open: 0, gaps: {} };
      e.gaps[c.key] = (e.gaps[c.key] ?? 0) + 1;
      per.set(r.owner_id, e);
    }
  }
  for (const d of p.open) {
    const e = per.get(d.owner_id) ?? { open: 0, gaps: {} };
    e.open += 1;
    per.set(d.owner_id, e);
  }
  const owners = [...per].map(([owner_id, e]) => ({ owner_id, owner: owner_id != null ? inp.owners?.get(owner_id) || `User ${owner_id}` : null, open: e.open, gaps: e.gaps }))
    .sort((a, b) => Object.values(b.gaps).reduce((s, n) => s + n, 0) - Object.values(a.gaps).reduce((s, n) => s + n, 0));
  return { open: p.open.length, lost_last_12_months: lost.length, next_step_known: p.open.some((d) => p.knows(d.id)), no_activity_days: dials.no_activity_days, checks, owners };
}

/**
 * Lost deals grouped by reason, with how long ago and what they were worth. Read only: to try again,
 * open a new deal, since reopening the old one takes its lost reason out of the reports.
 * @param {ReviewInput} inp @param {{ months?: number, min_value?: number }} [o]
 */
export function lostReasons(inp, o = {}) {
  const p = prepare(inp);
  const months = o.months ?? REVIEW_DEFAULTS.lost_months;
  const from = addMonths(inp.asOf, -months);
  const lost = p.live.filter((d) => d.status === 'lost' && (p.day(d.lost_time) ?? '') >= from && (p.day(d.lost_time) ?? '') <= inp.asOf && (o.min_value == null || (p.counted(d) && (d.value ?? 0) >= o.min_value)));
  /** @type {Map<string, { reason: string | null, deals: Deal[] }>} */
  const groups = new Map();
  for (const d of lost) {
    const k = reasonKey(d.lost_reason);
    const g = groups.get(k) ?? { reason: blankReason(d.lost_reason) ? null : String(d.lost_reason).trim(), deals: [] };
    g.deals.push(d);
    groups.set(k, g);
  }
  const rows = [...groups.values()].map((g) => {
    const t = total(g.deals, p.counted);
    const ages = g.deals.map((d) => p.day(d.lost_time)).filter(Boolean).map((x) => Math.floor(daysBetween(/** @type {string} */ (x), inp.asOf) / 30.44));
    return { reason: g.reason, blank: g.reason == null, vague: g.reason != null && vagueReason(g.reason), count: g.deals.length, value: t.value, other_currency: t.other_currency, median_months_ago: median(ages), deals: g.deals.map(p.ref) };
  }).sort((a, b) => b.value - a.value || b.count - a.count);
  const t = total(lost, p.counted);
  return { months, count: lost.length, value: t.value, other_currency: t.other_currency, rows };
}

/**
 * Board numbers for a period: each has a definition and the deals behind it, and nothing is a forecast.
 * Coverage needs a target the user gives; without one it is left out.
 * @param {ReviewInput} inp @param {{ from: string, to: string, target?: number | null, horizon_days?: number }} period
 */
export function boardNumbers(inp, period) {
  const p = prepare(inp);
  const inP = (/** @type {string | null} */ day) => Boolean(day && day >= period.from && day <= period.to);
  const created = p.live.filter((d) => inP(p.created(d)));
  const won = p.live.filter((d) => d.status === 'won' && inP(p.day(d.won_time)));
  const lost = p.live.filter((d) => d.status === 'lost' && inP(p.day(d.lost_time)));
  const tw = total(won, p.counted);
  const tl = total(lost, p.counted);
  const tc = total(created, p.counted);
  const decided = won.length + lost.length;
  const cycleOf = (/** @type {Deal} */ d) => { const a = p.created(d); const w = p.day(d.won_time); return a && w ? daysBetween(a, w) : -1; };
  const cycleDeals = won.filter((d) => cycleOf(d) >= 0);
  const cycles = cycleDeals.map(cycleOf);
  const horizon = period.horizon_days ?? 90;
  const horizonEnd = addDays(inp.asOf, horizon - 1); // today counts as one of the days
  const dueSoon = p.open.filter((d) => d.expected_close_date && d.expected_close_date >= inp.asOf && d.expected_close_date <= horizonEnd);
  const td = total(dueSoon, p.counted);
  /** @type {Map<string, { reason: string | null, count: number, value: number }>} */
  const reasons = new Map();
  for (const d of lost) {
    const k = reasonKey(d.lost_reason);
    const r = reasons.get(k) ?? { reason: blankReason(d.lost_reason) ? null : String(d.lost_reason).trim(), count: 0, value: 0 };
    r.count += 1;
    if (p.counted(d)) r.value += d.value ?? 0;
    reasons.set(k, r);
  }
  /** Win rate per owner, for owners with at least one decided deal. */
  /** @type {Map<number | null, { won: number, lost: number }>} */
  const perOwner = new Map();
  for (const d of [...won, ...lost]) {
    const e = perOwner.get(d.owner_id) ?? { won: 0, lost: 0 };
    if (d.status === 'won') e.won += 1; else e.lost += 1;
    perOwner.set(d.owner_id, e);
  }
  const metrics = [
    { key: 'pipeline_created', label: 'Pipeline created', value: tc.value, count: created.length, definition: `Deals created from ${nice(period.from)} to ${nice(period.to)}, at their value now.`, deals: created.map(p.ref) },
    { key: 'won', label: 'Won', value: tw.value, count: won.length, definition: `Deals marked won from ${nice(period.from)} to ${nice(period.to)}.`, deals: won.map(p.ref) },
    { key: 'lost', label: 'Lost', value: tl.value, count: lost.length, definition: `Deals marked lost from ${nice(period.from)} to ${nice(period.to)}.`, deals: lost.map(p.ref) },
    { key: 'win_rate', label: 'Win rate', value: decided ? Math.round((won.length / decided) * 1000) / 1000 : null, count: decided, definition: 'Won ÷ (won + lost), by number of deals, for deals decided in the period. Open deals are left out.', deals: [...won, ...lost].map(p.ref) },
    { key: 'win_rate_by_value', label: 'Win rate by value', value: tw.value + tl.value ? Math.round((tw.value / (tw.value + tl.value)) * 1000) / 1000 : null, count: decided, definition: `Won value ÷ (won + lost value), in ${inp.currency} only.`, deals: [] },
    { key: 'sales_cycle', label: 'Median days to win', value: median(cycles), count: cycles.length, definition: 'Days from created to won, middle value, for deals won in the period whose created date is known.', deals: cycleDeals.map(p.ref) },
    { key: 'open_due', label: `Open pipeline closing in the next ${horizon} days`, value: td.value, count: dueSoon.length, definition: `Open deals with a close date from ${nice(inp.asOf)} to ${nice(horizonEnd)}, at full value (not weighted).`, deals: dueSoon.map(p.ref) },
    ...(period.target ? [{ key: 'coverage', label: 'Coverage', value: Math.round((td.value / period.target) * 100) / 100, count: dueSoon.length, definition: `Open pipeline closing in the next ${horizon} days ÷ the target you gave (${period.target}).`, deals: [] }] : []),
  ];
  return {
    from: period.from, to: period.to, currency: inp.currency,
    // Each deal once, however many numbers it is in.
    other_currency: new Set([...created, ...won, ...lost, ...dueSoon].filter((d) => !p.counted(d) && d.value).map((d) => d.id)).size,
    metrics,
    lost_reasons: [...reasons.values()].sort((a, b) => b.count - a.count || b.value - a.value).slice(0, 8),
    win_rate_by_owner: [...perOwner].map(([owner_id, e]) => ({ owner_id, owner: owner_id != null ? inp.owners?.get(owner_id) || `User ${owner_id}` : null, won: e.won, lost: e.lost, rate: Math.round((e.won / (e.won + e.lost)) * 1000) / 1000 })).sort((a, b) => b.won + b.lost - (a.won + a.lost)),
  };
}

/**
 * A spreadsheet-safe CSV of the deals behind the board numbers. CRM text that starts with = + - @
 * (or a tab or return) is prefixed with ' so a spreadsheet shows it as text, never runs it.
 * @param {ReturnType<typeof boardNumbers>} b
 * @param {{ owners?: Map<number, string>, stages?: Map<number, string>, url?: (id: number) => string | null }} [o]
 */
export function boardCsv(b, o = {}) {
  /** Text from the CRM is guarded; numbers are written as numbers. */
  const cell = (/** @type {unknown} */ v) => {
    let s = v == null ? '' : typeof v === 'number' ? String(v) : cleanUntrusted(v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['metric', 'deal_id', 'deal', 'owner', 'stage', 'value', 'currency', 'counted', 'link'];
  const lines = [head.join(',')];
  for (const m of b.metrics) {
    for (const d of m.deals) {
      lines.push([m.key, d.deal_id, d.title, d.owner_id != null ? o.owners?.get(d.owner_id)?.trim() || `User ${d.owner_id}` : '', d.stage_id != null ? o.stages?.get(d.stage_id) ?? '' : '', d.value ?? '', d.currency ?? '', d.counted ? 'yes' : 'no', o.url?.(d.deal_id) ?? ''].map(cell).join(','));
    }
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * The default period for board numbers: the board_days before the day, ending on the day.
 * @param {string} asOf @param {number} [days]
 */
export const defaultPeriod = (asOf, days = REVIEW_DEFAULTS.board_days) => ({ from: addDays(asOf, -(days - 1)), to: asOf });
