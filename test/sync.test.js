// Pipedrive connector: seed a fake sandbox on D0 and D6, sync it, scan on scan day: the golden
// number end to end. Plus resume after a kill, budget 429, and shape mismatch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlan } from '../scripts/northwind/plan.js';
import { seed, emptyState, SEED_ROUTES } from '../scripts/northwind/seed.js';
import { fakePipedrive } from '../scripts/northwind/fake-pipedrive.js';
import { createClient } from '../server/pipedrive/client.js';
import { syncPipedrive } from '../server/pipedrive/sync.js';
import { openDb } from '../server/db/engine.js';
import { migrate, loadCrm } from '../server/db/store.js';
import { northwindSettings } from '../scripts/northwind/plan.js';
import { runScan } from '../server/scan.js';
import { checkScan, M1_GOLDEN } from '../scripts/check-scan-lib.js';

const quiet = { save: () => {}, say: () => {}, sleep: async () => {}, sandboxDomain: 'northwind-sandbox' };

async function seededSandbox(scanDay = '2026-12-30') {
  const plan = buildPlan({ scanDay });
  let clock = `${plan.d0}T09:00:00Z`;
  const fake = fakePipedrive({ now: () => clock });
  const writer = createClient({ token: 't', routes: SEED_ROUTES, fetch: fake.fetch });
  const state = emptyState(plan);
  await seed(writer, plan, state, 'create', quiet);
  // Mikes' D-1 emails, through Smart Bcc: Pipedrive logs them on the 6 deals.
  for (const key of ['Q1_1', 'Q1_2', 'Q1_3', 'Q1_4', 'Q1_5', 'Q1_6']) {
    Object.assign(fake.db.deals.find((d) => d.id === state.ids.deals[key]), { email_messages_count: 1, last_outgoing_mail_time: `${plan.d0}T08:00:00Z` });
  }
  clock = `${plan.d0}T10:00:00Z`;
  await seed(writer, plan, state, 'move-d0', { ...quiet, sleep: async (ms) => { clock = new Date(Date.parse(clock) + ms).toISOString().replace('.000Z', 'Z'); } });
  const [y, m, d] = plan.d0.split('-').map(Number);
  clock = new Date(Date.UTC(y, m - 1, d + 6, 10)).toISOString().replace('.000Z', 'Z');
  await seed(writer, plan, state, 'move-d6', quiet);
  return { plan, fake, state };
}

test('seed, sync, scan: M1 golden end to end', async () => {
  const { plan, fake, state } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  const reader = createClient({ token: 't', fetch: fake.fetch });
  const before = fake.calls.length;
  const res = await syncPipedrive(reader, db);
  assert.equal(res.status, 'done');
  assert.ok(fake.calls.slice(before).every((c) => c.startsWith('GET ')), 'sync only reads');
  const settings = northwindSettings(plan, { proposalStageId: state.ids.stages['Proposal sent'], dncLabelId: /** @type {number} */ (state.ids.labels.person_dnc), customerLabelId: /** @type {number} */ (state.ids.labels.org_customer) });
  const scan = runScan(loadCrm(db), settings, plan.scan_day);
  const check = checkScan(scan, plan.planted, state.ids.deals, M1_GOLDEN);
  assert.deepEqual(check.errors, []);
  assert.ok(res.tokens < 4500, `backfill tokens ${res.tokens}`);
});

test('a sync killed mid-way resumes where it stopped, with no duplicate rows', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let n = 0;
  /** @type {typeof fetch} */
  const dying = async (u, i) => {
    if (++n === 3) return new Response(JSON.stringify({ success: false }), { status: 429, headers: { 'content-type': 'application/json' } });
    return fake.fetch(u, i);
  };
  const first = await syncPipedrive(createClient({ token: 't', fetch: dying }), db, { now: () => '2026-12-30T10:00:00Z' });
  assert.equal(first.status, 'stopped');
  assert.equal(first.error, 'budget_429');
  const before = fake.calls.length;
  const second = await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { now: () => '2026-12-31T00:05:00Z' });
  assert.equal(second.status, 'done');
  assert.equal(second.run_id, first.run_id);
  assert.doesNotMatch(fake.calls.slice(before)[0], /stages/, 'resumes at the page it stopped on, not the start');
  assert.equal(Number(db.all('SELECT count(*) AS n FROM deals')[0].n), 300);
  assert.equal(Number(db.all('SELECT count(DISTINCT id) AS n FROM deals')[0].n), 300);
});

test('a reply with the wrong shape stops the sync', async () => {
  const db = await openDb(':memory:');
  migrate(db);
  /** @type {typeof fetch} */
  const odd = async () => new Response(JSON.stringify({ success: true, data: [{ id: 'abc' }] }), { headers: { 'content-type': 'application/json' } });
  await assert.rejects(syncPipedrive(createClient({ token: 't', fetch: odd }), db), { code: 'shape_mismatch' });
});

test('a deal deleted in Pipedrive leaves the £ at the next sync', async () => {
  const { plan, fake, state } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db);
  const settings = northwindSettings(plan, { proposalStageId: state.ids.stages['Proposal sent'], dncLabelId: /** @type {number} */ (state.ids.labels.person_dnc), customerLabelId: /** @type {number} */ (state.ids.labels.org_customer) });
  const before = runScan(loadCrm(db), settings, plan.scan_day).headline.total_pence;
  const gone = state.ids.deals.L2_SSO_1;
  fake.db.deals = fake.db.deals.filter((d) => d.id !== gone);
  fake.db.notes.push({ id: 1, deal_id: 1, content: 'x', add_time: '2026-12-01 10:00:00' });
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db);
  fake.db.notes.pop();
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db);
  assert.equal(Number(db.all('SELECT is_deleted FROM deals WHERE id = ?', [gone])[0].is_deleted), 1);
  assert.equal(Number(db.all('SELECT count(*) AS n FROM notes WHERE id = 1')[0].n), 0, 'a deleted note is removed');
  assert.equal(runScan(loadCrm(db), settings, plan.scan_day).headline.total_pence, before - 1_250_000);
});

test('token spend is saved page by page', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let n = 0;
  /** @type {typeof fetch} */
  const dying = async (u, i) => (++n === 5 ? Promise.reject(Object.assign(new Error('killed'), { code: 'killed' })) : fake.fetch(u, i));
  await syncPipedrive(createClient({ token: 't', fetch: dying }), db);
  assert.ok(Number(db.all('SELECT tokens_used FROM sync_runs')[0].tokens_used) >= 20 + 5 + 10 + 10);
});

test('rate limits: backfill of 3,000 deals and 20,000 activities stays under 15% of a Lite seat, no per-deal calls', async () => {
  const fake = fakePipedrive();
  const t = '2026-01-01T10:00:00Z';
  for (let i = 1; i <= 3000; i++) fake.db.deals.push({ id: i, status: 'open', stage_id: 1, add_time: t, title: `d${i}` });
  for (let i = 1; i <= 20000; i++) fake.db.activities.push({ id: i, deal_id: (i % 3000) + 1, done: true, add_time: t, subject: 'Call' });
  for (let i = 1; i <= 6000; i++) fake.db.notes.push({ id: i, deal_id: (i % 3000) + 1, content: 'n', add_time: '2026-01-01 10:00:00' });
  for (let i = 1; i <= 4000; i++) fake.db.persons.push({ id: i, name: 'p', emails: [] });
  for (let i = 1; i <= 1500; i++) fake.db.orgs.push({ id: i, name: 'o' });
  const db = await openDb(':memory:');
  migrate(db);
  const res = await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db);
  assert.equal(res.status, 'done');
  assert.ok(res.tokens < 4500, `used ${res.tokens}`);
  assert.ok(!fake.calls.some((c) => /\/deals\/\d+/.test(c)), 'no per-deal call');
  assert.equal(Number(db.all('SELECT count(*) AS n FROM activities')[0].n), 20000);
});

test('partial visibility: a token that sees 2 of 6 sellers says so; an admin token does not', async () => {
  const { visibility, upsert } = await import('../server/db/store.js');
  const db = await openDb(':memory:');
  migrate(db);
  upsert(db, { users: [1, 2, 3, 4, 5, 6].map((id) => ({ id, active: true })) });
  const deal = (/** @type {number} */ id, /** @type {number} */ owner) => ({ id, org_id: null, person_id: null, owner_id: owner, stage_id: 1, status: /** @type {const} */ ('open'), value: 1, currency: 'GBP', lost_reason: null, lost_time: null, won_time: null, stage_change_time: null, add_time: '2026-01-01T10:00:00Z' });
  upsert(db, { deals: [deal(1, 1), deal(2, 2)] });
  assert.deepEqual(visibility(db), { sellers_total: 6, sellers_seen: 2, partial: true });
  upsert(db, { deals: [3, 4, 5, 6].map((o) => deal(10 + o, o)) });
  assert.equal(visibility(db).partial, false);
});

test('a burst 429 waits and retries the page; the sync finishes', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let n = 0;
  /** @type {typeof fetch} */
  const bursty = async (u, i) => (++n === 4 ? new Response(JSON.stringify({ success: false }), { status: 429, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' } }) : fake.fetch(u, i));
  const res = await syncPipedrive(createClient({ token: 't', fetch: bursty }), db, { sleep: async () => {} });
  assert.equal(res.status, 'done');
});

test('our own cap stops the sync before the account budget, and it resumes the next day', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let clock = '2026-12-20T09:00:00Z';
  const first = await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { tokenCap: 40, now: () => clock });
  assert.equal(first.status, 'stopped');
  assert.equal(first.error, 'own_cap');
  clock = '2026-12-21T09:00:00Z';
  const calls = fake.calls.length;
  const second = await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { now: () => clock });
  assert.equal(second.status, 'done');
  assert.ok(fake.calls.slice(calls).filter((c) => c === 'GET /api/v2/deals').length >= 1, 'deals read again after a run that spanned days');
});

test('a deal deleted while a sync was paused leaves the £ when the run finishes', async () => {
  const { fake, state } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let clock = '2026-12-20T09:00:00Z';
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { tokenCap: 60, now: () => clock });
  const gone = state.ids.deals.L1_3;
  fake.db.deals = fake.db.deals.filter((d) => d.id !== gone);
  clock = '2026-12-21T09:00:00Z';
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { now: () => clock });
  assert.equal(Number(db.all('SELECT is_deleted FROM deals WHERE id = ?', [gone])[0].is_deleted), 1);
});

test('a long backfill spends its cap each day and finishes on a later day', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  const days = ['2026-12-20', '2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'];
  let res;
  for (const day of days) {
    res = await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { tokenCap: 30, now: () => `${day}T09:00:00Z` });
    if (res.status === 'done') break;
    assert.equal(res.error, 'own_cap');
  }
  assert.equal(res?.status, 'done');
  for (const r of db.all('SELECT day, tokens FROM sync_spend')) assert.ok(Number(r.tokens) <= 30 + 20, `${r.day} spent ${r.tokens}`);
});

test('persons ask for marketing_status only when the account has Campaigns', async () => {
  for (const campaigns of [false, true]) {
    const fake = fakePipedrive();
    /** @type {string[]} */ const urls = [];
    const db = await openDb(':memory:');
    migrate(db);
    await syncPipedrive(createClient({ token: 't', fetch: async (u, i) => { urls.push(String(u)); return fake.fetch(u, i); } }), db, { campaigns });
    const persons = urls.find((u) => u.includes('/api/v2/persons'));
    assert.equal(persons?.includes('include_fields=marketing_status'), campaigns);
  }
});

test('our own cap counts the next call: never over the cap', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { tokenCap: 44, now: () => '2026-12-20T09:00:00Z' });
  assert.ok(Number(db.all('SELECT tokens FROM sync_spend')[0].tokens) <= 44);
});

test('spend after midnight goes on the new day', async () => {
  const { fake } = await seededSandbox();
  const db = await openDb(':memory:');
  migrate(db);
  let n = 0;
  await syncPipedrive(createClient({ token: 't', fetch: fake.fetch }), db, { now: () => (++n < 6 ? '2026-12-20T23:59:00Z' : '2026-12-21T00:01:00Z') });
  assert.deepEqual(db.all('SELECT day FROM sync_spend ORDER BY day').map((r) => r.day), ['2026-12-20', '2026-12-21']);
});

test('after a budget 429 or a Cloudflare 403, a rescan makes zero calls until the hold ends', async () => {
  for (const [status, code, sameDay, later] of /** @type {const} */ ([
    [429, 'budget_429', '2026-12-30T23:59:00Z', '2026-12-31T00:00:00Z'],
    [403, 'cloudflare_403', '2026-12-31T09:59:00Z', '2026-12-31T10:00:00Z'],
  ])) {
    const { fake } = await seededSandbox();
    const db = await openDb(':memory:');
    migrate(db);
    let n = 0;
    /** @type {typeof fetch} */
    const stopper = async (u, i) => {
      if (++n === 3) return new Response(status === 403 ? '<html>cf</html>' : JSON.stringify({ success: false }), { status, headers: { 'content-type': status === 403 ? 'text/html' : 'application/json', ...(status === 403 ? { server: 'cloudflare' } : {}) } });
      return fake.fetch(u, i);
    };
    const first = await syncPipedrive(createClient({ token: 't', fetch: stopper }), db, { now: () => '2026-12-30T10:00:00Z' });
    assert.equal(first.error, code);
    let calls = 0;
    /** @type {typeof fetch} */
    const counting = async (u, i) => { calls++; return fake.fetch(u, i); };
    const held = await syncPipedrive(createClient({ token: 't', fetch: counting }), db, { now: () => sameDay });
    assert.equal(held.status, 'stopped');
    assert.equal(held.error, code);
    assert.equal(calls, 0, `${code}: no call while held`);
    const after = await syncPipedrive(createClient({ token: 't', fetch: counting }), db, { now: () => later });
    assert.equal(after.status, 'done', `${code}: runs once the hold ends`);
    assert.ok(calls > 0);
  }
});

test('an expired cursor on resume reads that list again from the start; the sync finishes', async () => {
  const { fake } = await seededSandbox();
  // Enough deals for a second page.
  const extra = fake.db.deals.slice(0, 250).map((d, i) => ({ ...d, id: 900000 + i }));
  fake.db.deals.push(...extra);
  const db = await openDb(':memory:');
  migrate(db);
  /** @type {typeof fetch} */
  const dying = async (u, i) => {
    if (new URL(String(u)).searchParams.get('cursor')) throw Object.assign(new Error('killed'), { code: 'killed' });
    return fake.fetch(u, i);
  };
  const first = await syncPipedrive(createClient({ token: 't', fetch: dying }), db, { now: () => '2026-12-30T10:00:00Z' });
  assert.equal(first.status, 'stopped');
  const saved = JSON.parse(String(db.all('SELECT cursor_json FROM sync_runs')[0].cursor_json));
  assert.ok(saved.cursor != null, 'stopped mid-list, with a cursor');
  let refused = 0;
  /** @type {typeof fetch} */
  const expiring = async (u, i) => {
    const url = new URL(String(u));
    if (url.searchParams.get('cursor') === String(saved.cursor) && !refused) {
      refused++;
      return new Response(JSON.stringify({ success: false, error: 'invalid cursor' }), { status: 400, headers: { 'content-type': 'application/json' } });
    }
    return fake.fetch(u, i);
  };
  const second = await syncPipedrive(createClient({ token: 't', fetch: expiring }), db, { now: () => '2026-12-30T11:00:00Z' });
  assert.equal(refused, 1);
  assert.equal(second.status, 'done');
  assert.equal(Number(db.all('SELECT count(*) AS n FROM deals')[0].n), 550);
});

test('a cursor that keeps failing restarts its list once, then stops: no loop', async () => {
  const { fake } = await seededSandbox();
  fake.db.deals.push(...fake.db.deals.slice(0, 250).map((d, i) => ({ ...d, id: 900000 + i })));
  const db = await openDb(':memory:');
  migrate(db);
  let calls = 0;
  /** @type {typeof fetch} */
  const bad = async (u, i) => {
    calls++;
    if (new URL(String(u)).searchParams.get('cursor')) return new Response(JSON.stringify({ success: false }), { status: 400, headers: { 'content-type': 'application/json' } });
    return fake.fetch(u, i);
  };
  const r = await syncPipedrive(createClient({ token: 't', fetch: bad }), db, { now: () => '2026-12-30T10:00:00Z' });
  assert.equal(r.status, 'stopped');
  assert.equal(r.error, 'api_error');
  assert.ok(calls < 10, `stopped after ${calls} calls`);
});
