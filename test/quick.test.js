// Quick mode: deals passed in by Claude from any CRM's own connector, scanned with the same rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickScan, quickCrm, QUICK_MAX_DEALS } from '../server/quick/scan.js';

const NOW = '2026-12-18T10:00:00Z';

/** @returns {import('../server/quick/scan.js').QuickInput} */
const input = () => ({
  crm: 'HubSpot',
  deals: [
    // Stalled: in Proposal for 40 days, nothing since.
    { id: 'hs-101', title: 'Acme renewal', status: 'open', value: 12000, currency: 'GBP', stage: 'Proposal sent', stage_entered_at: '2026-11-08T09:00:00Z', created_at: '2026-10-01T09:00:00Z', last_activity_at: '2026-11-05T09:00:00Z', company: 'Acme', owner: 'Sam', url: 'https://app.hubspot.com/contacts/1/deal/101' },
    // Proposal, but a call last week: not stalled.
    { id: 'hs-102', title: 'Bolt pilot', status: 'open', value: 8000, currency: 'GBP', stage: 'Proposal sent', stage_entered_at: '2026-11-01T09:00:00Z', created_at: '2026-10-01T09:00:00Z', last_activity_at: '2026-12-11T09:00:00Z', company: 'Bolt', owner: 'Sam' },
    // Early stage: not a waiting stage, never Q1.
    { id: 'hs-103', title: 'Cobalt intro', status: 'open', value: 5000, currency: 'GBP', stage: 'Discovery', stage_entered_at: '2026-09-01T09:00:00Z', created_at: '2026-09-01T09:00:00Z', company: 'Cobalt', owner: 'Jo' },
    // Lost on budget 6 months ago: L1.
    { id: 'hs-104', title: 'Delta platform', status: 'lost', value: 20000, currency: 'GBP', stage: 'Negotiation', created_at: '2026-03-01T09:00:00Z', lost_at: '2026-06-10T09:00:00Z', lost_reason: 'No budget this year', company: 'Delta', owner: 'Jo' },
    // Lost on budget, but Bolt has an open deal: skipped.
    { id: 'hs-105', title: 'Bolt first try', status: 'lost', value: 9000, currency: 'GBP', created_at: '2026-01-01T09:00:00Z', lost_at: '2026-05-01T09:00:00Z', lost_reason: 'Budget', company: 'bolt', owner: 'Sam' },
    // Lost with "come back in March": L3.
    { id: 'hs-106', title: 'Echo seats', status: 'lost', value: 6000, currency: 'GBP', created_at: '2025-11-01T09:00:00Z', lost_at: '2026-01-15T09:00:00Z', lost_reason: 'Other', company: 'Echo', owner: 'Jo', notes: [{ text: 'They asked us to come back in March 2026.', at: '2026-01-15T09:00:00Z' }] },
    // Euro deal, stalled: listed, not counted.
    { id: 'hs-107', title: 'Fjord', status: 'open', value: 7000, currency: 'EUR', stage: 'Contract', stage_entered_at: '2026-10-01T09:00:00Z', created_at: '2026-09-01T09:00:00Z', company: 'Fjord', owner: 'Jo' },
    // Won.
    { id: 'hs-108', title: 'Gala', status: 'won', value: 3000, currency: 'GBP', created_at: '2026-01-01T09:00:00Z', won_at: '2026-02-01T09:00:00Z', company: 'Gala', owner: 'Sam' },
  ],
});

test('quick scan finds stalled and lost deals with the full-mode rules', () => {
  const r = quickScan(input(), { now: NOW });
  const by = Object.fromEntries(r.rows.map((x) => [x.crm_id, x]));
  assert.equal(r.mode, 'quick');
  assert.equal(r.currency, 'GBP');
  assert.deepEqual(r.read, { deals: 8, open: 4, lost: 3, won: 1 });
  assert.equal(by['hs-101'].rule_id, 'Q1');
  assert.equal(by['hs-101'].counted, true);
  assert.equal(by['hs-101'].crm_url, 'https://app.hubspot.com/contacts/1/deal/101');
  assert.equal(by['hs-104'].rule_id, 'L1');
  assert.equal(by['hs-106'].rule_id, 'L3');
  assert.equal(by['hs-107'].counted, false, 'other currency is listed, not counted');
  assert.equal(by['hs-107'].listed, 'no_fx_rate');
  for (const id of ['hs-102', 'hs-103', 'hs-105', 'hs-108']) assert.equal(by[id], undefined, `${id} should not fire`);
  // 12,000 + 20,000 + 6,000
  assert.equal(r.headline.stalled_or_lost_pence, 3_800_000);
  assert.equal(r.headline.counted_findings, 3);
});

test('same deals in, same answer out', () => {
  assert.deepEqual(quickScan(input(), { now: NOW }), quickScan(input(), { now: NOW }));
});

test('named waiting stages replace the guess', () => {
  const r = quickScan({ ...input(), waiting_stages: ['Discovery'] }, { now: NOW });
  const ids = r.rows.filter((x) => x.rule_id === 'Q1').map((x) => x.crm_id);
  assert.deepEqual(ids, ['hs-103']);
});

test('says what quick mode could not see', () => {
  const i = input();
  i.deals = i.deals.map((d) => ({ ...d, stage: d.stage ? 'Stage A' : d.stage, stage_entered_at: null }));
  const r = quickScan(i, { now: NOW });
  assert.ok(r.quick_mode_could_not_see.some((l) => l.includes('stalled proposals were not checked')));
  assert.ok(r.quick_mode_could_not_see.some((l) => l.includes('no stage date')));
  assert.match(r.full_mode, /read-only key/);
});

test('ids are the CRM\'s own; bad dates and links are dropped, not guessed', () => {
  const m = quickCrm({ crm: 'Attio', deals: [{ id: 'a', status: 'open', created_at: 'not a date', last_activity_at: 'soon', url: 'javascript:alert(1)' }] }, { now: NOW });
  assert.equal(m.crm.deals[0].add_time, NOW);
  assert.equal(m.crm.activities.length, 0);
  assert.equal(m.refs.get(1)?.url, null);
  assert.equal(m.refs.get(1)?.crm_id, 'a');
});

test('caps the number of deals', () => {
  const deals = Array.from({ length: QUICK_MAX_DEALS + 5 }, (_, n) => ({ id: String(n), status: /** @type {const} */ ('open'), created_at: NOW }));
  const r = quickScan({ crm: 'Close', deals }, { now: NOW });
  assert.equal(r.read.deals, QUICK_MAX_DEALS);
  assert.ok(r.quick_mode_could_not_see[0].startsWith('5 deals over'));
});

test('the team\'s own rules change what counts', () => {
  // Stalled after 60 days: Acme (40 days) no longer counts.
  const slow = quickScan({ ...input(), rules: { stalled_after_days: 60 } }, { now: NOW });
  assert.equal(slow.rows.find((x) => x.crm_id === 'hs-101'), undefined);
  assert.equal(slow.rules_used.stalled_after_days, 60);
  assert.equal(slow.rules_used.own, true);
  // "Other" means timing for this team: still L3 wins on Echo, but the group is theirs.
  const own = quickScan({ ...input(), rules: { lost_reason_groups: { other: 'timing' } } }, { now: NOW });
  assert.equal(own.rules_used.lost_reason_groups.find((g) => g.reason.untrusted_text === 'Other')?.group, 'timing');
  // Lost 7 to 12 months only: Delta (6 months) drops out.
  const late = quickScan({ ...input(), rules: { lost_revisit_from_months: 7 } }, { now: NOW });
  assert.equal(late.rows.find((x) => x.crm_id === 'hs-104'), undefined);
});

test('rules outside the limits are refused, not bent', () => {
  assert.throws(() => quickScan({ ...input(), rules: { stalled_after_days: 0 } }, { now: NOW }), /quiet_days must be a whole number from 3 to 90/);
  assert.throws(() => quickScan({ ...input(), rules: { lost_revisit_from_months: 12, lost_revisit_to_months: 6 } }, { now: NOW }), /lost_min_months must be under lost_max_months/);
});
