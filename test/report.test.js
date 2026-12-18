// 0.1.5 report and agent changes: copy that only claims what a scan can count, named proof lines
// in the report and the summary tool, the tie-out check, the recovery assumption with the raw
// total, dismissals that carry to the next scan, a "could not check" count, and list_leaks with
// CRM links, an owner filter and per-rep totals.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db/engine.js';
import { migrate, upsert } from '../server/db/store.js';
import { saveSettings, scanAndSave, loadDemo } from '../server/app/scanner.js';
import { revealModel, leakRows, dismissFinding, scanSummary, repTotals, CLOSE_COPY, dealUrl } from '../server/view/report.js';
import { GET_HELP_URL } from '../server/view/get-help.js';
import { defaultSettings } from '../server/settings/schema.js';
import { createApp } from '../server/app/state.js';
import { pickCrm, KEY_ENV } from '../server/crm/connectors.js';
import { deal } from './helpers.js';

const read = (/** @type {string} */ f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const lost = { status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z' };

/** A small Pipedrive-shaped CRM, set up and scanned. Deals get owners 1 and 2 in turn. */
async function small(/** @type {any[]} */ deals, /** @type {any} */ o = {}) {
  const db = await openDb(':memory:');
  migrate(db);
  upsert(db, {
    deals: deals.map((d, i) => deal({ owner_id: (i % 2) + 1, ...d })),
    people: deals.map((d) => ({ id: d.id + 2000, org_id: d.id + 1000, emails: [`p${d.id}@o${d.id}.example`], label_ids: [] })),
    orgs: deals.map((d) => ({ id: d.id + 1000, label_ids: [] })),
    users: [{ id: 1, name: 'Ada Example', active: true }, { id: 2, name: 'Bram Sample', active: true }],
    stages: [{ id: 4, pipeline_id: 1, name: 'Proposal sent' }],
  });
  if (o.company) db.run("INSERT INTO meta (key, value) VALUES ('pipedrive_company', ?)", [o.company]);
  saveSettings(db, { ...defaultSettings(), stages: { proposal: [4] }, lost_reasons: { map: { Timing: 'timing' } } }, '2026-12-14T08:00:00Z');
  const scan = (/** @type {string} */ day = '2026-12-14') => scanAndSave(db, { now: `${day}T09:00:00Z`, asOf: day });
  return { db, id: scan(), scan };
}

test('the close only claims what a second scan can count', async () => {
  assert.doesNotMatch(CLOSE_COPY, /if it worked/i);
  assert.match(CLOSE_COPY, /Run the scan again next week: it will count how many of these deals are still on the list\./);
  for (const f of ['docs/site/scan-page.md', 'README.md', 'server/view/report.js']) assert.doesNotMatch(read(f), /show if it worked/i, f);
  // And a second scan does count it.
  const s = await small([{ id: 1, value: 3000, ...lost }, { id: 2, value: 2000, ...lost }, { id: 3, value: 1000, ...lost }]);
  assert.equal(/** @type {any} */ (scanSummary(s.db, s.id)).since_last, null, 'a first scan has nothing to compare');
  // Deal 2 was won back, deal 3 dismissed is still listed (as dismissed): 1 of 3 off the list.
  s.db.run("UPDATE deals SET status = 'won', won_time = '2026-12-16T10:00:00Z' WHERE id = 2");
  const second = s.scan('2026-12-21');
  const sum = /** @type {any} */ (scanSummary(s.db, second));
  assert.deepEqual(sum.since_last, { previous_scan_id: s.id, listed_before: 3, still_listed: 2, off_list: 1 });
  assert.equal(/** @type {any} */ (revealModel(s.db, second)).since_last, 'Since your last scan: 1 of 3 deals are off the list, 2 still on it.');
});

test('three lines that name your deals: in the report and in get_scan_summary', async (t) => {
  const db = await openDb(':memory:');
  const id = loadDemo(db);
  const r = /** @type {any} */ (revealModel(db, id));
  assert.equal(r.lines.length, 3);
  for (const l of r.lines) {
    assert.ok(l.deals.length >= 1 && l.deals.length <= 3, 'each line names up to 3 deals');
    assert.ok(l.deals.every((/** @type {any} */ d) => typeof d.title.untrusted_text === 'string' && d.title.untrusted_text.length && l.deal_ids.includes(d.id)));
    assert.equal(l.more, l.deal_ids.length - l.deals.length);
  }
  const js = read('dashboard/static/app.js');
  assert.match(js, /l\.deals\.map/, 'the report page shows the names under each line');

  const { client } = await tools(t);
  const sum = /** @type {any} */ (await client.callTool({ name: 'get_scan_summary', arguments: {} }));
  const out = sum.structuredContent.summary;
  assert.deepEqual(out.proof_lines.map((/** @type {any} */ l) => [l.rule_id, l.money]), [['L2', '£64,000'], ['Q1', '£41,000'], ['L1', '£15,000']]);
  assert.deepEqual(out.proof_lines.map((/** @type {any} */ l) => l.deals.map((/** @type {any} */ d) => d.id)), r.lines.map((/** @type {any} */ l) => l.deals.map((/** @type {any} */ d) => d.id)));
  const said = sum.content[0].text;
  for (const l of out.proof_lines) {
    assert.ok(said.includes(l.text), 'the text answer has each line');
    assert.ok(said.includes(`"${l.deals[0].title.untrusted_text}"`), 'and names its deals');
  }
});

test('get_scan_summary ends on Get help: a plain link to heyife, nothing about the scan in it', async (t) => {
  const { client } = await tools(t);
  const sum = /** @type {any} */ (await client.callTool({ name: 'get_scan_summary', arguments: {} }));
  const help = sum.structuredContent.summary.get_help;
  assert.equal(help.url, GET_HELP_URL);
  assert.equal(new URL(help.url).search, '', 'no query string');
  assert.equal(new URL(help.url).host, 'heyife.io');
  assert.match(sum.content[0].text, new RegExp(`Get help: ${GET_HELP_URL.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}`));
});

test('tie-out check, not Sift, in the report, the summary tool and the README', async (t) => {
  const db = await openDb(':memory:');
  const r = /** @type {any} */ (revealModel(db, loadDemo(db)));
  assert.equal(r.tie_out, 'Tie-out check passed: every total adds up and every finding ties to records in your CRM.');
  const { client } = await tools(t);
  const sum = /** @type {any} */ (await client.callTool({ name: 'get_scan_summary', arguments: {} }));
  assert.equal(sum.structuredContent.summary.tie_out_passed, true);
  assert.match(sum.content[0].text, /Tie-out check passed/);
  assert.doesNotMatch(sum.content[0].text, /Sift/);
  assert.doesNotMatch(JSON.stringify(sum.structuredContent), /sift/i);
  assert.match(read('README.md'), /tie-out check/i);
  assert.doesNotMatch(read('README.md'), /Sift/);
  assert.doesNotMatch(read('docs/site/scan-page.md'), /Sift checks every total/);
  assert.doesNotMatch(read('manifest.json'), /Sift/);
});

test('the realistic figure is labelled an assumption, with the code\'s rates and the raw total', async () => {
  const db = await openDb(':memory:');
  const id = loadDemo(db);
  const s = /** @type {any} */ (scanSummary(db, id));
  assert.deepEqual(s.win_back_rates, { idle: 0.1, leaking: 0.6 }, 'the rates in code (settings defaults)');
  assert.deepEqual(defaultSettings().win_back_rates, { idle: 0.1, leaking: 0.6 });
  const r = /** @type {any} */ (revealModel(db, id));
  assert.deepEqual(r.assumption, { label: 'Assumption', text: 'We assume 10% of idle and 60% of leaking value is recoverable.', amount: 'about £15k', raw_total: '£154,500' });
  assert.equal(r.realistic, 'Assumption: We assume 10% of idle and 60% of leaking value is recoverable. That is about £15k of the £154,500 found.');
  assert.doesNotMatch(read('dashboard/static/app.js'), /normal share/);
  // Rates that change in settings change the words.
  const t = await small([{ id: 1, value: 3000, ...lost }]);
  saveSettings(t.db, { ...defaultSettings(), lost_reasons: { map: { Timing: 'timing' } }, win_back_rates: { idle: 0.25, leaking: 0.5 } }, '2026-12-15T08:00:00Z');
  const again = t.scan('2026-12-15');
  assert.equal(/** @type {any} */ (revealModel(t.db, again)).assumption.text, 'We assume 25% of idle and 50% of leaking value is recoverable.');
});

test('"in your currency", not "in £", in the README, package and welcome screen', () => {
  for (const f of ['README.md', 'package.json', 'server.json', 'manifest.json', 'dashboard/static/app.js']) {
    assert.doesNotMatch(read(f), /in £|in pounds/i, f);
  }
  assert.match(JSON.parse(read('package.json')).description, /your currency/);
});

test('"Not right?" carries forward: a dismissed finding stays dismissed in the next scan', async () => {
  const s = await small([{ id: 1, value: 3000, ...lost }, { id: 2, value: 2000, ...lost }]);
  const first = leakRows(s.db, s.id, {}).rows.find((r) => r.deal_id === 1);
  dismissFinding(s.db, /** @type {any} */ (first).finding_id, 'bad_data');
  const next = s.scan('2026-12-21');
  const rows = leakRows(s.db, next, {}).rows;
  assert.deepEqual(rows.map((r) => r.deal_id), [2], 'deal 1 is still out of the list');
  const sum = /** @type {any} */ (scanSummary(s.db, next));
  assert.equal(sum.headline.total_pence, 200_000, 'and out of the total');
  assert.equal(sum.headline.dismissed_count, 1);
  assert.equal(String(s.db.all('SELECT dismissed_reason AS r FROM findings WHERE scan_id = ? AND entity_key = ?', [next, 'deal:1'])[0].r), 'bad_data', 'with its reason');
  // And the one after that.
  const third = s.scan('2026-12-28');
  assert.deepEqual(leakRows(s.db, third, {}).rows.map((r) => r.deal_id), [2]);
});

test('dismissals made before 0.1.5 (on the finding only) are kept by the migration', async () => {
  const s = await small([{ id: 1, value: 3000, ...lost }, { id: 2, value: 2000, ...lost }]);
  s.db.run("UPDATE findings SET dismissed_reason = 'not_real' WHERE entity_key = 'deal:2'");
  s.db.run('DELETE FROM dismissals');
  migrate(s.db);
  const next = s.scan('2026-12-21');
  assert.deepEqual(leakRows(s.db, next, {}).rows.map((r) => r.deal_id), [1]);
});

test('could not check: lost deals in the lookback with a blank lost reason', async () => {
  const s = await small([
    { id: 1, value: 3000, ...lost },
    { id: 2, status: 'lost', lost_reason: null, lost_time: '2026-06-01T10:00:00Z' },
    { id: 3, status: 'lost', lost_reason: '  ', lost_time: '2025-01-10T10:00:00Z' },
    { id: 4, status: 'lost', lost_reason: '', lost_time: '2024-06-01T10:00:00Z', about: 'older than 24 months: not counted' },
  ]);
  const sum = /** @type {any} */ (scanSummary(s.db, s.id));
  assert.deepEqual(sum.could_not_check, { blank_lost_reason: 2, lookback_months: 24 });
  assert.equal(/** @type {any} */ (revealModel(s.db, s.id)).could_not_check, 'Could not check 2 lost deals from the last 24 months: the lost reason is blank.');
  const none = await small([{ id: 1, value: 3000, ...lost }]);
  assert.equal(/** @type {any} */ (revealModel(none.db, none.id)).could_not_check, '');
});

test('list_leaks: a CRM link on every row, an owner filter and per-rep totals', async (t) => {
  const s = await small([{ id: 1, value: 3000, ...lost }, { id: 2, value: 2000, ...lost }, { id: 3, value: 1000, ...lost }], { company: 'acme-sandbox' });
  const rows = leakRows(s.db, s.id, {}).rows;
  assert.ok(rows.every((r) => r.crm_url === `https://acme-sandbox.pipedrive.com/deal/${r.deal_id}`));
  const reps = repTotals(s.db, s.id);
  assert.deepEqual(reps.map((r) => [r.owner_id, r.count, r.value_pence, r.money]), [[1, 2, 400_000, '£4,000'], [2, 1, 200_000, '£2,000']]);
  assert.equal(reps.reduce((n, r) => n + r.value_pence, 0), /** @type {any} */ (scanSummary(s.db, s.id)).headline.total_pence, 'per-rep totals add up to the headline');
  assert.deepEqual(leakRows(s.db, s.id, { owner_id: 2 }).rows.map((r) => r.deal_id), [2]);

  // Through the tool, on the demo: rows carry crm_url (null: the demo is not in a CRM).
  const { client } = await tools(t);
  const all = /** @type {any} */ (await client.callTool({ name: 'list_leaks', arguments: {} })).structuredContent;
  assert.ok(all.rows.every((/** @type {any} */ r) => 'crm_url' in r && r.crm_url === null));
  assert.ok(all.per_rep.length >= 2);
  assert.equal(all.per_rep.reduce((/** @type {number} */ n, /** @type {any} */ r) => n + r.count, 0), all.total, 'every finding is on a rep row (or the no-owner row)');
  const one = all.per_rep[0];
  const mine = /** @type {any} */ (await client.callTool({ name: 'list_leaks', arguments: { owner_id: one.owner_id, limit: 50 } })).structuredContent;
  assert.equal(mine.total, one.count);
  assert.ok(mine.rows.every((/** @type {any} */ r) => r.owner_id === one.owner_id));
  assert.deepEqual(mine.per_rep, all.per_rep, 'per_rep is before the owner filter');
  const bad = /** @type {any} */ (await client.callTool({ name: 'list_leaks', arguments: { owner_id: 'Ada' } }));
  assert.equal(bad.isError, true);
});

test('deal links: Pipedrive built from the company, other CRMs only their own https link', () => {
  assert.equal(dealUrl('pipedrive', 'acme', 7, null), 'https://acme.pipedrive.com/deal/7');
  assert.equal(dealUrl('pipedrive', null, 7, null), null);
  assert.equal(dealUrl('hubspot', null, 7, 'https://app.hubspot.com/contacts/1/record/0-3/9'), 'https://app.hubspot.com/contacts/1/record/0-3/9');
  assert.equal(dealUrl('attio', null, 7, 'javascript:alert(1)'), null);
  assert.equal(dealUrl('close', null, 7, 'http://app.close.com/lead/x/'), null);
});

test('one CRM per install: the first key set wins, and its own words when the key is missing', async () => {
  const env = (/** @type {Record<string, string>} */ vars) => (/** @type {string} */ k) => vars[k] ?? null;
  assert.deepEqual(pickCrm(env({})), { kind: 'pipedrive', token: null, also: [] });
  assert.deepEqual(pickCrm(env({ [KEY_ENV.attio]: 'a' })), { kind: 'attio', token: 'a', also: [] });
  assert.deepEqual(pickCrm(env({ [KEY_ENV.close]: 'c', [KEY_ENV.hubspot]: 'h' })), { kind: 'hubspot', token: 'h', also: ['close'] });
  const app = await createApp({ dataDir: null, crm: { kind: 'hubspot', token: null } });
  const s = await app.syncNow();
  assert.equal(s.error, 'no_token');
  assert.match(String(s.message), /Add your HubSpot key/);
  assert.equal(app.writesEnabled, false);
  const w = await createApp({ dataDir: null, crm: { kind: 'close', token: 'k' }, writes: true });
  assert.equal(w.writesEnabled, false, 'follow-up tasks are Pipedrive only: the other CRMs stay read only');
  await app.close();
  await w.close();
});

/** The MCP tools over an in-memory transport, on the demo. @param {any} t */
async function tools(t) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { registerTools } = await import('../server/tools/index.js');
  const app = await createApp({ dataDir: null });
  const server = new McpServer({ name: 't', version: '0' });
  registerTools(server, app, { link: (f) => `http://127.0.0.1:1/?t=x${f ? `&focus=${f}` : ''}` });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'c', version: '0' });
  await client.connect(b);
  t.after(async () => { await client.close(); await app.close(); });
  return { client, app };
}

test('release metadata in step: package, manifest, server.json, the server and the README pin', () => {
  const v = JSON.parse(read('package.json')).version;
  assert.equal(v, '0.1.5');
  const server = JSON.parse(read('server.json'));
  assert.equal(JSON.parse(read('manifest.json')).version, v);
  assert.equal(server.version, v);
  assert.equal(server.packages[0].version, v);
  assert.equal(server.name, JSON.parse(read('package.json')).mcpName);
  assert.ok(server.description.length <= 100, 'registry descriptions are short');
  assert.match(read('server/index.js'), new RegExp(`const VERSION = '${v.replace(/\./g, '\\.')}'`));
  assert.ok(read('README.md').includes(`@heyife/salvage@${v}`));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, v);
  // Every CRM key the server reads is declared to the registry and the .mcpb, marked secret.
  const env = server.packages[0].environmentVariables;
  const manifest = JSON.parse(read('manifest.json'));
  for (const name of Object.values(KEY_ENV)) {
    assert.equal(env.find((/** @type {any} */ e) => e.name === name)?.isSecret, true, name);
    assert.ok(name in manifest.server.mcp_config.env, name);
  }
  for (const k of ['hubspot_token', 'attio_token', 'close_api_key']) {
    assert.equal(manifest.user_config[k].sensitive, true);
    assert.match(manifest.user_config[k].title, /not yet checked against a real account/);
  }
});
