// HubSpot connector: mapper, client rules and a full sync + scan, all on fixtures. No network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeFetch, memoryDb, fixture } from './crm-helpers.js';
import { connector, ROUTES } from '../server/hubspot/connector.js';
import { mapDeal, readPipelines, dealStatus, iso, mailByDeal, mapActivities, mapNotes, mapPerson, mapOrg, dealUrlBase } from '../server/hubspot/map.js';
import { syncCrm } from '../server/crm/sync.js';
import { idMap } from '../server/crm/ids.js';
import { loadCrm } from '../server/db/store.js';
import { runScan } from '../server/scan.js';
import { defaultSettings } from '../server/settings/schema.js';

const NOW = '2026-12-14T09:00:00.000Z';
const fx = (/** @type {string} */ f) => fixture('hubspot', f);

/** Every route the connector reads, answered from fixtures. @param {Record<string, any>} [over] */
function routes(over = {}) {
  return {
    'GET /account-info/v3/details': fx('account.json'),
    'GET /crm/v3/pipelines/deals': fx('pipelines.json'),
    'GET /crm/v3/owners': (/** @type {URL} */ url) => ({ body: url.searchParams.get('archived') === 'true' ? fx('owners-archived.json') : fx('owners.json') }),
    'GET /crm/v3/objects/deals': [fx('deals-1.json'), fx('deals-2.json')],
    'GET /crm/v3/objects/companies': fx('companies.json'),
    'GET /crm/v3/objects/contacts': [fx('contacts-1.json'), fx('contacts-2.json')],
    'GET /crm/v3/objects/notes': fx('notes.json'),
    'GET /crm/v3/objects/tasks': fx('tasks.json'),
    'GET /crm/v3/objects/calls': fx('calls.json'),
    'GET /crm/v3/objects/meetings': fx('meetings.json'),
    'GET /crm/v3/objects/emails': fx('emails.json'),
    ...over,
  };
}

const noSleep = async () => {};

async function setup(over = {}) {
  const db = await memoryDb();
  const ff = fakeFetch(routes(over));
  const client = connector.createClient({ token: 'pat-test-0000', fetch: ff.fetch, sleep: noSleep });
  return { db, ff, client };
}

/** Map one fixture deal with a fresh id map. */
async function oneDeal(/** @type {string} */ hsId, mail = /** @type {any} */ (null)) {
  const db = await memoryDb();
  const ids = idMap(db, 'hubspot');
  const all = [...fx('deals-1.json').results, ...fx('deals-2.json').results];
  const d = all.find((x) => x.id === hsId);
  const stages = readPipelines(fx('pipelines.json'));
  const m = mapDeal(d, { ids, stages, currency: 'GBP', urlBase: dealUrlBase(fx('account.json')), mail });
  return { m, ids };
}

test('hubspot map: open proposal deal fields', async () => {
  const mail = mailByDeal(fx('emails.json').results);
  const { m, ids } = await oneDeal('101', mail);
  assert.equal(m.id, ids('deal', '101'));
  assert.equal(m.status, 'open');
  assert.equal(m.title, 'Northgate annual plan');
  assert.equal(m.value, 12000);
  assert.equal(m.currency, 'GBP', 'no deal_currency_code: the account currency');
  assert.equal(m.stage_id, ids('stage', 'default:contractsent'));
  assert.equal(m.pipeline_id, ids('pipeline', 'default'));
  assert.equal(m.owner_id, ids('user', '501'));
  assert.equal(m.org_id, ids('org', '201'));
  assert.equal(m.person_id, ids('person', '301'));
  assert.equal(m.stage_change_time, '2026-11-10T09:00:00.000Z');
  assert.equal(m.add_time, '2026-09-01T10:00:00.000Z');
  assert.equal(m.lost_time, null);
  assert.equal(m.won_time, null);
  assert.equal(m.lost_reason, null);
  assert.equal(m.last_outgoing_mail_time, '2026-11-20T11:00:00.000Z');
  assert.equal(m.last_incoming_mail_time, null);
  assert.equal(m.email_messages_count, 1);
  assert.equal(m.url, 'https://app-eu1.hubspot.com/contacts/9990001/record/0-3/101');
});

test('hubspot map: lost deal, reason, lost time, own currency', async () => {
  const { m } = await oneDeal('103');
  assert.equal(m.status, 'lost');
  assert.equal(m.lost_reason, 'Timing');
  assert.equal(m.lost_time, '2026-06-15T14:00:00.000Z');
  assert.equal(m.won_time, null);
  assert.equal(m.value, 6000);
  assert.equal(m.currency, 'EUR');
  assert.equal(m.email_messages_count, null, 'no email read: count unknown');
});

test('hubspot map: won deal and won time', async () => {
  const { m } = await oneDeal('106');
  assert.equal(m.status, 'won');
  assert.equal(m.won_time, '2026-09-01T12:00:00.000Z');
  assert.equal(m.lost_time, null);
  assert.equal(m.lost_reason, null);
});

test('hubspot map: no value, no contact, legacy per-stage entered date', async () => {
  const { m } = await oneDeal('107');
  assert.equal(m.value, null);
  assert.equal(m.person_id, null);
  assert.equal(m.stage_change_time, '2026-12-02T08:30:00.000Z');
});

test('hubspot map: status from stage metadata when the deal flags are missing', () => {
  const stages = readPipelines(fx('pipelines.json'));
  assert.equal(dealStatus({ dealstage: 'closedwon' }, stages.get('closedwon')), 'won');
  assert.equal(dealStatus({ dealstage: 'closedlost' }, stages.get('closedlost')), 'lost');
  assert.equal(dealStatus({ dealstage: 'contractsent' }, stages.get('contractsent')), 'open');
  assert.equal(dealStatus({ hs_is_closed: 'true' }, undefined), 'lost');
  assert.equal(dealStatus({ hs_is_closed: 'true', hs_is_closed_won: 'true' }, undefined), 'won');
});

test('hubspot map: missing id, stage or created time is a shape mismatch', async () => {
  const db = await memoryDb();
  const c = { ids: idMap(db, 'hubspot'), stages: readPipelines(fx('pipelines.json')), currency: 'GBP', urlBase: null, mail: null };
  const good = fx('deals-1.json').results[0];
  assert.throws(() => mapDeal({ ...good, id: undefined }, c), { code: 'shape_mismatch' });
  assert.throws(() => mapDeal({ ...good, properties: { ...good.properties, dealstage: null } }, c), { code: 'shape_mismatch' });
  assert.throws(() => mapDeal({ ...good, createdAt: undefined, properties: { ...good.properties, createdate: null } }, c), { code: 'shape_mismatch' });
  assert.equal(mapDeal(good, c).url, null, 'no account details: no link');
});

test('hubspot map: times, notes as text, activities, people, orgs', async () => {
  assert.equal(iso('1767225600000'), '2026-01-01T00:00:00.000Z');
  assert.equal(iso(''), null);
  assert.equal(iso('not a date'), null);
  const db = await memoryDb();
  const ids = idMap(db, 'hubspot');
  const [note] = mapNotes(fx('notes.json').results[0], ids);
  assert.equal(note.content, 'Sent the proposal pack & pricing.\nCall back next week.');
  assert.equal(note.deal_id, ids('deal', '101'));
  const tasks = fx('tasks.json').results.flatMap((/** @type {any} */ t) => mapActivities('task', t, ids, NOW));
  assert.deepEqual(tasks.map((t) => [t.subject, t.done, t.marked_as_done_time]), [
    ['Prepare proposal', true, '2026-11-08T16:00:00.000Z'],
    ['Chase signature', false, null],
    ['Book demo', true, '2026-10-20T11:00:00.000Z'],
  ]);
  assert.equal(tasks[1].due_date, '2026-12-20');
  const calls = fx('calls.json').results.flatMap((/** @type {any} */ t) => mapActivities('call', t, ids, NOW));
  assert.deepEqual(calls.map((c) => c.done), [true, false]);
  const meetings = fx('meetings.json').results.flatMap((/** @type {any} */ t) => mapActivities('meeting', t, ids, NOW));
  assert.deepEqual(meetings.map((c) => c.done), [false, true]);
  assert.notEqual(tasks[0].id, calls[0].id);
  const ivo = mapPerson(fx('contacts-2.json').results.find((/** @type {any} */ c) => c.id === '309'), ids);
  assert.equal(ivo.marketing_status, 'unsubscribed');
  assert.deepEqual(ivo.emails, ['ivo@ivybridge.example']);
  assert.equal(ivo.org_id, ids('org', '209'));
  const holl = mapOrg(fx('companies.json').results.find((/** @type {any} */ c) => c.id === '208'), ids);
  assert.deepEqual(holl.label_ids, [ids('label', 'lifecyclestage:customer')]);
});

test('hubspot client: follows paging, sends the token, GET only', async () => {
  const { db, ff, client } = await setup();
  const r = await connector.readAll(client, idMap(db, 'hubspot'), { now: NOW });
  assert.equal(r.deals.length, 9);
  assert.equal(r.people.length, 8);
  const dealCalls = ff.calls.filter((c) => c.url.pathname === '/crm/v3/objects/deals');
  assert.equal(dealCalls.length, 2);
  assert.equal(dealCalls[0].url.searchParams.get('after'), null);
  assert.equal(dealCalls[1].url.searchParams.get('after'), '106');
  assert.equal(dealCalls[0].url.searchParams.get('limit'), '100');
  assert.ok(ff.calls.every((c) => c.method === 'GET'));
  assert.ok(ff.calls.every((c) => c.url.origin === 'https://api.hubapi.com'));
  assert.ok(ff.calls.every((c) => c.headers.authorization === 'Bearer pat-test-0000'));
  assert.equal(r.currency, 'GBP');
  assert.deepEqual(r.reason_fields, []);
  assert.equal(r.labels.org[0].label, 'Lifecycle stage: Customer');
  assert.ok(r.users.some((u) => u.name === 'Dev Former' && u.active === false));
});

test('hubspot client: refuses a route not on the allowlist', async () => {
  const { client } = await setup();
  await assert.rejects(client.get('/crm/v3/objects/deals/101'), { code: 'not_allowed' });
  await assert.rejects(client.query('/crm/v3/objects/deals/search', {}), { code: 'not_allowed' });
  await assert.rejects(client.get('/crm/v4/objects/deals'), { code: 'not_allowed' });
  assert.ok(ROUTES.every((r) => r.method === 'GET'));
});

test('hubspot client: 429 with Retry-After is retried after the wait', async () => {
  /** @type {number[]} */
  const waits = [];
  let n = 0;
  const ff = fakeFetch({ 'GET /crm/v3/pipelines/deals': () => (n++ === 0 ? { status: 429, body: { status: 'error', category: 'RATE_LIMITS' }, headers: { 'retry-after': '2' } } : { body: fx('pipelines.json') }) });
  const client = connector.createClient({ token: 't', fetch: ff.fetch, sleep: async (ms) => { waits.push(ms); } });
  const r = await client.get('/crm/v3/pipelines/deals');
  assert.equal(r.results.length, 1);
  assert.deepEqual(waits.filter((ms) => ms !== 110), [2000], 'the Retry-After wait (110 ms is the gap between calls)');
  assert.equal(ff.calls.length, 2);
});

test('hubspot client: 401 is bad_token, and a sync stops saving nothing', async () => {
  const { db, client } = await setup({ 'GET /account-info/v3/details': () => ({ status: 401, body: { category: 'INVALID_AUTHENTICATION' } }) });
  await assert.rejects(client.get('/account-info/v3/details'), { code: 'bad_token' });
  const run = await syncCrm(connector, client, db, { now: () => NOW });
  assert.equal(run.status, 'stopped');
  assert.equal(run.error, 'bad_token');
  assert.equal(loadCrm(db).deals.length, 0);
});

test('hubspot: no email scope (403) carries on with no email', async () => {
  const { db, client } = await setup({ 'GET /crm/v3/objects/emails': () => ({ status: 403, body: { category: 'MISSING_SCOPES' } }) });
  const r = await connector.readAll(client, idMap(db, 'hubspot'), { now: NOW });
  assert.ok(r.deals.every((d) => d.email_messages_count === null && d.last_incoming_mail_time === null));
});

test('hubspot: full sync, scan finds L1 and Q1, ids stable on a second sync', async () => {
  const { db, client } = await setup();
  const run = await syncCrm(connector, client, db, { now: () => NOW });
  assert.equal(run.status, 'done', run.error);
  const crm = loadCrm(db);
  const ids = idMap(db, 'hubspot');
  const settings = defaultSettings();
  settings.stages.proposal = [/** @type {number} */ (ids('stage', 'default:contractsent'))];
  settings.lost_reasons.map = { Timing: 'timing', Budget: 'budget' };
  settings.skips.customer_org_label_ids = [/** @type {number} */ (ids('label', 'lifecyclestage:customer'))];
  const scan = runScan(crm, settings, '2026-12-14');
  const fired = scan.items.flatMap((it) => [it.rule_id, ...it.also_matched].map((rule) => ({ rule, deal_id: it.finding.deal_id, finding: it.finding })));
  const by = (/** @type {string} */ rule) => fired.filter((f) => f.rule === rule).map((f) => Number(f.deal_id)).sort((a, b) => a - b);
  const d = (/** @type {string} */ x) => ids('deal', x);
  assert.deepEqual(by('L1'), [Number(d('103')), Number(d('104'))].sort((a, b) => a - b));
  assert.deepEqual(by('Q1'), [Number(d('101'))]);
  const q1 = fired.find((f) => f.rule === 'Q1')?.finding;
  assert.equal(q1?.confidence, 'High');
  assert.equal(q1?.numbers?.chased_on, '2026-11-20');
  const skipped = (/** @type {string} */ x) => scan.skipped.filter((s) => s.deal_id === d(x)).map((s) => `${s.rule_id}:${s.reason}`);
  assert.deepEqual(skipped('108'), ['L1:current_customer']);
  assert.deepEqual(skipped('109'), ['L1:do_not_contact']);
  const url = db.all('SELECT url FROM deals WHERE id = ?', [d('101')])[0].url;
  assert.equal(url, 'https://app-eu1.hubspot.com/contacts/9990001/record/0-3/101');
  assert.equal(db.all("SELECT value FROM meta WHERE key = 'crm_currency'")[0].value, 'GBP');

  const before = db.all('SELECT id, title FROM deals ORDER BY id');
  const ff2 = fakeFetch(routes());
  const run2 = await syncCrm(connector, connector.createClient({ token: 't', fetch: ff2.fetch, sleep: noSleep }), db, { now: () => NOW });
  assert.equal(run2.status, 'done');
  assert.deepEqual(db.all('SELECT id, title FROM deals ORDER BY id'), before);
  assert.equal(loadCrm(db).deals.filter((x) => x.is_deleted).length, 0);
});
