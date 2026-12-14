// What the billing rules need, built once per scan from the local Stripe copy and the matches.

import { BILLING_DEFAULTS } from './model.js';
import { matchCustomers, orgDomains } from './match.js';

export const LIVE_SUB = new Set(['active', 'trialing', 'past_due', 'unpaid']);

/**
 * @param {import('../crm/model.js').Crm} crm
 * @param {import('./model.js').Billing} billing
 * @param {import('../settings/schema.js').Settings & { billing?: Partial<typeof BILLING_DEFAULTS> & { approved?: Record<string, number> } }} settings
 */
export function buildBillingContext(crm, billing, settings) {
  const opts = { ...BILLING_DEFAULTS, ...(settings.billing ?? {}) };
  const matches = matchCustomers(billing, crm, { metadata_key: opts.metadata_key, free_email_domains: settings.free_email_domains, approved: settings.billing?.approved });
  /** @template T @param {T[]} rows @param {(r: T) => string | number | null} key */
  const group = (rows, key) => {
    /** @type {Map<string | number, T[]>} */
    const m = new Map();
    for (const r of rows) {
      const k = key(r);
      if (k == null) continue;
      m.set(k, [...(m.get(k) ?? []), r]);
    }
    return m;
  };
  const subsByCustomer = group(billing.subscriptions, (s) => s.customer_id);
  const invoicesByCustomer = group(billing.invoices, (i) => i.customer_id);
  const disputesByCustomer = group(billing.disputes, (d) => d.customer_id);
  /** Customers linked to each org at tiers 1 to 3 (counted). Tier 4 is listed apart. */
  const customersByOrg = group(billing.customers.filter((c) => { const m = matches.get(c.id); return m?.org_id != null && m.tier !== 4; }), (c) => /** @type {number} */ (matches.get(c.id)?.org_id));
  /** Customers matched to a person with no org: for deals with no org. */
  const customersByPerson = group(billing.customers.filter((c) => { const m = matches.get(c.id); return m?.org_id == null && m?.person_id != null; }), (c) => /** @type {number} */ (matches.get(c.id)?.person_id));
  const known = new Set(billing.customers.map((c) => c.id));
  const nameOnlyByOrg = group(billing.customers.filter((c) => { const m = matches.get(c.id); return m?.org_id != null && m.tier === 4; }), (c) => /** @type {number} */ (matches.get(c.id)?.org_id));
  /** Orgs with a live subscription: current customers. */
  const payingOrgs = new Set();
  for (const [org, cs] of customersByOrg) if (cs.some((c) => (subsByCustomer.get(c.id) ?? []).some((s) => LIVE_SUB.has(s.status)))) payingOrgs.add(Number(org));
  /** Work domains with a live subscription, for C1's "active on the same domain". */
  const payingDomains = new Set(billing.customers.filter((c) => c.domain && (subsByCustomer.get(c.id) ?? []).some((s) => LIVE_SUB.has(s.status))).map((c) => /** @type {string} */ (c.domain)));

  // Touches on an org: activities on the org, its deals or its people; notes too.
  const dealOrg = new Map(crm.deals.map((d) => [d.id, d.org_id]));
  const personOrg = new Map(crm.people.map((p) => [p.id, p.org_id]));
  /** @type {Map<number, string[]>} times of done activities and notes per org */
  const touches = new Map();
  const touch = (/** @type {number | null | undefined} */ org, /** @type {string | null | undefined} */ at) => {
    if (org == null || !at) return;
    touches.set(org, [...(touches.get(org) ?? []), at]);
  };
  const orgOf = (/** @type {{ org_id: number | null, deal_id: number | null, person_id: number | null }} */ r) => r.org_id ?? (r.deal_id != null ? dealOrg.get(r.deal_id) : null) ?? (r.person_id != null ? personOrg.get(r.person_id) : null);
  // Only real touches: done activities and notes, never anything the app wrote (its rls tag).
  const marker = settings.app_marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tag = new RegExp(`(^|[\\s>[])${marker}[0-9a-z_-]+`, 'i');
  for (const a of crm.activities) if (a.done && !(a.note && tag.test(a.note))) touch(orgOf(a), a.marked_as_done_time ?? a.add_time);
  for (const n of crm.notes) if (!(n.content && tag.test(n.content))) touch(orgOf(n), n.add_time);

  return {
    opts,
    matches,
    subsByCustomer,
    invoicesByCustomer,
    disputesByCustomer,
    customersByOrg,
    customersByPerson,
    nameOnlyByOrg,
    /** @param {string} id */
    knownCustomer: (id) => known.has(id),
    payingOrgs,
    payingDomains,
    orgDomain: orgDomains(crm, settings.free_email_domains),
    /** Anything logged on the org after this time? @param {number | null} org @param {string} since */
    touchedSince: (org, since) => org != null && (touches.get(org) ?? []).some((t) => t > since),
    /** The org's most recent won deal: who owns the follow-up and where "Open in Pipedrive" goes. @param {number | null} org */
    latestWon: (org) => org == null ? null : crm.deals.filter((d) => d.org_id === org && d.status === 'won' && !d.is_deleted).sort((a, b) => String(b.won_time).localeCompare(String(a.won_time)))[0] ?? null,
  };
}

/** @typedef {ReturnType<typeof buildBillingContext>} BillingCtx */
