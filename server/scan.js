// One scan: CRM records + settings + as_of in, findings and the £ out. Pure: same input, same output.

import { buildContext } from './rules/context.js';
import { q1, emailCoverage } from './rules/q1.js';
import { l1 } from './rules/l1.js';
import { l2 } from './rules/l2.js';
import { l3 } from './rules/l3.js';
import { countMoney } from './money/headline.js';
import { siftScan } from './money/sift.js';
import { featureWarnings } from './changelog/match.js';
import { buildBillingContext } from './stripe/context.js';
import { b1 } from './rules/b1.js';
import { b2 } from './rules/b2.js';
import { b3 } from './rules/b3.js';
import { c1 } from './rules/c1.js';

export const M1_RULES = { Q1: q1, L1: l1, L2: l2, L3: l3 };
export const BILLING_RULES = ['B1', 'B2', 'B3', 'C1'];

/** v2 billing rules run only with Stripe data and the flag on (SALVAGE_V2_STRIPE=1). M1 never passes either. */
export const stripeFlag = () => process.env.SALVAGE_V2_STRIPE === '1';

/**
 * @param {import('./rules/context.js').Crm} crm
 * @param {import('./settings/schema.js').Settings} settings
 * @param {string} asOf YYYY-MM-DD, the day rules count from
 * @param {{ billing?: import('./stripe/model.js').Billing | null, v2?: boolean, livemode?: boolean, crmName?: string }} [o]
 *   crmName: the CRM's name for labels such as "no reply logged in HubSpot" (default Pipedrive).
 *   billing: the local Stripe copy (v2). Used only when v2 is true (default: the SALVAGE_V2_STRIPE flag).
 */
export function runScan(crm, settings, asOf, o = {}) {
  const all = o.billing && (o.v2 ?? stripeFlag()) ? o.billing : null;
  // A live scan never counts test-mode objects, in any rule or skip.
  const live = (/** @type {{ livemode: boolean }} */ x) => o.livemode === undefined || x.livemode === o.livemode;
  const customers = all ? all.customers.filter(live) : [];
  const kept = new Set(customers.map((c) => c.id));
  const billing = all && { customers, subscriptions: all.subscriptions.filter(live), invoices: all.invoices.filter(live), disputes: all.disputes.filter((d) => d.customer_id != null && kept.has(d.customer_id)) };
  const bc = billing ? buildBillingContext(crm, billing, settings) : null;
  const ctx = buildContext(crm, settings, asOf, { ...(bc ? { payingOrgs: bc.payingOrgs } : {}), crmName: o.crmName });
  const findings = [];
  const skipped = [];
  const results = Object.values(M1_RULES).map((rule) => rule(ctx));
  if (bc && billing) results.push(b1(ctx, bc), b2(ctx, bc, billing), b3(ctx, bc, billing), c1(ctx, bc));
  for (const r of results) {
    findings.push(...r.findings);
    skipped.push(...r.skipped);
  }
  const money = countMoney(findings, settings);
  const known = new Set([
    ...crm.deals.map((d) => `deal:${d.id}`),
    ...crm.notes.map((n) => `note:${n.id}`),
    ...crm.activities.map((a) => `activity:${a.id}`),
    ...(billing ? [...billing.customers.map((c) => `customer:${c.id}`), ...billing.invoices.map((i) => `invoice:${i.id}`), ...billing.subscriptions.map((x) => `subscription:${x.id}`)] : []),
  ]);
  const sift = siftScan(money, known);
  return {
    as_of: asOf,
    settings_version: settings.version,
    email_coverage: emailCoverage(ctx),
    feature_warnings: featureWarnings(settings.features),
    ...money,
    skipped,
    sift,
  };
}
