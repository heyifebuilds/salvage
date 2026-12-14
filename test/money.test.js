// The £ number: no double count, one org one revival, no-value and missing-rate items, Sift.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runScan } from '../server/scan.js';
import { defaultSettings } from '../server/settings/schema.js';
import { deal, note } from './helpers.js';

const settings = {
  ...defaultSettings(),
  lost_reasons: { map: { 'No SSO': 'feature', Timing: 'timing' } },
  features: [{ name: 'SSO', aliases: ['sso'], shipped_on: '2026-06-10' }],
};

/** @param {any[]} deals @param {any[]} [notes] */
const crm = (deals, notes = []) => {
  const ds = deals.map(deal);
  return {
    deals: ds,
    notes: notes.map(note),
    activities: [],
    people: ds.map((d) => ({ id: d.person_id, org_id: d.org_id, emails: [`p${d.person_id}@org${d.org_id}.example`], label_ids: [] })),
    orgs: [...new Set(ds.map((d) => d.org_id))].map((id) => ({ id, label_ids: [] })),
  };
};

test('a deal hitting L2 and L3 counts once, under L2', () => {
  const r = runScan(crm([{ id: 1, status: 'lost', lost_reason: 'No SSO', lost_time: '2026-03-01T10:00:00Z', value: 9000 }],
    [{ id: 1, deal_id: 1, content: 'Come back in October.', add_time: '2026-03-20T10:00:00Z' }]), settings, '2026-12-14');
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].rule_id, 'L2');
  assert.deepEqual(r.items[0].also_matched, ['L3']);
  assert.equal(r.headline.total_pence, 900_000);
  assert.ok(r.sift.passed, r.sift.failures.join('; '));
});

test('one org, one revival: the smaller deal is listed at £0', () => {
  const r = runScan(crm([
    { id: 1, org_id: 50, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 1000 },
    { id: 2, org_id: 50, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 600 },
  ]), settings, '2026-12-14');
  assert.equal(r.headline.total_pence, 100_000);
  const small = r.items.find((i) => i.entity_key === 'deal:2');
  assert.equal(small?.value_pence, 0);
  assert.equal(small?.listed_reason, 'smaller_deal_on_org');
  assert.equal(r.headline.counted_findings, 1);
});

test('no value is listed at £0; a currency with no rate is left out and named', () => {
  const r = runScan(crm([
    { id: 1, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 0 },
    { id: 2, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 5000, currency: 'USD' },
  ]), settings, '2026-12-14');
  assert.equal(r.headline.total_pence, 0);
  assert.equal(r.items.find((i) => i.entity_key === 'deal:1')?.listed_reason, 'no_value');
  assert.deepEqual(r.missing_rates, [{ entity_key: 'deal:2', currency: 'USD' }]);
});

test('a USD deal with a rate converts to the penny', () => {
  const r = runScan(crm([{ id: 1, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 1234.56, currency: 'USD' }]),
    { ...settings, fx_rates: { USD: 0.79 } }, '2026-12-14');
  assert.equal(r.headline.total_pence, Math.round(123456 * 0.79));
});

test('same input, same output', () => {
  const data = crm([
    { id: 1, status: 'lost', lost_reason: 'No SSO', lost_time: '2026-03-01T10:00:00Z', value: 9000 },
    { id: 2, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value: 1000 },
  ]);
  assert.deepEqual(runScan(data, settings, '2026-12-14'), runScan(structuredClone(data), settings, '2026-12-14'));
});

test('Sift fails when an item links to a record that is not there', async () => {
  const { siftScan } = await import('../server/money/sift.js');
  const r = runScan(crm([{ id: 1, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z' }]), settings, '2026-12-14');
  const res = siftScan(r, new Set());
  assert.equal(res.passed, false);
  assert.match(res.failures[0], /missing deal 1/);
});
