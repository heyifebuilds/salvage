// Step 1: the seed is safe to re-run, uses only allowed routes, and starts the Q1 clock on D0.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from '../scripts/northwind/plan.js';
import { seed, emptyState, SEED_ROUTES, emailList, emailDrafts, emailDraftsMarkdown } from '../scripts/northwind/seed.js';
import { fakePipedrive } from '../scripts/northwind/fake-pipedrive.js';
import { createClient } from '../server/pipedrive/client.js';

const quiet = { save: () => {}, say: () => {}, sleep: async () => {}, sandboxDomain: 'northwind-sandbox' };
const setup = (/** @type {any} */ opts) => {
  const fake = fakePipedrive(opts);
  const client = () => createClient({ token: 't', routes: SEED_ROUTES, fetch: fake.fetch });
  return { fake, client };
};

test('re-running the seed creates nothing twice, even with no saved state', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  await seed(client(), plan, emptyState(plan), 'create', quiet);
  const counts = () => ({ orgs: fake.db.orgs.length, persons: fake.db.persons.length, deals: fake.db.deals.length, stages: fake.db.stages.length });
  const first = counts();
  // The fake already has a Qualified stage, so 4 of the 5 Northwind stages are made.
  assert.deepEqual(first, { orgs: plan.orgs.length, persons: plan.people.length, deals: 300, stages: 2 + 4 });
  await seed(client(), plan, emptyState(plan), 'create', quiet);
  assert.deepEqual(counts(), first);
});

test('state makes notes and activities idempotent too', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  const state = emptyState(plan);
  await seed(client(), plan, state, 'create', quiet);
  const notes = fake.db.notes.length;
  const acts = fake.db.activities.length;
  await seed(client(), plan, state, 'create', quiet);
  await seed(client(), plan, state, 'move-d0', quiet);
  await seed(client(), plan, state, 'move-d0', quiet);
  assert.equal(fake.db.activities.length, acts);
  assert.equal(fake.db.notes.length, notes + 2, 'the 2 after-move notes, once');
});

test('only allowed routes, never a retired v1 route, and lost deals carry reason and time', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  const state = emptyState(plan);
  const res = await seed(client(), plan, state, 'create', quiet);
  for (const c of fake.calls) assert.doesNotMatch(c, /\/api\/v1\/(deals|activities|persons|organizations|pipelines|stages)\b/);
  assert.ok(res.tokens < 6500, `about 6,000 tokens a wave, got ${res.tokens}`);
  const l2 = fake.db.deals.find((d) => d.title.startsWith('[nw:L2_SSO_1]'));
  assert.equal(l2.status, 'lost');
  assert.equal(l2.lost_reason, 'No SSO');
  assert.ok(l2.lost_time);
  const blank = fake.db.deals.find((d) => d.title.startsWith('[nw:L1T_blank_1]'));
  assert.equal('lost_reason' in blank, false);
  const note = fake.db.notes.find((n) => n.deal_id === state.ids.deals.L3_1);
  assert.match(note.add_time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});

test('move-d0 moves the 12 D0 deals into Proposal sent; move-d6 the other 2', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  const state = emptyState(plan);
  await seed(client(), plan, state, 'create', quiet);
  const proposal = state.ids.stages['Proposal sent'];
  assert.equal(fake.db.deals.filter((d) => d.stage_id === proposal).length, 0);
  await seed(client(), plan, state, 'move-d0', quiet);
  assert.equal(fake.db.deals.filter((d) => d.stage_id === proposal).length, 12);
  await seed(client(), plan, state, 'move-d6', quiet);
  assert.equal(fake.db.deals.filter((d) => d.stage_id === proposal).length, 14);
});

test('missing labels are added once, keeping the existing ones', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup({ withLabels: false });
  fake.db.personLabels.push({ id: 7, label: 'VIP' });
  const state = emptyState(plan);
  await seed(client(), plan, state, 'create', quiet);
  assert.deepEqual(fake.db.personLabels.map((l) => l.label), ['VIP', 'Do not contact']);
  assert.deepEqual(fake.db.orgLabels.map((l) => l.label), ['Customer']);
  assert.equal(state.ids.labels.person_dnc, fake.db.personLabels[1].id);
  await seed(client(), plan, emptyState(plan), 'create', quiet);
  assert.equal(fake.db.personLabels.length, 2);
  const dnc = fake.db.persons.filter((p) => p.label_ids.includes(state.ids.labels.person_dnc));
  assert.equal(dnc.length, 3);
});

test('the D-1 email list is the 6 Q1 deals', () => {
  const list = emailList(buildPlan({ scanDay: '2026-12-30' }));
  assert.equal(list.length, 6);
  assert.ok(list.every((r) => r.deal.startsWith('[nw:Q1_')));
});

test('D-1 drafts: 6 emails, each to its own deal, before the stage move; 6 of 14 proposal deals; plain copy', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const drafts = emailDrafts(plan);
  assert.equal(drafts.length, 6);
  assert.equal(new Set(drafts.map((d) => d.deal)).size, 6, 'one email per deal');
  assert.equal(new Set(drafts.map((d) => d.body.split('\n')[2])).size, 6, 'no two bodies alike');
  const emailed = plan.deals.filter((d) => d.email_d_minus_1);
  assert.ok(emailed.every((d) => d.status === 'open' && d.move?.to === 'Proposal sent' && d.move.on === 'D0'), 'emailed the day before they move to proposal');
  const proposalOnScanDay = plan.deals.filter((d) => d.status === 'open' && (d.stage === 'Proposal sent' || d.move?.to === 'Proposal sent'));
  assert.equal(proposalOnScanDay.length, 14, '6 of 14 = 43%');
  for (const d of drafts) {
    assert.match(d.to, /^[^<>]+ <[^@<>\s]+@[a-z0-9-]+\.example>$/);
    assert.match(d.body, /\n\nBest wishes,\nNorthwind Ledger$/, 'signed by the company, whoever sends it');
    assert.ok(!/[\u2014\u2013]/.test(d.body + d.subject), 'no em or en dashes');
    assert.ok(!/£|\bprice\b|discount/i.test(d.body), 'no money');
    assert.ok(!/\[nw:/.test(d.body + d.subject), 'no plant keys in what a person reads');
    assert.equal(d.deal_url, null, 'no link before the create phase');
  }
  // After the create phase: each draft links to its own deal in the sandbox.
  const { client } = setup();
  const state = emptyState(plan);
  await seed(client(), plan, state, 'create', quiet);
  const linked = emailDrafts(plan, state);
  assert.ok(linked.every((d, i) => d.deal_url === `https://northwind-sandbox.pipedrive.com/deal/${state.ids.deals[emailed[i].key]}`));
  const md = emailDraftsMarkdown(plan, state);
  assert.match(md, /Send these on 2026-12-14, the day before D0 \(2026-12-15\)/);
  assert.match(md, /Default email sharing to \*\*Shared\*\*/);
  assert.ok(!/[\u2014\u2013]/.test(md));
});

test('a re-run after a crash, with the state file lost, adds no note or activity twice', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  await seed(client(), plan, emptyState(plan), 'create', quiet);
  const lost = emptyState(plan);
  await seed(client(), plan, lost, 'create', quiet);
  await seed(client(), plan, lost, 'move-d0', quiet);
  const notes = fake.db.notes.length;
  const acts = fake.db.activities.length;
  const again = emptyState(plan);
  await seed(client(), plan, again, 'create', quiet);
  await seed(client(), plan, again, 'move-d0', quiet);
  assert.equal(fake.db.notes.length, notes);
  assert.equal(fake.db.activities.length, acts);
  assert.equal(notes, plan.notes.length);
  assert.equal(acts, plan.activities.length);
});

test('the seed refuses a token that is not the sandbox, before any write', async () => {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  const { fake, client } = setup();
  await assert.rejects(seed(client(), plan, emptyState(plan), 'create', { ...quiet, sandboxDomain: 'acme-real-company' }), { code: 'not_the_sandbox' });
  await assert.rejects(seed(client(), plan, emptyState(plan), 'create', { ...quiet, sandboxDomain: '' }), { code: 'no_sandbox_domain' });
  assert.ok(fake.calls.every((c) => c.startsWith('GET ')), 'nothing written');
  for (const phase of /** @type {const} */ (['move-d0', 'move-d6'])) {
    const state = { ...emptyState(plan), phases_done: ['create'] };
    await assert.rejects(seed(client(), plan, state, phase, { ...quiet, sandboxDomain: 'acme-real-company' }), { code: 'not_the_sandbox' });
  }
  assert.ok(fake.calls.every((c) => c.startsWith('GET ')), 'still nothing written');
});
