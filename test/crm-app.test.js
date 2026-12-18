// A non-Pipedrive CRM through the whole app: read, the lost-reason setup question, the scan and
// the report, all on the made-up Attio fixtures. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../server/app/state.js';
import { startDashboard } from '../dashboard/server.js';
import { fakeFetch, fixture } from './crm-helpers.js';

const F = (/** @type {string} */ f) => fixture('attio', f);
/** Offset paging, from the POST body or the query string. @param {any[]} all */
const sliced = (all) => (/** @type {URL} */ u, /** @type {any} */ _i, /** @type {any} */ body) => {
  const offset = Number(body?.offset ?? u.searchParams.get('offset') ?? 0);
  const limit = Number(body?.limit ?? u.searchParams.get('limit') ?? 500);
  return { status: 200, body: { data: all.slice(offset, offset + limit) } };
};
const routes = () => ({
  'GET /v2/self': F('self.json'),
  'GET /v2/objects/deals/attributes': F('attributes.json'),
  'GET /v2/objects/deals/attributes/stage/statuses': F('statuses.json'),
  'GET /v2/workspace_members': F('workspace-members.json'),
  'POST /v2/objects/deals/records/query': sliced([...F('deals-page-1.json').data, ...F('deals-page-2.json').data]),
  'POST /v2/objects/companies/records/query': sliced(F('companies.json').data),
  'POST /v2/objects/people/records/query': sliced(F('people.json').data),
  'GET /v2/notes': sliced([...F('notes-page-1.json').data, ...F('notes-page-2.json').data]),
  'GET /v2/tasks': F('tasks.json'),
});

test('Attio end to end: read, which field holds the lost reason, scan, report in Attio words', async (t) => {
  const ff = fakeFetch(routes());
  const app = await createApp({ dataDir: null, crm: { kind: 'attio', token: 'test-token' }, fetch: ff.fetch, sleep: async () => {}, now: () => '2026-12-14T09:00:00Z' });
  const dash = await startDashboard({ app });
  t.after(async () => { await dash.close(); await app.close(); });
  const origin = dash.url.slice(0, -1);
  const cookie = String((await fetch(dash.link(), { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
  const get = async (/** @type {string} */ p) => (await fetch(origin + p, { headers: { cookie } })).json();
  const post = async (/** @type {string} */ p, /** @type {any} */ b) => {
    const r = await fetch(origin + p, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(b) });
    return { status: r.status, body: await r.json() };
  };

  assert.equal((await get('/api/state')).crm, 'Attio');
  const first = await app.runScan();
  assert.equal(first.state, 'needs_setup');
  assert.ok(ff.calls.every((c) => c.url.host === 'api.attio.com' && (c.method === 'GET' || /\/records\/query$/.test(c.url.pathname))), 'reads only, only Attio');
  assert.ok(ff.calls.every((c) => c.headers.authorization === 'Bearer test-token'));

  // The setup question: the connector guessed "Lost reason"; picking another field changes the reasons at once.
  const s1 = await get('/api/setup');
  assert.equal(s1.crm, 'Attio');
  assert.equal(s1.reason_field.question, 'Which field holds the lost reason?');
  assert.ok(s1.reason_field.options.some((/** @type {any} */ o) => o.key === 'lost_reason'));
  const guessed = s1.reasons.map((/** @type {any} */ r) => r.reason.untrusted_text).sort();
  assert.ok(guessed.includes('Timing') && guessed.includes('Budget'), guessed.join(', '));
  assert.equal((await post('/api/setup/reason-field', { field: 'not_a_field' })).status, 400);
  assert.equal((await post('/api/setup/reason-field', { field: 'next_step' })).status, 200);
  const s2 = await get('/api/setup');
  assert.equal(s2.reason_field.chosen, 'next_step');
  assert.notDeepEqual(s2.reasons.map((/** @type {any} */ r) => r.reason.untrusted_text).sort(), guessed);
  assert.equal((await post('/api/setup/reason-field', { field: 'lost_reason' })).status, 200);
  // A later read keeps the founder's pick.
  await app.syncNow();
  assert.equal((await get('/api/setup')).reason_field.chosen, 'lost_reason');

  const proposal = s1.stages.find((/** @type {any} */ x) => /proposal/i.test(x.name.untrusted_text));
  assert.ok(proposal, 'a proposal stage to tick');
  const saved = await post('/api/setup', { stages: [proposal.id], reasons: { Timing: 'timing', Budget: 'budget' }, sellers: [], features: [] });
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  const scan = await app.runScan();
  assert.equal(scan.state, 'scanned');
  const reveal = await get('/api/reveal');
  assert.equal(reveal.crm, 'Attio');
  assert.match(reveal.footer, /^Counted by code from your Attio\./);
  const leaks = await get('/api/leaks');
  const rules = new Set(leaks.rows.map((/** @type {any} */ r) => r.rule_id));
  assert.ok(rules.has('L1') && rules.has('Q1'), [...rules].join(','));
  assert.ok(leaks.rows.every((/** @type {any} */ r) => r.crm_url === null || r.crm_url.startsWith('https://app.attio.com/')));
  assert.ok(leaks.rows.some((/** @type {any} */ r) => r.crm_url), 'Open in Attio links');
  assert.ok(leaks.rows.every((/** @type {any} */ r) => r.pipedrive_url === null));
  const q1 = leaks.rows.find((/** @type {any} */ r) => r.rule_id === 'Q1');
  assert.equal(q1.label, 'no reply logged in Attio');
});
