// B3 · Failed or overdue (v2). An open invoice that failed a charge (attempt_count 1+), or a
// send_invoice invoice open past its due date. Nothing logged on the matched org since the first
// failure or the due date. £ = amount_remaining. A past_due subscription counts through its open
// invoice, never twice. Before a reveal the app re-reads each invoice (paid or void drops out).

/**
 * @param {import('./context.js').Ctx} ctx @param {import('../stripe/context.js').BillingCtx} bc
 * @param {import('../stripe/model.js').Billing} billing
 * @returns {import('./finding.js').RuleResult}
 */
export function b3(ctx, bc, billing) {
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  for (const inv of billing.invoices) {
    if (inv.status !== 'open' || !(inv.amount_remaining > 0)) continue;
    const failed = inv.collection_method === 'charge_automatically' && inv.attempt_count >= 1;
    const overdue = inv.collection_method === 'send_invoice' && inv.due_date != null && ctx.day(inv.due_date) < ctx.asOf;
    if (!failed && !overdue) continue;
    // First failure: from the expanded payments when read (step 7), else finalisation, when Stripe
    // makes its first charge attempt (about an hour later for auto-advance invoices).
    const since = failed ? inv.first_failed_at ?? inv.finalized_at ?? inv.created : /** @type {string} */ (inv.due_date);
    const m = bc.matches.get(inv.customer_id);
    const org = m?.org_id != null && m.tier !== 4 ? m.org_id : null;
    if (bc.touchedSince(org, since)) continue; // someone's on it
    const deal = bc.latestWon(org);
    out.findings.push({
      rule_id: 'B3', entity_key: `invoice:${inv.id}`, deal_id: deal?.id ?? null, org_id: org, owner_id: deal?.owner_id ?? null,
      amount: inv.amount_remaining, currency: inv.currency, confidence: 'High', label: failed ? 'payment failed' : 'overdue', inferred: false,
      records: [{ type: 'invoice', id: inv.id }, ...(bc.knownCustomer(inv.customer_id) ? [{ type: /** @type {const} */ ('customer'), id: inv.customer_id }] : []), ...(deal ? [{ type: /** @type {const} */ ('deal'), id: deal.id }] : [])],
      numbers: { since: ctx.day(since), since_from: failed ? (inv.first_failed_at ? 'first failed payment attempt' : 'finalised') : 'due date', attempts: inv.attempt_count, due_on: inv.due_date ? ctx.day(inv.due_date) : null, match_tier: org == null ? null : m?.tier ?? null },
      quote: null,
    });
  }
  return out;
}
