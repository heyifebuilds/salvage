// C1 · Ex-customer, good terms (v2). The org had a won deal. Every subscription on its customers
// is canceled; the latest ended 6+ months ago, cancelled at their request, feedback not
// low_quality or customer_service. No dispute or uncollectible invoice. £ = last monthly × 12.

import { addMonths } from '../util/dates.js';

const BAD_FEEDBACK = new Set(['low_quality', 'customer_service']);

/**
 * @param {import('./context.js').Ctx} ctx @param {import('../stripe/context.js').BillingCtx} bc
 * @returns {import('./finding.js').RuleResult}
 */
export function c1(ctx, bc) {
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  for (const [orgKey, customers] of bc.customersByOrg) {
    const org = Number(orgKey);
    const won = bc.latestWon(org);
    if (!won) continue;
    const subs = customers.flatMap((c) => bc.subsByCustomer.get(c.id) ?? []);
    if (!subs.length || subs.some((s) => s.status !== 'canceled' && s.status !== 'incomplete_expired')) continue;
    const ended = subs.filter((s) => s.status === 'canceled' && s.ended_at).sort((a, b) => String(b.ended_at).localeCompare(String(a.ended_at)));
    const last = ended[0];
    if (!last) continue;
    if (addMonths(ctx.day(/** @type {string} */ (last.ended_at)), bc.opts.churn_min_months) > ctx.asOf) continue;
    if (last.cancel_reason !== 'cancellation_requested') continue;
    if (last.cancel_feedback && BAD_FEEDBACK.has(last.cancel_feedback)) continue;
    if (customers.some((c) => (bc.disputesByCustomer.get(c.id) ?? []).length)) continue;
    // Bad debt, or money still owed (B3 counts that): not a win-back on good terms.
    if (customers.some((c) => (bc.invoicesByCustomer.get(c.id) ?? []).some((i) => i.status === 'uncollectible' || (i.status === 'open' && i.amount_remaining > 0)))) continue;
    // Won again since they left: that's a new customer (B1's to watch), not an ex-customer.
    if (won.won_time && won.won_time > String(last.ended_at)) continue;
    // Skips, as for every revival: customer label, open deal on the org or domain, do not contact, holds.
    const domain = bc.orgDomain.get(org);
    const skip = (domain && bc.payingDomains.has(domain) ? 'current_customer' : null) ?? ctx.skipFor('C1', won);
    if (skip) {
      out.skipped.push({ rule_id: 'C1', deal_id: won.id, reason: skip });
      continue;
    }
    const months = Math.max(1, Math.round((Date.parse(/** @type {string} */ (last.ended_at)) - Date.parse(subs.map((s) => s.created).sort()[0])) / (30.44 * 86_400_000)));
    out.findings.push({
      rule_id: 'C1', entity_key: `org:${org}`, deal_id: won.id, org_id: org, owner_id: won.owner_id,
      amount: last.monthly_amount * 12, currency: last.currency, confidence: 'Medium', label: null, inferred: false,
      records: [{ type: 'deal', id: won.id }, { type: 'subscription', id: last.id }, ...customers.map((c) => ({ type: /** @type {const} */ ('customer'), id: c.id }))],
      numbers: { ended_on: ctx.day(/** @type {string} */ (last.ended_at)), feedback: last.cancel_feedback, months_as_customer: months, monthly: last.monthly_amount },
      quote: null,
    });
  }
  return out;
}
