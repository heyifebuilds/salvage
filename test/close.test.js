// Close connector: mapper, paging, allowlist, 429 and 401, and a full sync into a fresh database
// followed by a scan. Fake fetch only: no test reaches Close.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, memoryDb, fixture } from './crm-helpers.js';
import { connector, ROUTES } from '../server/close/connector.js';
import { mapDeal, mapContact, mapLead, mapTask, mapCall, mapNote, reasonFields, reasonFromLabel, dealForLead, statusChanges, emailStats, isoTime, centsToMajor } from '../server/close/map.js';
import { syncCrm } from '../server/crm/sync.js';
import { idMap } from '../server/crm/ids.js';
import { loadCrm } from '../server/db/store.js';
import { runScan } from '../server/scan.js';
import { defaultSettings } from '../server/settings/schema.js';

const f = (/** @type {string} */ name) => fixture('close', name);
const ORG_PATH = '/api/v1/organization/orga_SampleOrg0001/';
const AS_OF = '2026-12-14';

/** Two pages, chosen by _skip, so a second sync reads the same thing. @param {string} a @param {string} b */
const paged = (a, b) => (/** @type {URL} */ url) => ({ status: 200, body: url.searchParams.get('_skip') === '0' ? f(a) : f(b) });

function routes(over = {}) {
  return {
    'GET /api/v1/me/': f('me.json'),
    [`GET ${ORG_PATH}`]: f('organization.json'),
    'GET /api/v1/user/': f('users.json'),
    'GET /api/v1/status/opportunity/': f('opportunity-statuses.json'),
    'GET /api/v1/status/lead/': f('lead-statuses.json'),
    'GET /api/v1/custom_field/opportunity/': f('custom-fields-opportunity.json'),
    'GET /api/v1/opportunity/': paged('opportunities-page1.json', 'opportunities-page2.json'),
    'GET /api/v1/lead/': paged('leads-page1.json', 'leads-page2.json'),
    'GET /api/v1/contact/': f('contacts.json'),
    'GET /api/v1/activity/status_change/opportunity/': f('status-changes.json'),
    'GET /api/v1/activity/note/': f('notes.json'),
    'GET /api/v1/activity/call/': f('calls.json'),
    'GET /api/v1/activity/email/': f('emails.json'),
    'GET /api/v1/task/': f('tasks.json'),
    ...over,
  };
}

async function setup(over = {}) {
  const db = await memoryDb();
  const fake = fakeFetch(routes(over));
  const client = connector.createClient({ token: 'test_key', fetch: fake.fetch, sleep: async () => {} });
  return { db, fake, client };
}

/** Everything the mapper needs, built from the fixtures as readAll does. */
async function mapped() {
  const db = await memoryDb();
  const ids = idMap(db, 'close');
  const opps = [...f('opportunities-page1.json').data, ...f('opportunities-page2.json').data];
  const leadDeal = dealForLead(opps);
  const rf = reasonFields(f('custom-fields-opportunity.json').data);
  const ctx = { ids, changes: statusChanges(f('status-changes.json').data), emails: emailStats(f('emails.json').data, leadDeal), reasonFields: rf.fields, defaultReasonField: rf.default_field, currency: 'GBP' };
  const deal = (/** @type {string} */ id) => mapDeal(opps.find((o) => o.id === id), ctx);
  return { ids, opps, leadDeal, rf, ctx, deal };
}

test('close times become ISO UTC; cents become major units', () => {
  assert.equal(isoTime('2026-11-10T09:00:00.000000+00:00'), '2026-11-10T09:00:00.000Z');
  assert.equal(isoTime('2026-11-10T10:00:00+01:00'), '2026-11-10T09:00:00.000Z');
  assert.equal(isoTime('2026-03-10'), '2026-03-10T00:00:00.000Z');
  assert.equal(isoTime('2019-11-04T11:04:13.014979'), '2019-11-04T11:04:13.014Z');
  assert.equal(isoTime('soon'), null);
  assert.equal(centsToMajor(1200000), 12000);
  assert.equal(centsToMajor(12345), 123.45);
  assert.equal(centsToMajor(null), null);
});

test('lost reason from a status label', () => {
  assert.equal(reasonFromLabel('Lost - Budget'), 'Budget');
  assert.equal(reasonFromLabel('Lost: Timing'), 'Timing');
  assert.equal(reasonFromLabel('Lost (no decision)'), 'no decision');
  assert.equal(reasonFromLabel('Lost'), null);
  assert.equal(reasonFromLabel('Went quiet'), 'Went quiet');
});

test('reason fields: text and choices custom fields, default named like lost reason', () => {
  const rf = reasonFields(f('custom-fields-opportunity.json').data);
  assert.deepEqual(rf.fields, [{ key: 'custom.cf_LostReason00001', title: 'Lost reason' }, { key: 'custom.cf_ContractLink001', title: 'Contract link' }]);
  assert.equal(rf.default_field, 'custom.cf_LostReason00001');
  assert.equal(reasonFields([{ id: 'cf_a', name: 'Lost reason', type: 'text' }, { id: 'cf_b', name: 'Lost reason (old)', type: 'choices' }]).default_field, null);
});

test('activities link to the lead\'s only deal, else its only open deal, else none', () => {
  const m = dealForLead([
    { id: 'oppo_a', lead_id: 'lead_1', status_type: 'lost' },
    { id: 'oppo_b', lead_id: 'lead_2', status_type: 'won' },
    { id: 'oppo_c', lead_id: 'lead_2', status_type: 'active' },
    { id: 'oppo_d', lead_id: 'lead_3', status_type: 'active' },
    { id: 'oppo_e', lead_id: 'lead_3', status_type: 'active' },
  ]);
  assert.equal(m.get('lead_1'), 'oppo_a');
  assert.equal(m.get('lead_2'), 'oppo_c');
  assert.equal(m.get('lead_3'), null);
});

test('deal: open proposal, every field', async () => {
  const { ids, deal } = await mapped();
  const d = deal('oppo_QuietProposal1');
  assert.equal(d.id, ids('deal', 'oppo_QuietProposal1'));
  assert.equal(d.status, 'open');
  assert.equal(d.title, 'Northgate Example Ltd');
  assert.equal(d.value, 12000);
  assert.equal(d.currency, 'GBP');
  assert.equal(d.owner_id, ids('user', 'user_AdaExample0001'));
  assert.equal(d.org_id, ids('org', 'lead_Northgate0001'));
  assert.equal(d.person_id, ids('person', 'cont_CaraExample001'));
  assert.equal(d.stage_id, ids('stage', 'stat_OppProposal001'));
  assert.equal(d.pipeline_id, ids('pipeline', 'pipe_SalesPipe0001'));
  // Latest change into the current status, not the earlier visit to the same stage.
  assert.equal(d.stage_change_time, '2026-11-10T09:00:00.000Z');
  assert.equal(d.add_time, '2026-09-15T10:00:00.000Z');
  assert.equal(d.update_time, '2026-11-10T09:00:00.000Z');
  // date_won on an open opportunity is only the expected close date.
  assert.equal(d.won_time, null);
  assert.equal(d.lost_time, null);
  assert.equal(d.lost_reason, null);
  // Drafts don't count: one inbound, one sent.
  assert.equal(d.email_messages_count, 2);
  assert.equal(d.last_incoming_mail_time, '2026-11-01T08:30:00.000Z');
  assert.equal(d.last_outgoing_mail_time, '2026-11-20T09:15:00.000Z');
  assert.equal(d.url, 'https://app.close.com/lead/lead_Northgate0001/');
  assert.equal(d.is_deleted, false);
  assert.equal(d.is_archived, false);
  assert.ok(!JSON.parse(d.raw_json).reason_values, 'only lost deals carry reason values');
});

test('deal: lost on timing, reason from the Lost reason field, lost time from date_lost', async () => {
  const { deal } = await mapped();
  const d = deal('oppo_LostTiming001');
  assert.equal(d.status, 'lost');
  assert.equal(d.lost_time, '2026-06-15T14:00:00.000Z');
  assert.equal(d.lost_reason, 'Timing');
  assert.equal(d.value, 8000, 'the raw value, not annualised');
  const raw = JSON.parse(d.raw_json);
  assert.deepEqual(raw.reason_values, { 'custom.cf_LostReason00001': 'Timing' });
  assert.equal(raw.default_reason, null);
  assert.equal(raw.value_period, 'annual');
  assert.equal(d.email_messages_count, 0);
});

test('deal: lost on budget, reason from the status label when the field is blank', async () => {
  const { deal } = await mapped();
  const d = deal('oppo_LostBudget001');
  assert.equal(d.lost_reason, 'Budget');
  assert.equal(d.lost_time, '2026-04-20T11:30:00.000Z');
  assert.equal(d.stage_change_time, '2026-04-22T08:00:00.000Z', 'no status change logged: date_updated');
  assert.deepEqual(JSON.parse(d.raw_json), { close_id: 'oppo_LostBudget001', lead_id: 'lead_BudgetSample01', value_period: 'one_time', reason_values: {}, default_reason: 'Budget' });
});

test('deal: lost naming a feature; lost time falls back without date_lost', async () => {
  const { deal, ctx, opps } = await mapped();
  assert.equal(deal('oppo_LostFeature01').lost_reason, 'Needs a Xero sync');
  const o = { ...opps.find((x) => x.id === 'oppo_LostTiming001'), date_lost: null };
  assert.equal(mapDeal(o, ctx).lost_time, '2026-06-15T14:00:00.000Z', 'from the status change into lost');
  const o2 = { ...opps.find((x) => x.id === 'oppo_LostBudget001'), date_lost: null };
  assert.equal(mapDeal(o2, ctx).lost_time, '2026-04-22T08:00:00.000Z', 'else date_updated');
});

test('deal: won, and one with no value', async () => {
  const { deal, ids } = await mapped();
  const w = deal('oppo_WonCustomer001');
  assert.equal(w.status, 'won');
  assert.equal(w.won_time, '2026-03-10T00:00:00.000Z');
  assert.equal(w.value, 20000);
  const n = deal('oppo_NoValue000001');
  assert.equal(n.value, null);
  assert.equal(n.status, 'open');
  assert.equal(n.stage_id, ids('stage', 'stat_OppQualified01'));
});

test('deal: missing id, status or created time is a shape mismatch', async () => {
  const { ctx, opps } = await mapped();
  const o = opps[0];
  for (const bad of [{ ...o, id: undefined }, { ...o, status_type: 'pending' }, { ...o, status_id: null }, { ...o, date_created: 'yesterday' }]) {
    assert.throws(() => mapDeal(bad, ctx), (e) => /** @type {any} */ (e).code === 'shape_mismatch');
  }
});

test('people, orgs, notes, calls and tasks', async () => {
  const { ids, leadDeal } = await mapped();
  const gus = mapContact(f('contacts.json').data.find((/** @type {any} */ c) => c.id === 'cont_GusSample00001'), ids);
  assert.equal(gus.marketing_status, 'unsubscribed');
  assert.deepEqual(gus.emails, ['gus@feature.example']);
  assert.equal(gus.org_id, ids('org', 'lead_FeatureExampl1'));
  const cust = mapLead(f('leads-page2.json').data.find((/** @type {any} */ l) => l.id === 'lead_Customer00001'), ids);
  assert.deepEqual(cust.label_ids, [ids('label', 'stat_LeadCustomer01')]);
  assert.equal(cust.country, 'GB');
  assert.equal(cust.name, 'Customer Example plc');
  // The customer lead has a won and an open deal: its call and note count for the open one.
  const call = mapCall(f('calls.json').data[0], ids, leadDeal);
  assert.equal(call.deal_id, ids('deal', 'oppo_NoValue000001'));
  assert.equal(call.done, true);
  assert.equal(call.marked_as_done_time, '2026-12-01T15:00:00.000Z');
  const note = mapNote(f('notes.json').data[0], ids, leadDeal);
  assert.equal(note.deal_id, ids('deal', 'oppo_QuietProposal1'));
  assert.equal(note.content, 'Sent the proposal pack.');
  const [open, done] = f('tasks.json').data.map((/** @type {any} */ t) => mapTask(t, ids, leadDeal));
  assert.equal(open.done, false);
  assert.equal(open.marked_as_done_time, null);
  assert.equal(open.due_date, '2026-12-20');
  assert.equal(done.done, true);
  assert.equal(done.marked_as_done_time, '2026-10-30T14:00:00.000Z');
  const onOpp = mapTask({ ...f('tasks.json').data[0], object_type: 'opportunity', object_id: 'oppo_LostTiming001' }, ids, leadDeal);
  assert.equal(onOpp.deal_id, ids('deal', 'oppo_LostTiming001'));
});

test('auth header and paging: both pages read', async () => {
  const { db, fake, client } = await setup();
  const r = await syncCrm(connector, client, db, { now: () => '2026-12-14T08:00:00Z' });
  assert.equal(r.status, 'done', String(r.error));
  assert.equal(fake.calls[0].headers.authorization, `Basic ${Buffer.from('test_key:').toString('base64')}`);
  assert.ok(fake.calls.every((c) => c.method === 'GET'));
  const oppCalls = fake.calls.filter((c) => c.url.pathname === '/api/v1/opportunity/');
  assert.deepEqual(oppCalls.map((c) => c.url.searchParams.get('_skip')), ['0', '4']);
  assert.equal(db.all('SELECT count(*) AS n FROM deals')[0].n, 8);
  assert.equal(db.all('SELECT count(*) AS n FROM orgs')[0].n, 7);
  // Email bodies are never asked for.
  const mail = fake.calls.find((c) => c.url.pathname === '/api/v1/activity/email/');
  assert.ok(mail && !/body/.test(String(mail.url.searchParams.get('_fields'))));
});

test('allowlist: a route not listed is refused before any network call', async () => {
  const fake = fakeFetch({});
  const client = connector.createClient({ token: 'k', fetch: fake.fetch });
  await assert.rejects(client.get('/api/v1/export/lead/'), (e) => /** @type {any} */ (e).code === 'not_allowed');
  await assert.rejects(client.query('/api/v1/opportunity/', {}), (e) => /** @type {any} */ (e).code === 'not_allowed');
  await assert.rejects(client.get('/api/v1/opportunity/oppo_x/'), (e) => /** @type {any} */ (e).code === 'not_allowed');
  assert.equal(fake.calls.length, 0);
  assert.ok(ROUTES.every((r) => r.method === 'GET'));
});

test('429 with Retry-After is waited out and retried', async () => {
  let n = 0;
  /** @type {number[]} */
  const slept = [];
  const fake = fakeFetch({ 'GET /api/v1/me/': () => (n++ === 0 ? { status: 429, body: { error: { message: null, rate_reset: '2' } }, headers: { 'retry-after': '2' } } : { status: 200, body: f('me.json') }) });
  const client = connector.createClient({ token: 'k', fetch: fake.fetch, sleep: async (ms) => { slept.push(ms); } });
  const me = await client.get('/api/v1/me/');
  assert.equal(me.id, 'user_AdaExample0001');
  assert.deepEqual(slept, [2000]);
  assert.equal(fake.calls.length, 2);
});

test('401 is bad_token, and a sync stops with nothing saved', async () => {
  const { db, client } = await setup({ 'GET /api/v1/me/': () => ({ status: 401, body: { error: 'Invalid API key' } }) });
  const r = await syncCrm(connector, client, db);
  assert.equal(r.status, 'stopped');
  assert.equal(r.error, 'bad_token');
  assert.equal(db.all('SELECT count(*) AS n FROM deals')[0].n, 0);
  assert.throws(() => connector.createClient({ token: '' }), (e) => /** @type {any} */ (e).code === 'bad_token');
});

test('full sync, then scan: L1 on timing and budget, Q1 on the quiet proposal', async () => {
  const { db, client } = await setup();
  const r = await syncCrm(connector, client, db, { now: () => '2026-12-14T08:00:00Z' });
  assert.equal(r.status, 'done', String(r.error));
  const ids = idMap(db, 'close');
  const meta = Object.fromEntries(db.all('SELECT key, value FROM meta').map((x) => [x.key, x.value]));
  assert.equal(meta.crm, 'close');
  assert.equal(meta.crm_currency, 'GBP');
  assert.deepEqual(JSON.parse(String(meta.crm_reason_fields)).map((/** @type {any} */ x) => x.title), ['Lost reason', 'Contract link']);
  const labels = JSON.parse(String(meta.labels));
  assert.deepEqual(labels.org.map((/** @type {any} */ l) => l.label), ['Potential', 'Qualified', 'Customer', 'Bad Fit']);
  assert.deepEqual(labels.person, []);
  const users = db.all('SELECT name, active FROM users ORDER BY name').map((u) => [u.name, Number(u.active)]);
  assert.deepEqual(users, [['Ada Example', 1], ['Bram Sample', 1], ['Cleo Former', 0]]);
  const stages = db.all('SELECT id, name, order_nr FROM stages ORDER BY order_nr');
  assert.deepEqual(stages.map((s) => s.name), ['Qualified', 'Proposal sent', 'Won', 'Lost', 'Lost - Budget']);
  const proposal = Number(stages.find((s) => s.name === 'Proposal sent')?.id);

  const crm = loadCrm(db);
  const settings = defaultSettings();
  settings.stages.proposal = [proposal];
  settings.lost_reasons.map = { Timing: 'timing', Budget: 'budget' };
  const scan = runScan(crm, settings, AS_OF);
  const hits = (/** @type {string} */ rule) => scan.items.map((i) => i.finding).filter((x) => x.rule_id === rule).map((x) => x.deal_id).sort();
  assert.deepEqual(hits('L1'), [ids('deal', 'oppo_LostTiming001'), ids('deal', 'oppo_LostBudget001')].sort());
  assert.deepEqual(hits('Q1'), [ids('deal', 'oppo_QuietProposal1')]);
  const q1 = scan.items.find((i) => i.finding.rule_id === 'Q1')?.finding;
  assert.equal(q1?.confidence, 'High');
  assert.equal(/** @type {any} */ (q1?.numbers).days_quiet, 34);
  assert.equal(/** @type {any} */ (q1?.numbers).chased_on, '2026-11-20');
  const l1 = scan.items.find((i) => i.finding.deal_id === ids('deal', 'oppo_LostTiming001'));
  assert.equal(l1?.full_value_pence, 800000);

  // The founder picks the contract link field: no deal has a value there, so label reasons stay.
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('crm_reason_field', 'custom.cf_ContractLink001')");
  const again = await syncCrm(connector, connector.createClient({ token: 'test_key', fetch: fakeFetch(routes()).fetch }), db, { now: () => '2026-12-14T09:00:00Z' });
  assert.equal(again.status, 'done');
  const reasons = Object.fromEntries(db.all('SELECT id, lost_reason FROM deals').map((d) => [Number(d.id), d.lost_reason]));
  assert.equal(reasons[Number(ids('deal', 'oppo_LostBudget001'))], 'Budget');
  assert.equal(reasons[Number(ids('deal', 'oppo_LostTiming001'))], null);
});

test('a second sync gives the same local ids', async () => {
  const { db, client } = await setup();
  await syncCrm(connector, client, db, { now: () => '2026-12-14T08:00:00Z' });
  const snap = () => ({
    deals: db.all('SELECT id, title, stage_id, org_id FROM deals ORDER BY id'),
    people: db.all('SELECT id, org_id FROM people ORDER BY id'),
    acts: db.all('SELECT id, deal_id FROM activities ORDER BY id'),
    notes: db.all('SELECT id, deal_id FROM notes ORDER BY id'),
  });
  const first = snap();
  const client2 = connector.createClient({ token: 'test_key', fetch: fakeFetch(routes()).fetch });
  const r = await syncCrm(connector, client2, db, { now: () => '2026-12-15T08:00:00Z' });
  assert.equal(r.status, 'done');
  assert.deepEqual(snap(), first);
  assert.equal(db.all('SELECT count(*) AS n FROM deals WHERE is_deleted = 1')[0].n, 0);
});
