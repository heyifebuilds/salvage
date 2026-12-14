// B2 · Paying, not in CRM (v2). A customer with a live subscription, or a paid invoice in the last
// 90 days, that matches no org at any tier. Free email domains ignored. Shown as untracked ARR,
// never in the headline.

import { LIVE_SUB } from '../stripe/context.js';
import { addDays } from '../util/dates.js';

/**
 * @param {import('./context.js').Ctx} ctx @param {import('../stripe/context.js').BillingCtx} bc
 * @param {import('../stripe/model.js').Billing} billing
 * @returns {import('./finding.js').RuleResult}
 */
export function b2(ctx, bc, billing) {
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  const since = `${addDays(ctx.asOf, -bc.opts.untracked_paid_days)}T00:00:00Z`;
  for (const c of billing.customers) {
    if (!c.domain) continue; // no email, or a free email domain
    const m = bc.matches.get(c.id);
    if (m && (m.org_id != null || m.ambiguous || m.person_id != null)) continue; // in the CRM somewhere
    const live = (bc.subsByCustomer.get(c.id) ?? []).filter((s) => LIVE_SUB.has(s.status) && s.status !== 'unpaid');
    const paid = (bc.invoicesByCustomer.get(c.id) ?? []).filter((i) => i.status === 'paid' && (i.paid_at ?? i.created) >= since);
    if (!live.length && !paid.length) continue;
    // ARR: live monthly × 12; with no live plan, what they paid in the window. Summed in the base
    // currency; if a rate is missing, the item keeps that currency so it's listed with "Add a rate".
    const base = ctx.settings.base_currency;
    const rate = (/** @type {string} */ cur) => (cur === base ? 1 : ctx.settings.fx_rates[cur]);
    const parts = live.length ? live.map((s) => [s.monthly_amount * 12, s.currency]) : paid.map((i) => [i.amount_paid, i.currency]);
    const missing = parts.find(([, cur]) => rate(String(cur)) === undefined);
    const amount = missing ? 0 : parts.reduce((n, [a, cur]) => n + Number(a) * /** @type {number} */ (rate(String(cur))), 0);
    const currency = missing ? String(missing[1]) : base;
    // Spec counts trials too (active, trialing or past_due); say so on the row.
    const trialOnly = live.length > 0 && live.every((s) => s.status === 'trialing');
    out.findings.push({
      rule_id: 'B2', entity_key: `customer:${c.id}`, deal_id: null, org_id: null, owner_id: null, amount, currency,
      confidence: 'High', label: trialOnly ? 'on a trial, not paying yet' : live.length ? null : `paid in the last ${bc.opts.untracked_paid_days} days`, inferred: false,
      records: [{ type: 'customer', id: c.id }, ...live.map((s) => ({ type: /** @type {const} */ ('subscription'), id: s.id }))],
      numbers: { domain: c.domain, monthly: live.reduce((n, s) => n + s.monthly_amount, 0) },
      quote: null,
    });
  }
  return out;
}
