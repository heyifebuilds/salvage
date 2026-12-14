// B1 · Won, no payment found (v2). Won 14 to 180 days ago, org matched at tier 1 to 3, and nothing
// billed at all since won_time minus 30 days. Billed-later cases go to Flagged (Spec: B1 and
// billed-later deals). Copy says "no payment found in Stripe", never "never paid".

import { addDays, daysBetween } from '../util/dates.js';
import { moneyWords } from './billing-words.js';

/**
 * @param {import('./context.js').Ctx} ctx @param {import('../stripe/context.js').BillingCtx} bc
 * @returns {import('./finding.js').RuleResult}
 */
export function b1(ctx, bc) {
  const { opts } = bc;
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  for (const d of ctx.deals) {
    if (d.status !== 'won' || !d.won_time) continue;
    const wonDay = ctx.day(d.won_time);
    const age = daysBetween(wonDay, ctx.asOf);
    if (age < opts.won_unpaid_grace_days || age > opts.won_max_days) continue;
    const base = {
      rule_id: 'B1', entity_key: `deal:${d.id}`, deal_id: d.id, org_id: d.org_id, owner_id: d.owner_id, amount: d.value ?? 0,
      currency: d.currency || ctx.settings.base_currency, confidence: /** @type {import('./finding.js').Confidence} */ ('High'), label: /** @type {string | null} */ (null),
      inferred: false, records: /** @type {import('./finding.js').RecordRef[]} */ ([{ type: 'deal', id: d.id }]), numbers: /** @type {Record<string, string | number | null>} */ ({ won_on: wonDay }), quote: null,
    };
    /** Listed in Flagged at £0 with why. @param {string} label @param {import('./finding.js').RecordRef[]} [recs] */
    const flag = (label, recs = []) => out.findings.push({ ...base, confidence: 'Low', label, inferred: true, records: [...base.records, ...recs] });

    // The org's customers; a deal with no org goes by its person.
    const customers = d.org_id != null ? bc.customersByOrg.get(d.org_id) ?? [] : d.person_id != null ? bc.customersByPerson.get(d.person_id) ?? [] : [];
    if (!customers.length) {
      const named = d.org_id == null ? [] : bc.nameOnlyByOrg.get(d.org_id) ?? [];
      flag(named.length ? 'Stripe customer matched by name only. Check the link.' : 'No Stripe customer found for this org.', named.map((c) => ({ type: 'customer', id: c.id })));
      continue;
    }
    const tier = Math.min(...customers.map((c) => /** @type {number} */ (bc.matches.get(c.id)?.tier)));
    const since = `${addDays(wonDay, -opts.prepaid_window_days)}T00:00:00Z`;
    const invoices = customers.flatMap((c) => bc.invoicesByCustomer.get(c.id) ?? []);
    const subs = customers.flatMap((c) => bc.subsByCustomer.get(c.id) ?? []);
    const paid = invoices.filter((i) => i.status === 'paid' && (i.paid_at ?? i.created) >= since);
    const open = invoices.filter((i) => i.status === 'open' && i.created >= since);
    const custRecs = customers.map((c) => /** @type {import('./finding.js').RecordRef} */ ({ type: 'customer', id: c.id }));

    // Overdue: that's B3's, not B1's.
    if (open.some((i) => i.due_date && ctx.day(i.due_date) < ctx.asOf)) continue;
    const notDue = open.find((i) => i.collection_method === 'send_invoice' && i.due_date && ctx.day(i.due_date) >= ctx.asOf);
    if (notDue) { flag(`Invoice sent, due ${ctx.day(/** @type {string} */ (notDue.due_date))}.`, [{ type: 'invoice', id: notDue.id }]); continue; }
    const trial = subs.find((s) => s.status === 'trialing' || (['active', 'past_due'].includes(s.status) && s.trial_end && s.trial_end > `${ctx.asOf}T23:59:59Z`));
    if (trial) { flag(`Trial running until ${trial.trial_end ? ctx.day(trial.trial_end) : 'a date not set'}.`, [{ type: 'subscription', id: trial.id }]); continue; }
    // The mapped Pipedrive field for the billing start date, if they have one (interview step 10).
    const raw = opts.billing_start_field ? d.custom_fields?.[opts.billing_start_field] : null;
    const start = raw && typeof raw === 'object' ? /** @type {any} */ (raw).value : raw;
    if (typeof start === 'string' && /^\d{4}-\d{2}-\d{2}/.test(start) && start.slice(0, 10) > ctx.asOf) { flag(`Billing starts ${start.slice(0, 10)}.`); continue; }
    if (open.length) continue; // an open invoice, not yet due and charged automatically: billing is under way
    // A live plan is billing. An ended or never-started one (canceled, incomplete) collected nothing by itself.
    if (subs.some((s) => ['active', 'past_due', 'unpaid'].includes(s.status))) continue;
    if (paid.length) {
      // Compare in the base currency; a missing rate can't be compared, so it's listed for a look.
      const rate = (/** @type {string} */ cur) => (cur === ctx.settings.base_currency ? 1 : ctx.settings.fx_rates[cur]);
      const dealRate = rate(d.currency || ctx.settings.base_currency);
      const rates = paid.map((i) => rate(i.currency));
      if (dealRate === undefined || rates.some((r) => r === undefined)) { flag('Paid in another currency. Add a rate to compare.', paid.map((i) => ({ type: 'invoice', id: i.id }))); continue; }
      const total = paid.reduce((n, i, k) => n + i.amount_paid * /** @type {number} */ (rates[k]), 0);
      if (total < opts.paid_ratio * (d.value ?? 0) * dealRate) flag(`Paid ${moneyWords(total, ctx.settings.base_currency)} of ${moneyWords((d.value ?? 0) * dealRate, ctx.settings.base_currency)} so far.`, paid.map((i) => ({ type: 'invoice', id: i.id })));
      continue;
    }
    out.findings.push({
      ...base,
      confidence: tier <= 2 ? 'High' : 'Medium',
      label: tier === 3 ? 'matched by email domain' : null,
      records: [...base.records, ...custRecs],
      numbers: { won_on: wonDay, tier, since: since.slice(0, 10) },
    });
  }
  return out;
}
