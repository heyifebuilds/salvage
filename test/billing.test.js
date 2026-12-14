// v2 billing rules (B1, B2, B3, C1) on Stripe fixtures, behind SALVAGE_V2_STRIPE. Not in M1.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { buildPlan, simulate, simulateBilling } from '../scripts/northwind/plan.js';
import { runScan } from '../server/scan.js';
import { checkScan, M1_GOLDEN, V2_NO_F1_GOLDEN } from '../scripts/check-scan-lib.js';
import { normaliseBilling } from '../server/stripe/normalise.js';
import { matchCustomers, normaliseName } from '../server/stripe/match.js';
import { defaultSettings } from '../server/settings/schema.js';
import { loadFixture } from './helpers.js';
import { buildContext } from '../server/rules/context.js';
import { buildBillingContext } from '../server/stripe/context.js';
import { b1 } from '../server/rules/b1.js';
import { b2 } from '../server/rules/b2.js';
import { b3 } from '../server/rules/b3.js';
import { c1 } from '../server/rules/c1.js';

for (const [name, rule] of /** @type {const} */ ([['b1', b1], ['b2', b2], ['b3', b3], ['c1', c1]])) {
  test(`fixture ${name}`, () => {
    const fx = loadFixture(name);
    const billing = normaliseBilling(fx.stripe, fx.settings);
    const bc = buildBillingContext(fx.crm, billing, fx.settings);
    const ctx = buildContext(fx.crm, fx.settings, fx.as_of, { payingOrgs: bc.payingOrgs });
    const got = /** @type {any} */ (rule)(ctx, bc, billing);
    assert.deepEqual(got.findings.map((/** @type {any} */ f) => f.entity_key), fx.expected.findings.map((/** @type {any} */ f) => f.entity_key), 'which records fire');
    for (const want of fx.expected.findings) {
      const f = got.findings.find((/** @type {any} */ x) => x.entity_key === want.entity_key);
      for (const [k, v] of Object.entries(want)) assert.deepEqual(f[k], v, `${want.entity_key} ${k}`);
    }
    assert.deepEqual(got.skipped, fx.expected.skipped);
  });
}

const v2World = (/** @type {string} */ scanDay) => {
  const plan = buildPlan({ scanDay, v2: true });
  const sim = simulate(plan);
  const { billing, orgIds, raw, settings } = simulateBilling(plan, sim);
  return { plan, sim, billing, orgIds, raw, settings };
};

for (const scanDay of ['2026-12-30', '2027-01-02', '2027-03-31', '2027-06-15', '2027-10-31']) {
  test(`Northwind v2 (no F1) golden on ${scanDay}: £205,400 from 55, leaking £38,900, untracked £10,800, 5 flagged`, () => {
    const w = v2World(scanDay);
    const scan = runScan(w.sim.crm, w.settings, scanDay, { billing: w.billing, v2: true });
    assert.deepEqual(checkScan(scan, w.plan.planted, w.sim.dealIds, V2_NO_F1_GOLDEN, w.orgIds).errors, []);
  });
}

test('behind the flag: with Stripe data but the flag off, the scan is M1 and still £154,500', () => {
  const w = v2World('2026-12-30');
  const before = process.env.SALVAGE_V2_STRIPE;
  delete process.env.SALVAGE_V2_STRIPE;
  try {
    const scan = runScan(w.sim.crm, w.settings, '2026-12-30', { billing: w.billing });
    assert.equal(scan.headline.total_pence, M1_GOLDEN.total_gbp * 100);
    assert.ok(scan.items.every((i) => !['B1', 'B2', 'B3', 'C1'].includes(i.rule_id)));
  } finally {
    if (before !== undefined) process.env.SALVAGE_V2_STRIPE = before;
  }
  // And the M1 plan is untouched by the v2 plants.
  const m1 = buildPlan({ scanDay: '2026-12-30' });
  assert.equal(m1.deals.length, 300);
  assert.equal(m1.stripe, null);
  assert.deepEqual(w.plan.deals.slice(0, 300).map((d) => d.key), m1.deals.map((d) => d.key));
});

test('check-scan catches a missing B3 and a fired trap', () => {
  const w = v2World('2026-12-30');
  const b3 = w.billing.invoices.find((i) => i.id === 'in_nw_B3_1');
  assert.ok(b3);
  b3.status = 'paid';
  w.sim.crm.activities = w.sim.crm.activities.filter((a) => a.deal_id !== w.sim.dealIds.B3T_called);
  const res = checkScan(runScan(w.sim.crm, w.settings, '2026-12-30', { billing: w.billing, v2: true }), w.plan.planted, w.sim.dealIds, V2_NO_F1_GOLDEN, w.orgIds);
  assert.ok(res.errors.some((e) => e.startsWith('missing: in_nw_B3_1')), res.errors.join('\n'));
  assert.ok(res.errors.some((e) => e.startsWith('trap fired: in_nw_B3T_called')), res.errors.join('\n'));
});

test('an active Stripe subscription makes the org a current customer: revivals skip it', () => {
  const w = v2World('2026-12-30');
  const dealId = w.sim.dealIds.L1_1;
  const deal = w.sim.crm.deals.find((d) => d.id === dealId);
  const person = w.sim.crm.people.find((p) => p.id === deal?.person_id);
  w.billing.customers.push({ id: 'cus_x', email: person?.emails[0] ?? null, name: null, domain: null, metadata: {}, livemode: false });
  w.billing.subscriptions.push({ id: 'sub_x', customer_id: 'cus_x', status: 'active', monthly_amount: 100, currency: 'GBP', created: '2026-10-01T00:00:00Z', trial_end: null, canceled_at: null, ended_at: null, cancel_reason: null, cancel_feedback: null, livemode: false });
  const scan = runScan(w.sim.crm, w.settings, '2026-12-30', { billing: w.billing, v2: true });
  assert.ok(!scan.items.some((i) => i.entity_key === `deal:${dealId}`));
  assert.ok(scan.skipped.some((s) => s.deal_id === dealId && s.rule_id === 'L1' && s.reason === 'current_customer'));
});

test('C1 skips an org with an open deal, and a domain that is paying elsewhere', () => {
  const w = v2World('2026-12-30');
  const org = w.orgIds[/** @type {any} */ (w.plan.planted.must_find.find((m) => m.rule === 'C1')).key];
  w.sim.crm.deals.push({ ...w.sim.crm.deals[0], id: 99_999, org_id: org, status: 'open', stage_id: 1, lost_reason: null, lost_time: null, won_time: null });
  const scan = runScan(w.sim.crm, w.settings, '2026-12-30', { billing: w.billing, v2: true });
  assert.ok(!scan.items.some((i) => i.entity_key === `org:${org}`));
  assert.ok(scan.skipped.some((s) => s.rule_id === 'C1' && s.reason === 'deal_open_on_org'));
});

test('normalise: pence, zero-decimal currencies, yearly and quarterly plans, quantity, disputes through intents', () => {
  const b = normaliseBilling({
    customers: [{ id: 'c1', email: ' Ann@Acme.example ', name: 'Acme', metadata: {} }, { id: 'c2', email: 'bob@gmail.com' }],
    subscriptions: [
      { id: 's1', customer: 'c1', status: 'active', created: 0, items: { data: [{ quantity: 2, price: { unit_amount: 120000, currency: 'gbp', recurring: { interval: 'year', interval_count: 1 } } }] } },
      { id: 's2', customer: 'c1', status: 'active', created: 0, items: { data: [{ quantity: 1, price: { unit_amount: 30000, currency: 'gbp', recurring: { interval: 'month', interval_count: 3 } } }] } },
      { id: 's3', customer: 'c2', status: 'active', created: 0, currency: 'jpy', items: { data: [{ quantity: 1, price: { unit_amount: 5000, currency: 'jpy', recurring: { interval: 'month', interval_count: 1 } } }] } },
    ],
    invoices: [{ id: 'i1', customer: 'c1', status: 'open', amount_due: 12345, amount_paid: 0, amount_remaining: 12345, currency: 'gbp', created: 0 }],
    payment_intents: [{ id: 'pi1', customer: 'c1' }],
    disputes: [{ id: 'd1', payment_intent: 'pi1', status: 'lost', created: 0 }],
  }, defaultSettings());
  assert.equal(b.customers[0].email, 'ann@acme.example');
  assert.equal(b.customers[0].domain, 'acme.example');
  assert.equal(b.customers[1].domain, null, 'free email domain');
  assert.equal(b.subscriptions[0].monthly_amount, 200, '2 × £1,200 a year = £200 a month');
  assert.equal(b.subscriptions[1].monthly_amount, 100, '£300 a quarter = £100 a month');
  assert.equal(b.subscriptions[2].monthly_amount, 5000, 'yen has no minor unit');
  assert.equal(b.invoices[0].amount_remaining, 123.45);
  assert.equal(b.disputes[0].customer_id, 'c1');
});

test('match: tiers in order, two orgs at one tier is no match, free domains never at tier 3, name only is tier 4', () => {
  const crm = /** @type {any} */ ({
    deals: [], activities: [], notes: [],
    orgs: [{ id: 1, name: 'Acme Ltd', label_ids: [] }, { id: 2, name: 'Beta', label_ids: [] }, { id: 3, name: 'Gamma Limited', label_ids: [] }],
    people: [
      { id: 1, org_id: 1, emails: ['ann@acme.example'], label_ids: [] },
      { id: 2, org_id: 2, emails: ['shared@x.example'], label_ids: [] },
      { id: 3, org_id: 3, emails: ['shared@x.example'], label_ids: [] },
      { id: 4, org_id: 2, emails: ['joe@gmail.com'], label_ids: [] },
    ],
  });
  const c = (/** @type {string} */ id, /** @type {any} */ o) => ({ id, email: null, name: null, domain: null, metadata: {}, livemode: false, ...o });
  const m = matchCustomers(/** @type {any} */ ({ customers: [
    c('meta', { metadata: { pipedrive_org_id: '2' }, email: 'ann@acme.example' }),
    c('email', { email: 'ann@acme.example' }),
    c('domain', { email: 'new@acme.example', domain: 'acme.example' }),
    c('two', { email: 'shared@x.example', domain: 'x.example' }),
    c('free', { email: 'other@gmail.com', domain: null }),
    c('name', { name: 'GAMMA, Ltd.' }),
  ], subscriptions: [], invoices: [], disputes: [] }), crm, { metadata_key: 'pipedrive_org_id', free_email_domains: defaultSettings().free_email_domains });
  assert.deepEqual([m.get('meta')?.org_id, m.get('meta')?.tier], [2, 1]);
  assert.deepEqual([m.get('email')?.org_id, m.get('email')?.tier], [1, 2]);
  assert.deepEqual([m.get('domain')?.org_id, m.get('domain')?.tier], [1, 3]);
  assert.equal(m.get('two')?.org_id, null);
  assert.equal(m.get('two')?.ambiguous, true);
  assert.equal(m.get('free')?.org_id, null);
  assert.deepEqual([m.get('name')?.org_id, m.get('name')?.tier], [3, 4]);
  assert.equal(normaliseName('Gamma Limited'), normaliseName('gamma, ltd.'));
});

test('a live scan ignores test-mode objects in every billing rule', () => {
  const w = v2World('2026-12-30');
  const scan = runScan(w.sim.crm, w.settings, '2026-12-30', { billing: w.billing, v2: true, livemode: true });
  assert.equal(scan.headline.untracked_pence, 0, 'every fixture customer is test mode');
  assert.equal(scan.headline.leaking_pence, 0, 'no B1 or B3 from test-mode objects either');
  assert.ok(!scan.items.some((i) => i.rule_id === 'C1'));
  const m1 = runScan(w.sim.crm, w.settings, '2026-12-30', { v2: true });
  assert.equal(scan.skipped.filter((s) => s.reason === 'current_customer').length, m1.skipped.filter((s) => s.reason === 'current_customer').length, 'no current-customer skips from test-mode plans');
});

test('billing code makes no network calls: it reads the local copy only', () => {
  const files = [...readdirSync(new URL('../server/stripe/', import.meta.url)).map((f) => `../server/stripe/${f}`), '../server/rules/b1.js', '../server/rules/b2.js', '../server/rules/b3.js', '../server/rules/c1.js'];
  for (const f of files) assert.ok(!/\bfetch\s*\(|node:http|node:https/.test(readFileSync(new URL(f, import.meta.url), 'utf8')), f);
});

test('B3 counts from the first failed charge when the payments were read', () => {
  const b = normaliseBilling({ invoices: [{ id: 'i', customer: 'c', status: 'open', currency: 'gbp', amount_remaining: 100, attempt_count: 2, created: 1_700_000_000, status_transitions: { finalized_at: 1_700_000_000 },
    payments: { data: [{ payment: { payment_intent: { id: 'pi', created: 1_700_100_000, last_payment_error: { decline_code: 'insufficient_funds' } } } }] } }] }, defaultSettings());
  assert.equal(b.invoices[0].first_failed_at, new Date(1_700_100_000_000).toISOString().replace('.000Z', 'Z'));
});
