// Pipeline review: stalled deals, what changed, the CRM check, lost reasons and board numbers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deal, activity, note } from './helpers.js';
import { stalledDeals, changesSince, crmCheck, lostReasons, boardNumbers, boardCsv, reviewDials, vagueReason, blankReason, REVIEW_DEFAULTS } from '../server/review/review.js';

const AS_OF = '2026-12-14';
const stages = [
  { id: 1, name: 'Qualified', order_nr: 1, pipeline_id: 1 },
  { id: 2, name: 'Proposal', order_nr: 2, pipeline_id: 1 },
  { id: 3, name: 'Negotiation', order_nr: 3, pipeline_id: 1 },
];
const owners = new Map([[1, 'Priya'], [2, 'Leo']]);
/** @param {any} crm @param {any} [more] */
const inp = (crm, more = {}) => ({ crm: { activities: [], notes: [], people: [], orgs: [], ...crm }, asOf: AS_OF, timeZone: 'Europe/London', currency: 'GBP', stages, owners, ...more });

test('stalled: each deal names the rules that fired and the numbers behind them', () => {
  const crm = {
    deals: [
      // close date passed and nothing logged for 40 days
      deal({ id: 1, value: 5000, expected_close_date: '2026-12-01', stage_change_time: '2026-11-20T10:00:00Z', add_time: '2026-10-01T10:00:00Z' }),
      // busy deal: touched yesterday, close date ahead, fresh stage
      deal({ id: 2, value: 9000, expected_close_date: '2027-01-30', stage_change_time: '2026-12-10T10:00:00Z', add_time: '2026-12-01T10:00:00Z' }),
      // in one stage for 80 days, though touched last week
      deal({ id: 3, owner_id: 2, value: 3000, stage_change_time: '2026-09-25T10:00:00Z', add_time: '2026-09-01T10:00:00Z' }),
      // lost and won deals are never stalled
      deal({ id: 4, status: 'lost', lost_time: '2026-11-01T10:00:00Z', add_time: '2026-06-01T10:00:00Z' }),
    ],
    activities: [
      activity({ id: 1, deal_id: 1, marked_as_done_time: '2026-11-04T10:00:00Z' }),
      activity({ id: 2, deal_id: 2, marked_as_done_time: '2026-12-13T10:00:00Z' }),
      activity({ id: 3, deal_id: 3, marked_as_done_time: '2026-12-08T10:00:00Z' }),
      activity({ id: 4, deal_id: 2, done: false, due_date: '2026-12-20' }),
    ],
  };
  const r = stalledDeals(inp(crm));
  assert.deepEqual(r.rows.map((x) => x.deal_id), [1, 3]);
  const one = r.rows[0];
  assert.deepEqual(one.reasons.map((x) => x.rule), ['close_date_passed', 'no_activity', 'no_next_step']);
  assert.deepEqual(one.reasons[0].numbers, { close_date: '2026-12-01', days_overdue: 13 });
  assert.equal(one.reasons[1].numbers.days, 40);
  assert.deepEqual(r.rows[1].reasons.map((x) => x.rule), ['long_in_stage', 'no_next_step']);
  assert.equal(r.rows[1].reasons[0].numbers.days, 80);
  assert.equal(r.rules.stage_limit_days, REVIEW_DEFAULTS.stage_days); // too few won deals: the fixed limit
  assert.equal(r.value, 8000);
  assert.deepEqual(r.owners.map((o) => [o.owner, o.count, o.value]), [['Priya', 1, 5000], ['Leo', 1, 3000]]);
  assert.equal(r.open.value, 17000);
});

test('stalled: a missing next step alone never lists a deal, and is not claimed when the CRM has no tasks', () => {
  const crm = { deals: [deal({ id: 1, stage_change_time: '2026-12-10T10:00:00Z', add_time: '2026-12-01T10:00:00Z' })], activities: [activity({ id: 1, deal_id: 1, marked_as_done_time: '2026-12-12T10:00:00Z' })] };
  assert.equal(stalledDeals(inp(crm)).count, 0);
  const old = { deals: [deal({ id: 1, add_time: '2026-11-01T10:00:00Z', stage_change_time: '2026-11-20T10:00:00Z' })] };
  const r = stalledDeals(inp(old));
  assert.deepEqual(r.rows[0].reasons.map((x) => x.rule), ['no_activity']);
  assert.equal(r.rules.next_step_known, false);
});

test('stalled: the stage limit comes from the team\'s own pace once it has 5 won deals', () => {
  const won = [1, 2, 3, 4, 5].map((i) => deal({ id: 10 + i, status: 'won', add_time: '2026-06-01T10:00:00Z', won_time: `2026-06-${String(10 + i * 2).padStart(2, '0')}T10:00:00Z` }));
  // cycles 11, 13, 15, 17, 19 days: middle 15, so the limit is 30
  const crm = { deals: [...won, deal({ id: 1, stage_change_time: '2026-11-10T10:00:00Z', add_time: '2026-11-01T10:00:00Z' })], activities: [activity({ id: 1, deal_id: 1, marked_as_done_time: '2026-12-12T10:00:00Z' })] };
  const r = stalledDeals(inp(crm));
  assert.equal(r.rules.stage_limit_days, 30);
  assert.match(r.rules.stage_limit_from, /2x the usual 15 days to win, from 5 won deals/);
  assert.deepEqual(r.rows.map((x) => x.deal_id), [1]);
});

test('stalled: another currency is listed but not summed', () => {
  const crm = { deals: [deal({ id: 1, value: 5000, add_time: '2026-09-01T10:00:00Z' }), deal({ id: 2, value: 7000, currency: 'USD', add_time: '2026-09-01T10:00:00Z' })] };
  const r = stalledDeals(inp(crm));
  assert.equal(r.count, 2);
  assert.equal(r.value, 5000);
  assert.equal(r.other_currency, 1);
  assert.equal(r.rows.find((x) => x.deal_id === 2)?.counted, false);
});

test('changes: from the records alone, without any copy', () => {
  const crm = {
    deals: [
      deal({ id: 1, add_time: '2026-12-10T10:00:00Z', value: 2000 }),
      deal({ id: 2, status: 'won', won_time: '2026-12-09T10:00:00Z', add_time: '2026-10-01T10:00:00Z', value: 4000 }),
      deal({ id: 3, status: 'lost', lost_time: '2026-12-12T10:00:00Z', add_time: '2026-10-01T10:00:00Z', value: 1500 }),
      deal({ id: 4, stage_change_time: '2026-12-11T10:00:00Z', add_time: '2026-10-01T10:00:00Z' }),
      deal({ id: 5, expected_close_date: '2026-12-10', add_time: '2026-10-01T10:00:00Z' }),
      deal({ id: 6, status: 'won', won_time: '2026-11-01T10:00:00Z', add_time: '2026-10-01T10:00:00Z' }), // before the window
    ],
  };
  const r = changesSince(inp(crm), '2026-12-07');
  assert.equal(r.basis, 'records');
  assert.deepEqual(r.new_deals.deals.map((d) => d.deal_id), [1]);
  assert.deepEqual([r.won.count, r.won.value], [1, 4000]);
  assert.deepEqual(r.lost.deals.map((d) => d.deal_id), [3]);
  assert.deepEqual(r.stage_changed.deals.map((d) => d.deal_id), [4]);
  assert.deepEqual(r.close_date_passed.deals.map((d) => d.deal_id), [5]);
  assert.equal(r.from_copy, null);
});

test('changes: with copies, slips, pull-ins, stage moves both ways, value and owner changes', () => {
  const crm = {
    deals: [
      deal({ id: 1, expected_close_date: '2027-01-31', stage_id: 2, value: 5000 }),
      deal({ id: 2, expected_close_date: '2026-12-20', stage_id: 3, value: 8000 }),
      deal({ id: 3, stage_id: 1, value: 3000, owner_id: 2 }),
    ],
  };
  const snapshots = [
    // two weeks back: deal 1 slipped once already
    { snapshot_date: '2026-11-30', deal_id: 1, status: 'open', stage_id: 2, value: 5000, expected_close_date: '2026-12-05', owner_id: 1 },
    { snapshot_date: '2026-12-07', deal_id: 1, status: 'open', stage_id: 2, value: 5000, expected_close_date: '2026-12-15', owner_id: 1 },
    { snapshot_date: '2026-12-07', deal_id: 2, status: 'open', stage_id: 2, value: 6000, expected_close_date: '2026-12-31', owner_id: 1 },
    { snapshot_date: '2026-12-07', deal_id: 3, status: 'open', stage_id: 2, value: 3000, expected_close_date: null, owner_id: 1 },
  ];
  const r = changesSince(inp(crm, { snapshots }), '2026-12-08'); // the copy before 8 Dec, from 7 Dec, is the baseline
  assert.equal(r.basis, 'copy');
  const c = r.from_copy;
  assert.equal(c.baseline, '2026-12-07');
  assert.deepEqual(c.slipped.map((x) => [x.deal_id, x.from, x.to, x.days]), [[1, '2026-12-15', '2027-01-31', 47]]);
  // 05 Dec in the first copy, 15 Dec in the next, 31 Jan now: two slips since copies began.
  assert.equal(c.slipped[0].slips, 2);
  assert.deepEqual(c.pulled_in.map((x) => x.deal_id), [2]);
  assert.deepEqual(c.stage_forward.map((x) => [x.deal_id, x.from_stage, x.to_stage]), [[2, 'Proposal', 'Negotiation']]);
  assert.deepEqual(c.stage_backward.map((x) => x.deal_id), [3]);
  assert.deepEqual([c.value_up.deals.map((x) => x.deal_id), c.value_up.change], [[2], 2000]);
  assert.deepEqual(c.owner_changed.map((x) => [x.deal_id, x.from_owner, x.to_owner]), [[3, 'Priya', 'Leo']]);
  assert.equal(r.first_copy, '2026-11-30');
});

test('changes: a copy after the start day is not used as the baseline', () => {
  const crm = { deals: [deal({ id: 1, expected_close_date: '2027-01-31' })] };
  const snapshots = [{ snapshot_date: '2026-12-10', deal_id: 1, status: 'open', stage_id: 1, value: 1000, expected_close_date: '2026-12-15', owner_id: 1 }];
  const r = changesSince(inp(crm, { snapshots }), '2026-12-07');
  assert.equal(r.basis, 'records');
  assert.equal(r.first_copy, '2026-12-10');
});

test('CRM check: counts, shares and the deals behind each, per owner', () => {
  const crm = {
    deals: [
      deal({ id: 1, value: null, expected_close_date: null, add_time: '2026-12-10T10:00:00Z' }),
      deal({ id: 2, value: 4000, expected_close_date: '2026-12-01', owner_id: null, add_time: '2026-12-10T10:00:00Z' }),
      deal({ id: 3, value: 4000, expected_close_date: '2027-02-01', owner_id: 2, add_time: '2026-08-01T10:00:00Z' }),
      deal({ id: 4, status: 'lost', lost_time: '2026-10-01T10:00:00Z', lost_reason: 'Lost interest' }),
      deal({ id: 5, status: 'lost', lost_time: '2026-10-01T10:00:00Z', lost_reason: '' }),
      deal({ id: 6, status: 'lost', lost_time: '2026-10-01T10:00:00Z', lost_reason: 'Went with a competitor' }),
      deal({ id: 7, status: 'lost', lost_time: '2025-01-01T10:00:00Z', lost_reason: '' }), // over a year: not checked
    ],
    activities: [activity({ id: 1, deal_id: 3, done: false, due_date: '2026-12-20' })],
  };
  const r = crmCheck(inp(crm));
  const by = Object.fromEntries(r.checks.map((c) => [c.key, c]));
  assert.deepEqual(by.no_close_date.deals.map((d) => d.deal_id), [1]);
  assert.deepEqual([by.close_date_passed.count, by.close_date_passed.of], [1, 3]);
  assert.deepEqual(by.no_value.deals.map((d) => d.deal_id), [1]);
  assert.deepEqual(by.no_owner.deals.map((d) => d.deal_id), [2]);
  assert.deepEqual(by.no_activity.deals.map((d) => d.deal_id), [3]);
  assert.deepEqual(by.no_next_step.deals.map((d) => d.deal_id), [1, 2]);
  assert.deepEqual([by.lost_reason_blank.count, by.lost_reason_blank.of], [1, 3]);
  assert.deepEqual(by.lost_reason_vague.deals.map((d) => d.deal_id), [4]);
  assert.equal(r.owners.find((o) => o.owner === 'Priya')?.gaps.no_value, 1);
});

test('lost reasons: grouped by reason, any case and spacing, blank and vague marked', () => {
  const crm = {
    deals: [
      deal({ id: 1, status: 'lost', lost_time: '2026-06-01T10:00:00Z', lost_reason: 'Budget', value: 4000 }),
      deal({ id: 2, status: 'lost', lost_time: '2026-03-01T10:00:00Z', lost_reason: ' budget ', value: 6000 }),
      deal({ id: 3, status: 'lost', lost_time: '2026-09-01T10:00:00Z', lost_reason: 'Other', value: 500 }),
      deal({ id: 4, status: 'lost', lost_time: '2026-09-01T10:00:00Z', lost_reason: null, value: 700 }),
      deal({ id: 5, status: 'lost', lost_time: '2023-09-01T10:00:00Z', lost_reason: 'Budget', value: 9999 }), // too old
    ],
  };
  const r = lostReasons(inp(crm));
  assert.equal(r.count, 4);
  assert.deepEqual(r.rows.map((x) => [x.reason, x.count, x.value, x.vague, x.blank]), [['Budget', 2, 10000, false, false], [null, 1, 700, false, true], ['Other', 1, 500, true, false]]);
  assert.equal(lostReasons(inp(crm), { min_value: 1000 }).count, 2);
});

test('board numbers: definitions, win rate, cycle, coverage only with a target', () => {
  const crm = {
    deals: [
      deal({ id: 1, status: 'won', add_time: '2026-10-01T10:00:00Z', won_time: '2026-11-01T10:00:00Z', value: 6000 }),
      deal({ id: 2, status: 'won', add_time: '2026-10-01T10:00:00Z', won_time: '2026-10-21T10:00:00Z', value: 4000, owner_id: 2 }),
      deal({ id: 3, status: 'lost', add_time: '2026-10-01T10:00:00Z', lost_time: '2026-11-10T10:00:00Z', value: 10000, lost_reason: 'Budget' }),
      deal({ id: 4, add_time: '2026-11-15T10:00:00Z', value: 20000, expected_close_date: '2027-01-15' }),
      deal({ id: 5, add_time: '2026-11-15T10:00:00Z', value: 5000, expected_close_date: '2027-06-15' }), // outside 90 days
    ],
  };
  const b = boardNumbers(inp(crm), { from: '2026-09-16', to: AS_OF, target: 40000 });
  const m = Object.fromEntries(b.metrics.map((x) => [x.key, x]));
  assert.equal(m.win_rate.value, 0.667);
  assert.equal(m.win_rate_by_value.value, 0.5);
  assert.equal(m.sales_cycle.value, 26); // 31 and 20 days: middle of two is their mean, rounded
  assert.deepEqual([m.open_due.value, m.open_due.count], [20000, 1]);
  assert.equal(m.coverage.value, 0.5);
  assert.deepEqual([m.pipeline_created.count, m.pipeline_created.value], [5, 45000]);
  assert.deepEqual(b.lost_reasons, [{ reason: 'Budget', count: 1, value: 10000 }]);
  assert.deepEqual(b.win_rate_by_owner.map((o) => [o.owner, o.won, o.lost]), [['Priya', 1, 1], ['Leo', 1, 0]]);
  assert.equal(boardNumbers(inp(crm), { from: '2026-09-16', to: AS_OF }).metrics.some((x) => x.key === 'coverage'), false);
});

test('board CSV: one row per deal per number, and CRM text can never run as a formula', () => {
  const crm = { deals: [deal({ id: 1, title: '=HYPERLINK("http://x","click")', status: 'won', add_time: '2026-10-01T10:00:00Z', won_time: '2026-11-01T10:00:00Z' })] };
  const b = boardNumbers(inp(crm), { from: '2026-09-16', to: AS_OF });
  const csv = boardCsv(b, { owners, url: (id) => `https://crm.example/deal/${id}` });
  const lines = csv.trim().split('\r\n');
  assert.equal(lines[0], 'metric,deal_id,deal,owner,stage,value,currency,counted,link');
  assert.ok(lines.some((l) => l.startsWith('won,1,"\'=HYPERLINK(""http://x"",""click"")",Priya')));
  assert.ok(!csv.includes(',=HYPERLINK'));
});

test('dials: limits are refused, not bent', () => {
  assert.deepEqual(reviewDials({ no_activity_days: 30 }).errors, []);
  assert.equal(reviewDials({ no_activity_days: 30 }).dials.no_activity_days, 30);
  assert.deepEqual(reviewDials({ no_activity_days: 1 }).errors, ['no_activity_days must be between 3 and 365']);
  assert.deepEqual(reviewDials(/** @type {any} */ ({ nonsense: 3 })).errors, ['nonsense is not a review setting']);
});

test('lost reason words: blank and vague', () => {
  assert.equal(blankReason('  '), true);
  assert.equal(vagueReason('Lost Interest.'), true);
  assert.equal(vagueReason('N/A'), true);
  assert.equal(vagueReason('Budget cut in Q3'), false);
});

test('notes and emails count as a touch', () => {
  const crm = { deals: [deal({ id: 1, add_time: '2026-09-01T10:00:00Z', stage_change_time: '2026-12-01T10:00:00Z', last_incoming_mail_time: '2026-12-12T10:00:00Z' }), deal({ id: 2, add_time: '2026-09-01T10:00:00Z', stage_change_time: '2026-12-01T10:00:00Z' })], notes: [note({ id: 1, deal_id: 2, add_time: '2026-12-11T10:00:00Z', content: 'x' })] };
  assert.equal(stalledDeals(inp(crm)).count, 0);
});

test('stalled: a deal still in its first stage counts from when it was created', () => {
  const crm = { deals: [deal({ id: 1, add_time: '2026-03-01T10:00:00Z', stage_change_time: null })], activities: [activity({ id: 1, deal_id: 1, marked_as_done_time: '2026-12-13T10:00:00Z' })] };
  const r = stalledDeals(inp(crm));
  assert.deepEqual(r.rows[0].reasons.map((x) => x.rule), ['long_in_stage']);
  assert.equal(r.rows[0].reasons[0].numbers.days, 288);
});

test('a deal with no created date is never new, never aged, and never crashes', () => {
  const crm = { deals: [deal({ id: 1, add_time: 'null', stage_change_time: null })] };
  assert.equal(stalledDeals(inp(crm)).count, 0);
  assert.equal(changesSince(inp(crm), '2026-12-07').new_deals.count, 0);
  assert.equal(boardNumbers(inp(crm), { from: '2026-09-01', to: AS_OF }).metrics[0].count, 0);
  assert.equal(crmCheck(inp(crm)).checks.find((x) => x.key === 'no_activity')?.count, 0);
  const q = { deals: [deal({ id: 2, add_time: '2026-12-14T08:00:00Z' })] };
  assert.equal(changesSince(inp(q, { createdUnknown: new Set([2]) }), '2026-12-07').new_deals.count, 0);
});

test('next steps are judged only on deals that said whether one is booked', () => {
  const crm = { deals: [1, 2, 3].map((id) => deal({ id, add_time: '2026-09-01T10:00:00Z', stage_change_time: '2026-12-01T10:00:00Z' })) };
  const k = crmCheck(inp(crm, { nextStepKnownFor: new Set([1]) }));
  const ns = k.checks.find((x) => x.key === 'no_next_step');
  assert.deepEqual([ns?.count, ns?.of], [1, 1]);
  const s = stalledDeals(inp(crm, { nextStepKnownFor: new Set([1]) }));
  assert.deepEqual(s.rows.map((r) => [r.deal_id, r.reasons.some((x) => x.rule === 'no_next_step')]), [[1, true], [2, false], [3, false]]);
});

test('a move to another pipeline is not called forward, and an old copy without close dates says so', () => {
  const two = [...stages, { id: 9, name: 'Other', order_nr: 1, pipeline_id: 2 }];
  const crm = { deals: [deal({ id: 1, stage_id: 9, add_time: '2026-11-01T10:00:00Z', stage_change_time: '2026-12-10T10:00:00Z', expected_close_date: '2027-01-10' })] };
  const snaps = [{ snapshot_date: '2026-12-06', deal_id: 1, status: 'open', stage_id: 2, value: 5000, expected_close_date: null, owner_id: 1 }];
  const c = changesSince(inp(crm, { stages: two, snapshots: snaps }), '2026-12-07');
  assert.equal(c.from_copy.stage_forward.length, 0);
  assert.equal(c.from_copy.stage_moved.length, 1);
  assert.equal(c.from_copy.has_close_dates, false);
});

test('board: a deal in another currency is counted once, and the CSV keeps numbers as numbers', () => {
  const crm = { deals: [deal({ id: 1, value: -5, currency: 'USD', status: 'won', add_time: '2026-10-01T10:00:00Z', won_time: '2026-11-01T10:00:00Z' })] };
  const b = boardNumbers(inp(crm), { from: '2026-09-01', to: AS_OF });
  assert.equal(b.other_currency, 1);
  assert.match(boardCsv(b), /,-5,USD,/);
});

test('lost reasons: min_value applies to the base currency only', () => {
  const crm = { deals: [deal({ id: 1, status: 'lost', value: 200000, currency: 'JPY', lost_time: '2026-10-01T10:00:00Z' }), deal({ id: 2, status: 'lost', value: 2500, lost_time: '2026-10-01T10:00:00Z' })] };
  assert.deepEqual(lostReasons(inp(crm), { min_value: 2000 }).rows.flatMap((r) => r.deals.map((d) => d.deal_id)), [2]);
});

test('changes: the since day counts, and the board horizon is exactly its days', () => {
  const crm = {
    deals: [
      deal({ id: 1, status: 'won', value: 4000, add_time: '2026-10-01T10:00:00Z', won_time: '2026-12-07T10:00:00Z' }),
      deal({ id: 2, status: 'won', value: 1000, add_time: '2026-10-01T10:00:00Z', won_time: '2026-12-06T10:00:00Z' }),
      deal({ id: 3, value: 2000, add_time: '2026-10-01T10:00:00Z', expected_close_date: '2027-03-13' }),
      deal({ id: 4, value: 3000, add_time: '2026-10-01T10:00:00Z', expected_close_date: '2027-03-14' }),
    ],
  };
  const c = changesSince(inp(crm), '2026-12-07');
  assert.deepEqual(c.won.deals.map((d) => d.deal_id), [1], 'won on the since day counts; the day before does not');
  const b = boardNumbers(inp(crm), { from: '2026-09-16', to: AS_OF });
  const due = b.metrics.find((m) => m.key === 'open_due');
  assert.deepEqual(due?.deals.map((d) => d.deal_id), [3], '90 days from 14 Dec 2026 ends on 13 Mar 2027');
  assert.match(String(due?.definition), /to 13 Mar 2027/);
});

test('owners with an id but no name read "User N" everywhere, never "No owner"', () => {
  const crm = { deals: [deal({ id: 1, owner_id: 5, add_time: '2026-09-01T10:00:00Z', stage_change_time: '2026-09-02T10:00:00Z' }), deal({ id: 2, owner_id: null, add_time: '2026-09-01T10:00:00Z', stage_change_time: '2026-09-02T10:00:00Z' })] };
  const s = stalledDeals(inp(crm));
  assert.deepEqual(new Map(s.owners.map((o) => [o.owner_id, o.owner])), new Map([[5, 'User 5'], [null, null]]));
  assert.ok(crmCheck(inp(crm)).owners.some((o) => o.owner_id === 5 && o.owner === 'User 5'));
});

test('board: the median days to win lists only the deals it was worked out from', () => {
  const crm = { deals: [
    deal({ id: 1, status: 'won', add_time: '2026-11-01T10:00:00Z', won_time: '2026-12-01T10:00:00Z' }),
    deal({ id: 2, status: 'won', add_time: '2026-11-01T10:00:00Z', won_time: '2026-12-02T10:00:00Z' }),
  ] };
  const b = boardNumbers(inp(crm, { createdUnknown: new Set([2]) }), { from: '2026-09-16', to: AS_OF });
  const cyc = b.metrics.find((m) => m.key === 'sales_cycle');
  assert.equal(cyc?.count, 1);
  assert.deepEqual(cyc?.deals.map((d) => d.deal_id), [1]);
});

test('changes: a copy taken on the since day is not the baseline, so that day\'s slips still show', () => {
  const crm = { deals: [deal({ id: 1, expected_close_date: '2026-12-20' })] };
  const snapshots = [
    { snapshot_date: '2026-12-07', deal_id: 1, status: 'open', stage_id: 1, value: 1000, expected_close_date: '2026-12-10', owner_id: 1 },
    { snapshot_date: '2026-12-08', deal_id: 1, status: 'open', stage_id: 1, value: 1000, expected_close_date: '2026-12-20', owner_id: 1 },
  ];
  const r = changesSince(inp(crm, { snapshots }), '2026-12-08');
  assert.equal(r.from_copy?.baseline, '2026-12-07');
  assert.deepEqual(r.from_copy?.slipped.map((x) => x.deal_id), [1]);
});

test('changes: with the first copy on the since day, it names the next day as the first that can compare', () => {
  const crm = { deals: [deal({ id: 1, expected_close_date: '2026-12-20' })] };
  const snapshots = [{ snapshot_date: '2026-12-10', deal_id: 1, status: 'open', stage_id: 1, value: 1000, expected_close_date: '2026-12-15', owner_id: 1 }];
  const r = changesSince(inp(crm, { snapshots }), '2026-12-10');
  assert.equal(r.from_copy, null);
  assert.equal(r.copies_from, '2026-12-11');
});

test('a blank owner name reads User N on deal rows and in the CSV, never blank or No owner', () => {
  const crm = { deals: [deal({ id: 1, owner_id: 4, status: 'won', add_time: '2026-11-01T10:00:00Z', won_time: '2026-12-01T10:00:00Z' })] };
  const csv = boardCsv(boardNumbers(inp(crm), { from: '2026-09-16', to: AS_OF }), { owners: new Map([[4, '  ']]), stages: new Map() });
  assert.match(csv, /,User 4,/);
});
