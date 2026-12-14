// The M1 golden scan, offline: Northwind as it will look on scan day gives £154,500 from 42,
// every trap passes, Sift passes. Checked on several scan days so month edges are covered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan, simulate } from '../scripts/northwind/plan.js';
import { runScan } from '../server/scan.js';
import { checkScan, M1_GOLDEN } from '../scripts/check-scan-lib.js';

for (const scanDay of ['2026-12-30', '2027-01-02', '2027-03-31', '2027-06-15', '2027-10-31']) {
  test(`Northwind M1 golden on scan day ${scanDay}`, () => {
    const plan = buildPlan({ scanDay });
    const sim = simulate(plan);
    const scan = runScan(sim.crm, sim.settings, scanDay);
    const res = checkScan(scan, plan.planted, sim.dealIds, M1_GOLDEN);
    assert.deepEqual(res.errors, []);
    assert.equal(scan.email_coverage.open, 14);
    assert.equal(scan.email_coverage.with_email, 6);
    assert.equal(scan.headline.flagged_count, 0);
  });
}

test('the plan has 300 deals: 120 won, 120 lost, 60 open', () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const count = (/** @type {string} */ s) => plan.deals.filter((d) => d.status === s).length;
  assert.deepEqual([plan.deals.length, count('won'), count('lost'), count('open')], [300, 120, 120, 60]);
  assert.equal(new Set(plan.deals.map((d) => d.key)).size, 300);
});

test('check-scan fails on a missing finding and an extra one', () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const sim = simulate(plan);
  sim.crm.deals.find((d) => d.id === sim.dealIds.Q1_1).stage_change_time = '2026-12-29T10:00:00Z';
  sim.crm.deals.find((d) => d.id === sim.dealIds.L1T_2m_1).lost_time = '2026-07-01T10:00:00Z';
  const res = checkScan(runScan(sim.crm, sim.settings, '2026-12-30'), plan.planted, sim.dealIds, M1_GOLDEN);
  assert.ok(res.errors.some((e) => e.startsWith('missing: Q1_1')));
  assert.ok(res.errors.some((e) => e.startsWith('trap fired: L1T_2m_1')));
});

test('the changelog has 24 dated items with SSO, Xero sync and Public API on their ship dates', async () => {
  const { changelogMarkdown } = await import('../scripts/northwind/changelog.js');
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const md = changelogMarkdown(plan);
  const heads = md.split('\n').filter((l) => l.startsWith('## ['));
  assert.equal(heads.length, 24);
  for (const f of plan.features) {
    const i = md.split('\n').findIndex((l) => l.startsWith('- ') && l.includes(f.name));
    assert.ok(md.split('\n')[i - 2].endsWith(f.shipped_on), `${f.name} ships ${f.shipped_on}`);
  }
});
