// Q1 · Stalled proposal (M1). An open deal in a proposal stage for quiet_days+ with no reply,
// note or done activity since it got there. The rep's own email marks it Chased; it doesn't stop it.

import { daysBetween } from '../util/dates.js';
import { dealFinding } from './finding.js';

/**
 * Share of open proposal-stage deals with any email logged.
 * @param {import('./context.js').Ctx} ctx
 */
export function emailCoverage(ctx) {
  const stages = new Set(ctx.settings.stages.proposal);
  const open = ctx.deals.filter((d) => d.status === 'open' && d.stage_id != null && stages.has(d.stage_id));
  const withEmail = open.filter((d) => (d.email_messages_count ?? 0) > 0).length;
  return { open: open.length, with_email: withEmail, share: open.length ? withEmail / open.length : 0 };
}

/**
 * @param {import('./context.js').Ctx} ctx
 * @returns {import('./finding.js').RuleResult}
 */
export function q1(ctx) {
  const { settings, asOf } = ctx;
  const stages = new Set(settings.stages.proposal);
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  if (!stages.size) return out; // stage map not set: Q1 is off

  const coverage = emailCoverage(ctx);
  const fallback = coverage.share < settings.api.email_coverage_min;

  for (const d of ctx.deals) {
    if (d.status !== 'open' || d.stage_id == null || !stages.has(d.stage_id)) continue;
    const since = d.stage_change_time || d.add_time;
    const sinceDay = ctx.day(since);
    const days = daysBetween(sinceDay, asOf);
    if (days < settings.thresholds.quiet_days) continue;

    const t0 = Date.parse(since);
    const after = (/** @type {string | null | undefined} */ iso) => Boolean(iso && Date.parse(iso) > t0);
    if (after(d.last_incoming_mail_time)) continue;
    if ((ctx.notesByDeal.get(d.id) ?? []).some((n) => after(n.add_time))) continue;
    if ((ctx.activitiesByDeal.get(d.id) ?? []).some((a) => a.done && after(a.marked_as_done_time ?? a.add_time))) continue;

    const skip = ctx.skipFor('Q1', d);
    if (skip) {
      out.skipped.push({ rule_id: 'Q1', deal_id: d.id, reason: skip });
      continue;
    }
    const chasedOn = after(d.last_outgoing_mail_time) ? ctx.day(/** @type {string} */ (d.last_outgoing_mail_time)) : null;
    out.findings.push(dealFinding('Q1', d, ctx, {
      confidence: fallback ? 'Medium' : 'High',
      label: fallback ? `no reply logged in ${ctx.crmName}` : null,
      numbers: { days_quiet: days, in_stage_since: sinceDay, chased_on: chasedOn },
    }));
  }
  return out;
}
