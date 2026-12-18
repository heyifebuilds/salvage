// Attio connector: mapper, client and a full sync into a memory db, then a scan. Fake fetch only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, fixture, memoryDb } from './crm-helpers.js';
import { connector, makeConnector, ROUTES } from '../server/attio/connector.js';
import { guessStatus, isoTime, mapDeal, mapNote, mapTask, reasonFields, safeUrl } from '../server/attio/map.js';
import { syncCrm } from '../server/crm/sync.js';
import { idMap } from '../server/crm/ids.js';
import { loadCrm } from '../server/db/store.js';
import { runScan } from '../server/scan.js';
import { defaultSettings } from '../server/settings/schema.js';

const F = (/** @type {string} */ f) => fixture('attio', f);
const deals1 = F('deals-page-1.json').data;
const deals2 = F('deals-page-2.json').data;
const rec = (/** @type {number} */ n) => [...deals1, ...deals2][n - 1];
const statuses = F('statuses.json').data;

/** Serve a fixture by the body's limit and offset, as Attio's records query pages. */
const sliced = (/** @type {string} */ file) => (/** @type {URL} */ _u, /** @type {any} */ _i, /** @type {any} */ body) => {
  const all = F(file).data;
  return { status: 200, body: { data: all.slice(body.offset ?? 0, (body.offset ?? 0) + (body.limit ?? 500)) } };
};

function routes(over = {}) {
  return {
    'GET /v2/self': F('self.json'),
    'GET /v2/objects/deals/attributes': F('attributes.json'),
    'GET /v2/objects/deals/attributes/stage/statuses': F('statuses.json'),
    'GET /v2/workspace_members': F('workspace-members.json'),
    'POST /v2/objects/deals/records/query': [F('deals-page-1.json'), F('deals-page-2.json')],
    'POST /v2/objects/companies/records/query': sliced('companies.json'),
    'POST /v2/objects/people/records/query': sliced('people.json'),
    'GET /v2/notes': [F('notes-page-1.json'), F('notes-page-2.json')],
    'GET /v2/tasks': F('tasks.json'),
    ...over,
  };
}

const small = makeConnector({ limits: { records: 4, notes: 2 } });
const noSleep = async () => {};

async function setup() {
  const db = await memoryDb();
  const ids = idMap(db, 'attio');
  const stages = new Map(statuses.map((/** @type {any} */ s) => [s.id.status_id, guessStatus(s)]));
  const rf = reasonFields(F('attributes.json').data);
  const o = { stages, reasonKeys: rf.reason_fields.map((f) => f.key), defaultReasonField: rf.default_reason_field };
  return { db, ids, o };
}

test('stage guesses: celebration or "won" is won, "lost" is lost, the rest open', () => {
  assert.deepEqual(statuses.map(guessStatus), ['open', 'open', 'open', 'won', 'lost']);
  assert.equal(guessStatus({ title: 'Closed', celebration_enabled: true }), 'won');
  assert.equal(guessStatus({ title: 'Closed lost', celebration_enabled: false }), 'lost');
});

test('setup question: select and text attributes, not name or archived; lost reason is the default', () => {
  const rf = reasonFields(F('attributes.json').data);
  assert.deepEqual(rf.reason_fields, [{ key: 'lost_reason', title: 'Lost reason' }, { key: 'next_step', title: 'Next step' }]);
  assert.equal(rf.default_reason_field, 'lost_reason');
  const two = reasonFields([...F('attributes.json').data, { api_slug: 'lost_reason_2', title: 'Why lost', type: 'text', is_archived: false }]);
  assert.equal(two.default_reason_field, null, 'two candidates: no default');
});

test('times: Attio nanoseconds become ISO milliseconds', () => {
  assert.equal(isoTime('2022-11-21T13:22:49.061281000Z'), '2022-11-21T13:22:49.061Z');
  assert.equal(isoTime('2026-01-01'), null);
  assert.equal(isoTime(null), null);
});

test('deal mapper: open proposal deal', async () => {
  const { ids, o } = await setup();
  const d = mapDeal(rec(1), ids, o);
  assert.equal(d.status, 'open');
  assert.equal(d.title, 'Ledger rollout');
  assert.equal(d.stage_id, ids('stage', statuses[2].id.status_id));
  assert.equal(d.stage_change_time, '2026-11-10T10:00:00.000Z');
  assert.equal(d.lost_time, null);
  assert.equal(d.won_time, null);
  assert.equal(d.add_time, '2026-10-01T09:00:00.000Z');
  assert.equal(d.value, 6000);
  assert.equal(d.currency, 'GBP');
  assert.equal(d.owner_id, ids('user', rec(1).values.owner[0].referenced_actor_id));
  assert.equal(d.org_id, ids('org', rec(1).values.associated_company[0].target_record_id));
  assert.equal(d.person_id, ids('person', rec(1).values.associated_people[0].target_record_id));
  assert.equal(d.lost_reason, null, 'open deals carry no lost reason');
  assert.equal(d.email_messages_count, null);
  assert.equal(d.last_incoming_mail_time, null);
  assert.equal(d.url, rec(1).web_url);
  assert.ok(Number.isInteger(d.id));
});

test('deal mapper: lost deal, reason values for every candidate field', async () => {
  const { ids, o } = await setup();
  const d = mapDeal(rec(2), ids, o);
  assert.equal(d.status, 'lost');
  assert.equal(d.lost_time, '2026-06-15T14:30:00.000Z');
  assert.equal(d.stage_change_time, '2026-06-15T14:30:00.000Z');
  assert.equal(d.lost_reason, 'Timing');
  assert.deepEqual(JSON.parse(d.raw_json), { reason_values: { lost_reason: 'Timing', next_step: 'Try again after their year end' }, default_reason: null, record_id: rec(2).id.record_id });
  assert.equal(mapDeal(rec(3), ids, o).lost_reason, 'Budget');
  assert.equal(mapDeal(rec(4), ids, o).lost_reason, 'Missing feature: bulk export');
  // Only the first of several people.
  assert.equal(mapDeal(rec(3), ids, o).person_id, ids('person', rec(3).values.associated_people[0].target_record_id));
});

test('deal mapper: won deal and a deal with no value', async () => {
  const { ids, o } = await setup();
  const won = mapDeal(rec(5), ids, o);
  assert.equal(won.status, 'won');
  assert.equal(won.won_time, '2026-10-01T12:00:00.000Z');
  assert.equal(won.lost_time, null);
  assert.equal(won.lost_reason, null);
  const none = mapDeal(rec(6), ids, o);
  assert.equal(none.value, null);
  assert.equal(none.currency, null);
});

test('deal mapper: url only https on app.attio.com; missing fields throw shape_mismatch', async () => {
  const { ids, o } = await setup();
  assert.equal(safeUrl('http://app.attio.com/x'), null);
  assert.equal(safeUrl('https://app.attio.com.evil.example/x'), null);
  assert.equal(mapDeal({ ...rec(1), web_url: 'javascript:alert(1)' }, ids, o).url, null);
  assert.throws(() => mapDeal({ ...rec(1), id: {} }, ids, o), { code: 'shape_mismatch' });
  assert.throws(() => mapDeal({ ...rec(1), created_at: null }, ids, o), { code: 'shape_mismatch' });
  assert.throws(() => mapDeal({ ...rec(1), values: { ...rec(1).values, stage: [] } }, ids, o), { code: 'shape_mismatch' });
});

test('notes: title first, parent sets the link; tasks: one activity per linked deal', async () => {
  const { ids } = await setup();
  const known = { deals: new Set([...deals1, ...deals2].map((d) => d.id.record_id)), people: new Set(), companies: new Set() };
  const [n1, n2] = F('notes-page-1.json').data;
  const a = mapNote(n1, ids, known);
  assert.equal(a.content, 'Proposal call\nWalked through pricing.\nThey will review with finance.');
  assert.equal(a.deal_id, ids('deal', rec(1).id.record_id));
  assert.equal(mapNote(n2, ids, known).person_id, ids('person', n2.parent_record_id));
  const tasks = F('tasks.json').data;
  const t3 = mapTask(tasks[2], ids, known);
  assert.equal(t3.length, 2);
  assert.deepEqual(t3.map((x) => x.deal_id), [ids('deal', rec(3).id.record_id), ids('deal', rec(4).id.record_id)]);
  assert.notEqual(t3[0].id, t3[1].id);
  assert.equal(t3[0].done, true);
  assert.equal(t3[0].marked_as_done_time, '2026-05-01T09:00:00.000Z');
  const t1 = mapTask(tasks[0], ids, known)[0];
  assert.equal(t1.subject, 'Send proposal');
  assert.equal(t1.note, 'Send proposal\nInclude the onboarding plan.');
  assert.equal(t1.due_date, '2026-11-01');
  const t2 = mapTask(tasks[1], ids, known)[0];
  assert.equal(t2.done, false);
  assert.equal(t2.marked_as_done_time, null);
  const t4 = mapTask(tasks[3], ids, known);
  assert.equal(t4.length, 1);
  assert.equal(t4[0].deal_id, null);
  assert.equal(t4[0].marked_as_done_time, '2026-07-02T09:00:00.000Z', 'done with no completed_at: created_at');
});

test('client: bearer token, paging followed with limit and offset', async () => {
  const ff = fakeFetch(routes());
  const client = small.createClient({ token: 'test-token', fetch: ff.fetch, sleep: noSleep });
  const db = await memoryDb();
  const r = await small.readAll(client, idMap(db, 'attio'), { now: '2026-12-14T09:00:00Z' });
  assert.equal(r.deals.length, 6);
  assert.equal(r.people.length, 6);
  assert.equal(r.orgs.length, 5);
  assert.equal(r.notes.length, 3);
  assert.equal(r.activities.length, 5);
  const dealCalls = ff.calls.filter((c) => c.url.pathname === '/v2/objects/deals/records/query');
  assert.deepEqual(dealCalls.map((c) => c.body), [{ limit: 4, offset: 0 }, { limit: 4, offset: 4 }].map((b) => ({ ...b, sorts: [{ attribute: 'created_at', direction: 'asc' }] })), 'oldest first, so offset pages are stable');
  assert.equal(ff.calls.filter((c) => c.url.pathname === '/v2/objects/people/records/query').length, 2);
  assert.deepEqual(ff.calls.filter((c) => c.url.pathname === '/v2/notes').map((c) => c.url.searchParams.get('offset')), ['0', '2']);
  assert.ok(ff.calls.every((c) => c.headers.authorization === 'Bearer test-token'));
  assert.ok(ff.calls.every((c) => c.url.origin === 'https://api.attio.com'));
  assert.ok(ff.calls.every((c) => c.method === 'GET' || /\/records\/query$/.test(c.url.pathname)), 'only reads');
  assert.deepEqual(r.labels, { person: [], org: [] });
  assert.equal(r.currency, 'GBP');
  assert.equal(r.default_reason_field, 'lost_reason');
  assert.deepEqual(r.users.map((u) => u.active), [true, false]);
});

test('client: refuses a route not on the allowlist, before any call', async () => {
  const ff = fakeFetch({});
  const client = connector.createClient({ token: 't', fetch: ff.fetch, sleep: noSleep });
  await assert.rejects(client.query('/v2/tasks', { content: 'x' }), { code: 'not_allowed' });
  await assert.rejects(client.get('/v2/objects/deals/records/abc/attributes/stage/values'), { code: 'not_allowed' });
  await assert.rejects(client.query('/v2/objects/lists/records/query', {}), { code: 'not_allowed' });
  assert.equal(ff.calls.length, 0);
  assert.ok(ROUTES.every((r) => r.method === 'GET' || r.path.source.endsWith('records\\/query$')));
});

test('client: 429 with Retry-After is retried after the wait', async () => {
  /** @type {number[]} */
  const waits = [];
  let n = 0;
  const ff = fakeFetch({ 'GET /v2/self': () => (++n === 1 ? { status: 429, body: { status_code: 429 }, headers: { 'retry-after': '3' } } : { status: 200, body: F('self.json') }) });
  const client = connector.createClient({ token: 't', fetch: ff.fetch, sleep: async (ms) => { waits.push(ms); } });
  const self = await client.get('/v2/self');
  assert.equal(self.active, true);
  assert.equal(waits[0], 3000, 'waited the Retry-After time');
  assert.equal(ff.calls.length, 2);
});

test('client: 401 is bad_token; an inactive token is bad_token; a write scope is refused', async () => {
  const c401 = connector.createClient({ token: 't', fetch: fakeFetch({ 'GET /v2/self': () => ({ status: 401, body: { status_code: 401 } }) }).fetch, sleep: noSleep });
  await assert.rejects(c401.get('/v2/self'), { code: 'bad_token' });
  const db = await memoryDb();
  const inactive = connector.createClient({ token: 't', fetch: fakeFetch(routes({ 'GET /v2/self': { active: false } })).fetch, sleep: noSleep });
  await assert.rejects(connector.readAll(inactive, idMap(db, 'attio'), { now: '2026-12-14T09:00:00Z' }), { code: 'bad_token' });
  const writer = connector.createClient({ token: 't', fetch: fakeFetch(routes({ 'GET /v2/self': { ...F('self.json'), scope: 'record_permission:read task:read-write' } })).fetch, sleep: noSleep });
  await assert.rejects(connector.readAll(writer, idMap(db, 'attio'), { now: '2026-12-14T09:00:00Z' }), { code: 'write_scope' });
});

test('full sync, then scan: L1 on Timing and Budget, Q1 on the quiet proposal; ids stable', async () => {
  const db = await memoryDb();
  const now = () => '2026-12-14T09:00:00.000Z';
  const run = async () => syncCrm(small, small.createClient({ token: 't', fetch: fakeFetch(routes()).fetch, sleep: noSleep }), db, { now });
  const first = await run();
  assert.equal(first.status, 'done', first.error);
  const crm1 = loadCrm(db);
  assert.equal(crm1.deals.length, 6);

  const meta = Object.fromEntries(db.all('SELECT key, value FROM meta').map((r) => [r.key, r.value]));
  assert.equal(meta.crm, 'attio');
  assert.equal(meta.crm_currency, 'GBP');
  assert.deepEqual(JSON.parse(String(meta.crm_reason_fields)).map((/** @type {any} */ f) => f.key), ['lost_reason', 'next_step']);

  const proposal = db.all("SELECT id FROM stages WHERE name = 'Proposal sent'")[0];
  const settings = defaultSettings();
  settings.stages.proposal = [Number(proposal.id)];
  settings.lost_reasons.map = { Timing: 'timing', Budget: 'budget' };
  const scan = runScan(crm1, settings, '2026-12-14');
  const ids = idMap(db, 'attio');
  const dealId = (/** @type {number} */ n) => ids('deal', rec(n).id.record_id);
  const fired = (/** @type {string} */ rule) => scan.items.filter((i) => i.rule_id === rule).map((i) => i.finding.deal_id).sort();
  assert.deepEqual(fired('L1'), [dealId(2), dealId(3)].sort());
  assert.deepEqual(fired('Q1'), [dealId(1)]);
  const q1 = scan.items.find((i) => i.rule_id === 'Q1');
  assert.equal(q1?.finding.confidence, 'Medium', 'no email data: Q1 fallback');
  const url = db.all('SELECT url FROM deals WHERE id = ?', [dealId(1)])[0].url;
  assert.equal(url, rec(1).web_url);

  const second = await run();
  assert.equal(second.status, 'done', second.error);
  const crm2 = loadCrm(db);
  assert.deepEqual(crm2.deals.map((d) => d.id), crm1.deals.map((d) => d.id));
  assert.deepEqual(crm2.activities.map((a) => a.id), crm1.activities.map((a) => a.id));
  assert.deepEqual(crm2.notes.map((n) => n.id), crm1.notes.map((n) => n.id));
  assert.deepEqual(crm2.people.map((p) => p.id), crm1.people.map((p) => p.id));
});
