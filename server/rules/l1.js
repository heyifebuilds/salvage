// L1 · Lost on timing or budget (M1). Lost 3 to 12 calendar months ago with a recorded reason
// in the timing or budget group. Blank reasons don't count in M1 (inferred reasons come in v2).

import { addMonths } from '../util/dates.js';
import { dealFinding } from './finding.js';

/**
 * @param {import('./context.js').Ctx} ctx
 * @returns {import('./finding.js').RuleResult}
 */
export function l1(ctx) {
  const { thresholds } = ctx.settings;
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  for (const d of ctx.deals) {
    if (d.status !== 'lost' || !d.lost_time) continue;
    const group = ctx.reasonGroup(d.lost_reason);
    if (group !== 'timing' && group !== 'budget') continue;
    const lostDay = ctx.day(d.lost_time);
    if (addMonths(lostDay, thresholds.lost_min_months) > ctx.asOf) continue;
    if (addMonths(lostDay, thresholds.lost_max_months) < ctx.asOf) continue;
    const skip = ctx.skipFor('L1', d);
    if (skip) {
      out.skipped.push({ rule_id: 'L1', deal_id: d.id, reason: skip });
      continue;
    }
    out.findings.push(dealFinding('L1', d, ctx, {
      numbers: { lost_on: lostDay, reason_group: group },
      quote: { source: { type: 'deal', id: d.id }, untrusted_text: String(d.lost_reason) },
    }));
  }
  return out;
}
