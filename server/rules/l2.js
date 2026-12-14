// L2 · Lost, now fixed (M1). Lost within 24 months for a feature shipped since. Exact match only in M1.

import { addMonths } from '../util/dates.js';
import { matchLostReason } from '../changelog/match.js';
import { dealFinding } from './finding.js';

/**
 * @param {import('./context.js').Ctx} ctx
 * @returns {import('./finding.js').RuleResult}
 */
export function l2(ctx) {
  const { thresholds, features } = ctx.settings;
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  if (!features.length) return out;
  const from = addMonths(ctx.asOf, -thresholds.fixed_lookback_months);
  for (const d of ctx.deals) {
    if (d.status !== 'lost' || !d.lost_time) continue;
    const lostDay = ctx.day(d.lost_time);
    if (lostDay < from) continue;
    const m = matchLostReason(d.lost_reason, lostDay, ctx.asOf, features);
    if (!m) continue;
    const skip = ctx.skipFor('L2', d);
    if (skip) {
      out.skipped.push({ rule_id: 'L2', deal_id: d.id, reason: skip });
      continue;
    }
    out.findings.push(dealFinding('L2', d, ctx, {
      confidence: m.confidence,
      numbers: { lost_on: lostDay, feature: m.feature.name, shipped_on: m.feature.shipped_on, alias: m.alias },
      quote: { source: { type: 'deal', id: d.id }, untrusted_text: m.quote },
    }));
  }
  return out;
}
