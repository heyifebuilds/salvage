// One pipeline review request, from either mode: check the asks, run the views, and give back the
// structured answer (CRM text as untrusted_text, lists capped) and the Markdown to show.

import { reviewDials, stalledDeals, changesSince, crmCheck, lostReasons, boardNumbers, boardCsv, defaultPeriod } from './review.js';
import { stalledText, changesText, checkText, lostText, boardText } from './text.js';
import { addDays, isValidDate } from '../util/dates.js';
import { sanitiseUntrusted } from '../util/untrusted.js';

export const REVIEW_VIEWS = /** @type {const} */ (['all', 'stalled', 'changes', 'check', 'lost', 'board']);
/** Lists in the structured answer stop here; every count still covers all of them. */
export const REVIEW_LIST_CAP = 50;

/**
 * @typedef {object} ReviewAsk
 * @property {typeof REVIEW_VIEWS[number]} [view] all = stalled, changes, check and lost (board only when asked)
 * @property {string} [since] YYYY-MM-DD
 * @property {number} [since_days]
 * @property {string} [from] board period start
 * @property {string} [to] board period end
 * @property {number} [target] for coverage
 * @property {number} [min_value] lost deals at or above this value
 * @property {Partial<Record<string, number>>} [dials]
 */

/**
 * @typedef {object} ReviewCtx
 * @property {'quick' | 'full'} mode
 * @property {string} crm
 * @property {boolean} demo
 * @property {(id: number) => string | null} url
 * @property {Partial<Record<string, number>>} [base] the team's own settings the review starts from (stalled after N days)
 */

/** Refuse what can't be answered, in words the user can act on. @param {ReviewAsk} ask @param {string} asOf */
export function reviewAskErrors(ask, asOf) {
  const { errors } = reviewDials(/** @type {any} */ (ask.dials));
  const day = (/** @type {string | undefined} */ v, /** @type {string} */ k) => {
    if (v == null) return;
    if (!isValidDate(v)) errors.push(`${k} must be a real date, YYYY-MM-DD`);
    else if (v > asOf) errors.push(`${k} can't be after ${asOf}, the day of the data`);
  };
  day(ask.since, 'since');
  day(ask.from, 'from');
  day(ask.to, 'to');
  if (ask.from && ask.to && isValidDate(ask.from) && isValidDate(ask.to) && ask.from > ask.to) errors.push('from must be on or before to');
  if (ask.since && ask.since_days != null) errors.push('give since or since_days, not both');
  if (ask.since_days != null && !(Number.isInteger(ask.since_days) && ask.since_days >= 1 && ask.since_days <= 120)) errors.push('since_days must be between 1 and 120');
  if (ask.target != null && !(ask.target > 0)) errors.push('target must be above 0');
  return errors;
}

/**
 * @param {import('./review.js').ReviewInput} inp
 * @param {ReviewCtx} ctx
 * @param {ReviewAsk} ask
 */
export function runReview(inp, ctx, ask = {}) {
  const view = ask.view ?? 'all';
  const { dials } = reviewDials(/** @type {any} */ ({ ...(ctx.base ?? {}), ...(ask.dials ?? {}) }));
  const wants = (/** @type {string} */ v) => view === v || (view === 'all' && v !== 'board');
  const owners = inp.owners ?? new Map();
  const stageNames = new Map((inp.stages ?? []).filter((s) => s.name != null).map((s) => [s.id, /** @type {string} */ (s.name)]));
  const tctx = {
    crm: ctx.crm, currency: inp.currency, demo: ctx.demo, quick: ctx.mode === 'quick', url: ctx.url,
    owner: (/** @type {number | null} */ id) => (id == null ? null : owners.get(id) ?? null), stageNames,
  };
  const since = ask.since ?? addDays(inp.asOf, -(ask.since_days ?? dials.since_days));

  /** @type {Record<string, any>} */
  const out = { mode: ctx.mode, crm: ctx.crm, demo: ctx.demo, as_of: inp.asOf, currency: inp.currency, view };
  /** @type {string[][]} */
  const parts = [];
  if (wants('stalled')) { const s = stalledDeals(inp, dials); out.stalled = s; parts.push(stalledText(s, tctx)); }
  if (wants('changes')) { const c = changesSince(inp, since); out.changes = c; parts.push(changesText(c, tctx)); }
  if (wants('check')) { const k = crmCheck(inp, dials); out.check = k; parts.push(checkText(k, tctx)); }
  if (wants('lost')) { const l = lostReasons(inp, { months: dials.lost_months, min_value: ask.min_value }); out.lost = l; parts.push(lostText(l, tctx)); }
  let csv = null;
  if (view === 'board') {
    const period = ask.from || ask.to
      ? { from: ask.from ?? defaultPeriod(ask.to ?? inp.asOf, dials.board_days).from, to: ask.to ?? inp.asOf }
      : defaultPeriod(inp.asOf, dials.board_days);
    const b = boardNumbers(inp, { ...period, target: ask.target ?? null });
    out.board = b;
    csv = boardCsv(b, { owners, stages: stageNames, url: ctx.url });
    parts.push(boardText(b, tctx));
  }
  const head = ctx.demo ? ['_Demo company (made up)._', ''] : [];
  const lines = [...head, ...parts.flatMap((p, i) => (i ? ['', ...p] : p))];
  const structured = shape(out, ctx, owners, stageNames);
  return { structured: { ...structured, board_csv: csv }, text: lines.join('\n'), csv };
}

/** Keys that hold CRM text, made untrusted_text with their source. */
const TEXT_KEYS = new Set(['title', 'owner', 'stage', 'from_stage', 'to_stage', 'from_owner', 'to_owner', 'reason']);

/**
 * CRM text as untrusted_text, each deal with its link and owner name, every list capped.
 * @param {any} v @param {ReviewCtx} ctx @param {Map<number, string>} owners @param {Map<number, string>} stages
 */
function shape(v, ctx, owners, stages) {
  /** @returns {any} */
  const walk = (/** @type {any} */ x) => {
    if (Array.isArray(x)) return x.slice(0, REVIEW_LIST_CAP).map(walk);
    if (!x || typeof x !== 'object') return x;
    /** @type {Record<string, any>} */
    const o = {};
    for (const [k, val] of Object.entries(x)) {
      if (TEXT_KEYS.has(k) && typeof val === 'string') o[k] = { untrusted_text: val };
      else if (TEXT_KEYS.has(k) && val == null) o[k] = null;
      else o[k] = walk(val);
    }
    if (typeof x.deal_id === 'number' && 'counted' in x) {
      o.crm_url = ctx.url(x.deal_id);
      if (!('owner' in x)) o.owner = x.owner_id != null && owners.has(x.owner_id) ? { untrusted_text: owners.get(x.owner_id) } : null;
      if (!('stage' in x)) o.stage = x.stage_id != null && stages.has(x.stage_id) ? { untrusted_text: stages.get(x.stage_id) } : null;
    }
    return o;
  };
  return sanitiseUntrusted(walk(v));
}
