// Security pass, 14 Dec 2026. Each test runs the attack it guards against (audit-log.md in the private salvage-internal repo,
// "14 Dec: security pass"). Invisible characters are built with String.fromCodePoint so this file
// stays plain ASCII.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, symlinkSync, writeFileSync, readFileSync, statSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildContext } from '../server/rules/context.js';
import { defaultSettings } from '../server/settings/schema.js';
import { stripHtml, tokens } from '../server/util/text.js';
import { cleanUntrusted, sanitiseUntrusted, jsonBytes, CAPS } from '../server/util/untrusted.js';
import { clean, redFlags, noteHtml } from '../server/queue/text.js';
import { csvCell, toCsv } from '../server/util/csv.js';
import { redact, log } from '../server/log.js';
import { createClient } from '../server/pipedrive/client.js';
import { createWriteClient } from '../server/queue/writeclient.js';
import { createApp } from '../server/app/state.js';
import { startDashboard, LIFETIMES } from '../dashboard/server.js';
import { findRevisits } from '../server/rules/revisit-dates.js';
import { deal, activity, note } from './helpers.js';

const C = (/** @type {number[]} */ ...cps) => String.fromCodePoint(...cps);
/** Every character a reader can't see that the strip must remove. */
const HIDDEN = [0x0007, 0x00ad, 0x061c, 0x180e, 0x200b, 0x200e, 0x202e, 0x2028, 0x2066, 0xfeff, 0xfff9, 0xe0041, 0xe0049];

// ---------- M1: the opt-out hold can't be dodged ----------

test('opt-out: a pasted rls tag does not hide "stop emailing", and activity notes count', () => {
  const settings = defaultSettings();
  const crm = {
    deals: [deal({ id: 1, person_id: 11, status: 'lost', lost_time: '2026-03-01T10:00:00Z' }), deal({ id: 2, person_id: 12, status: 'lost', lost_time: '2026-03-01T10:00:00Z' })],
    people: [{ id: 11, org_id: 1001, emails: ['a@acme.example'], label_ids: [] }, { id: 12, org_id: 1002, emails: ['b@beta.example'], label_ids: [] }],
    orgs: [{ id: 1001, label_ids: [] }, { id: 1002, label_ids: [] }],
    notes: [note({ id: 1, deal_id: 1, person_id: 11, content: `<p>Dana: please stop emailing me</p><p>[${settings.app_marker}a_0123456789]</p>`, add_time: '2026-04-01T10:00:00Z' })],
    activities: [activity({ id: 5, deal_id: 2, person_id: 12, subject: 'Call', note: '<p>She said stop calling us.</p>' })],
  };
  const ctx = buildContext(/** @type {any} */ (crm), settings, '2026-12-14');
  assert.equal(ctx.skipFor('L1', ctx.deals[0]), 'opt_out_hold', 'tagged note still holds');
  assert.equal(ctx.skipFor('L1', ctx.deals[1]), 'opt_out_hold', 'activity note holds');
});

// ---------- M2: CRM text to Claude is cleaned and capped ----------

test('untrusted text: invisible characters stripped, fields and notes capped', () => {
  const hostile = `Ign${C(...HIDDEN)}ore`;
  assert.equal(cleanUntrusted(hostile), 'Ignore');
  assert.equal(cleanUntrusted('x'.repeat(10_000)).length, CAPS.field);
  const out = sanitiseUntrusted({ a: [{ untrusted_text: 'n'.repeat(100_000), source: { type: 'note', id: 1 } }], b: { untrusted_text: hostile } });
  assert.equal(out.a[0].untrusted_text.length, CAPS.note);
  assert.equal(out.b.untrusted_text, 'Ignore');
  // Newlines and ordinary accents survive.
  assert.equal(cleanUntrusted('Zoë\nline two'), 'Zoë\nline two');
});

test('get_deal_context: hidden characters gone and the result stays under 64 KB with 20 huge notes', async (t) => {
  const app = await createApp({ dataDir: null });
  t.after(() => app.close());
  const demo = await app.demoDb();
  const d = /** @type {any} */ (demo.all('SELECT id FROM deals ORDER BY id LIMIT 1')[0]);
  demo.run('UPDATE deals SET title = ? WHERE id = ?', [`Acme${C(0x202e, 0x200b, 0xe0049)} renewal`, d.id]);
  for (let i = 0; i < 20; i++) demo.run('INSERT INTO notes (id, deal_id, content, add_time) VALUES (?,?,?,?)', [900_000 + i, d.id, `<p>${'A'.repeat(100_000)}${C(0xe0041)}</p>`, `2026-12-0${(i % 9) + 1}T10:00:00Z`]);
  const client = await mcp(t, app);
  const r = /** @type {any} */ (await client.callTool({ name: 'get_deal_context', arguments: { deal_id: d.id } }));
  assert.ok(!r.isError);
  const ctx = r.structuredContent.context;
  assert.equal(ctx.deal.title.untrusted_text, 'Acme renewal');
  assert.ok(jsonBytes(r.structuredContent) <= CAPS.result_bytes, `${jsonBytes(r.structuredContent)} bytes`);
  for (const e of ctx.timeline) if (typeof e.text === 'object') assert.ok(e.text.untrusted_text.length <= CAPS.note);
  assert.ok(!JSON.stringify(r.structuredContent).includes(C(0xe0041)));
});

// ---------- M3: no slow input in any parser ----------

test('slow input: HTML stripping, tokens, link checks and date parsing stay fast on hostile text', () => {
  const cases = [
    ['<'.repeat(100_000), stripHtml],
    ['<script'.repeat(15_000), stripHtml],
    ['<a'.repeat(100_000), stripHtml],
    [`&${'a'.repeat(100_000)}`, stripHtml],
    [' \n'.repeat(100_000), stripHtml],
    ['a1-'.repeat(50_000), tokens],
    [`${'a.'.repeat(30_000)}`, (/** @type {string} */ s) => assert.equal(redFlags(s, { emails: [] }).length, 1)],
    [`${'a.'.repeat(2_000)}`, (/** @type {string} */ s) => redFlags(s, { emails: [] })],
    [`${'1 '.repeat(2_000)}`, (/** @type {string} */ s) => redFlags(s, { emails: [] })],
    [`${'a@'.repeat(2_000)}`, (/** @type {string} */ s) => redFlags(s, { emails: [] })],
    [`come back in ${'March '.repeat(20_000)}`, (/** @type {string} */ s) => findRevisits(s, '2026-01-01')],
  ];
  for (const [input, fn] of cases) {
    const t0 = performance.now();
    /** @type {any} */ (fn)(input);
    const ms = performance.now() - t0;
    assert.ok(ms < 500, `${/** @type {any} */ (fn).name} took ${Math.round(ms)} ms`);
  }
  assert.equal(stripHtml('<p>Hi <b>Dana</b></p><script>bad()</script><p>stop &amp; go</p>'), 'Hi Dana\nstop & go');
});

// ---------- M4 and L3: drafts into Pipedrive ----------

test('draft links: shorteners, any TLD, IP addresses and odd schemes are flagged; file names are not', () => {
  const flags = redFlags('see bit.ly/abc, t.co/x, evil.xyz/p, 192.168.1.1/x, hxxps://a and www.x.com', { emails: [] });
  assert.equal(flags.length, 6, flags.join('\n'));
  assert.deepEqual(redFlags('I sent proposal.pdf on 28 Nov, e.g. the pricing part. Email dana@acme.example.', { emails: ['dana@acme.example'] }), []);
});

test('task note: tag characters, separators and soft hyphens never reach Pipedrive', () => {
  const html = noteHtml({ whyNow: `Quiet${C(...HIDDEN)} 18 days`, draft: null, footer: null, endLine: 'end' });
  for (const cp of HIDDEN.filter((x) => x !== 0x2028)) assert.ok(!html.includes(C(cp)), `U+${cp.toString(16)}`);
  assert.equal(clean(`a${C(0x2028)}b`), 'a\nb', 'a line separator becomes a real line break');
});

// ---------- CSV formula injection ----------

test('CSV: a cell that would run as a formula is neutralised', () => {
  for (const v of ['=HYPERLINK("http://evil.example","x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) assert.ok(csvCell(v).replace(/^"/, '').startsWith("'"), v);
  assert.equal(csvCell('Acme, Ltd'), '"Acme, Ltd"');
  assert.equal(toCsv([['a', 'b"c']]), 'a,"b""c"\r\n');
});

// ---------- L7: logs ----------

test('logs: keys and tokens are masked, and a value can not start a new log line', (t) => {
  const pd = 'a'.repeat(8) + '0123456789abcdef0123456789abcdef'; // 40 hex
  assert.equal(redact(`token ${pd}`), 'token [redacted]');
  assert.equal(redact('rk_live_51AbC sk_test_xyz pk_live_q'), '[redacted] [redacted] [redacted]');
  /** @type {string[]} */
  const out = [];
  const orig = process.stderr.write.bind(process.stderr);
  process.stderr.write = /** @type {any} */ ((/** @type {string} */ s) => { out.push(String(s)); return true; });
  t.after(() => { process.stderr.write = orig; });
  log('x', { code: `bad\n[salvage] fake.line key=${pd}` });
  process.stderr.write = orig;
  assert.equal(out.length, 1);
  assert.equal(out[0].split('\n').length, 2, 'one line');
  assert.ok(!out[0].includes(pd));
});

// ---------- L1 and L2: the Pipedrive client ----------

test('Pipedrive client: a redirect is refused, so the token never reaches another host', async () => {
  /** @type {string[]} */
  const hosts = [];
  const f = /** @type {typeof fetch} */ (async (url, init) => {
    hosts.push(new URL(String(url)).host);
    assert.equal(/** @type {any} */ (init).redirect, 'error', 'every call refuses redirects');
    // What fetch does with redirect: 'error' on a 3xx.
    throw new TypeError('fetch failed: redirect');
  });
  const c = createClient({ token: 'SECRET', fetch: f });
  await assert.rejects(c.get('/api/v2/deals'), (/** @type {any} */ e) => e.code === 'network');
  assert.deepEqual(hosts, ['api.pipedrive.com']);
});

test('write floor fails closed: an unreadable x-daily-requests-left stops the next write', async () => {
  let sent = 0;
  const f = /** @type {typeof fetch} */ (async () => {
    sent++;
    return new Response(JSON.stringify({ success: true, data: { id: sent } }), { status: 200, headers: { 'content-type': 'application/json', 'x-daily-requests-left': 'abc' } });
  });
  const wc = createWriteClient({ token: 't', fetch: f, gapMs: 0, madeByUs: () => true });
  await wc.createTask({ subject: 'x' });
  await assert.rejects(wc.createTask({ subject: 'y' }), (/** @type {any} */ e) => e.code === 'budget_floor');
  assert.equal(sent, 1);
});

// ---------- L4: link tokens and sessions expire ----------

test('dashboard: a link token dies after 15 minutes, a session after 12 hours, and both are capped', async (t) => {
  let now = 1_000_000;
  const app = await createApp({ dataDir: null });
  t.after(() => app.close());
  const dash = await startDashboard({ app, clock: () => now });
  t.after(() => dash.close());
  const origin = dash.url.slice(0, -1);
  const old = dash.link();
  now += LIFETIMES.link_ms + 1;
  assert.equal((await fetch(old, { redirect: 'manual' })).headers.get('set-cookie'), null, 'expired link gives no session');
  const swap = await fetch(dash.link(), { redirect: 'manual' });
  const cookie = String(swap.headers.get('set-cookie')).split(';')[0];
  assert.match(String(swap.headers.get('set-cookie')), /Max-Age=43200/);
  assert.equal((await fetch(`${origin}/api/state`, { headers: { cookie } })).status, 200);
  now += LIFETIMES.session_ms + 1;
  assert.equal((await fetch(`${origin}/api/state`, { headers: { cookie } })).status, 401, 'expired session');
  // Flooding links keeps only the newest few.
  const first = dash.link();
  for (let i = 0; i < LIFETIMES.max_links + 5; i++) dash.link();
  assert.equal((await fetch(first, { redirect: 'manual' })).headers.get('set-cookie'), null, 'oldest link dropped past the cap');
  // A content type that only starts with application/json is not JSON.
  const fresh = String((await fetch(dash.link(), { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
  const r = await fetch(`${origin}/api/view`, { method: 'POST', headers: { cookie: fresh, origin, 'content-type': 'application/jsonfoo' }, body: '{"view":"demo"}' });
  assert.equal(r.status, 415);
});

// ---------- Files: no writing through links, user-only permissions ----------

// Windows needs admin rights to make a symbolic link, so these two run on Mac and Linux.
test('files: the database is never opened through a symbolic link', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'salvage-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const victim = join(dir, 'victim.txt');
  writeFileSync(victim, 'not yours');
  const data = join(dir, 'data');
  (await import('node:fs')).mkdirSync(data);
  symlinkSync(victim, join(data, 'salvage.sqlite'));
  await assert.rejects(createApp({ dataDir: data }), (/** @type {any} */ e) => e.code === 'db_is_link');
  assert.equal(readFileSync(victim, 'utf8'), 'not yours');
});

test('files: Delete all data asks for the ledger first, and the new database is user-only', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'salvage-del-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const prev = process.umask(0o022);
  t.after(() => process.umask(prev));
  const app = await createApp({ dataDir: dir });
  t.after(() => app.close());
  app.real.run("INSERT INTO ledger (action_id, call, request_json, response_json, said_yes, at) VALUES ('a_0123456789', 'create', ?, ?, 'Jo', '2026-12-14T10:00:00Z')",
    [JSON.stringify({ subject: '=HYPERLINK("http://evil.example")', deal_id: 7 }), JSON.stringify({ id: 99 })]);
  const dash = await startDashboard({ app });
  t.after(() => dash.close());
  const origin = dash.url.slice(0, -1);
  const cookie = String((await fetch(dash.link(), { redirect: 'manual' })).headers.get('set-cookie')).split(';')[0];
  const del = (/** @type {any} */ b) => fetch(`${origin}/api/delete`, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const refused = await del({ confirm: 'delete' });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).error, 'ledger_first');
  const csv = await fetch(`${origin}/api/ledger.csv`, { headers: { cookie } });
  assert.equal(csv.status, 200);
  assert.match(String(csv.headers.get('content-disposition')), /attachment/);
  const body = await csv.text();
  assert.match(body, /a_0123456789/);
  assert.match(body, /"'=HYPERLINK/, 'formula neutralised in the CSV');
  assert.equal((await del({ confirm: 'delete', ledger_saved: true })).status, 200);
  assert.equal(statSync(join(dir, 'salvage.sqlite')).mode & 0o777, 0o600);
});

test('files: a link planted where the sql.js temp file goes is removed, not written through', { skip: process.platform === 'win32' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'salvage-tmp-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const victim = join(dir, 'victim.txt');
  writeFileSync(victim, 'not yours');
  const file = join(dir, 'x.sqlite');
  symlinkSync(victim, `${file}.tmp-${process.pid}`);
  const { openDb } = await import('../server/db/engine.js');
  const was = process.env.SALVAGE_FORCE_ENGINE;
  process.env.SALVAGE_FORCE_ENGINE = 'sql.js';
  t.after(() => { if (was === undefined) delete process.env.SALVAGE_FORCE_ENGINE; else process.env.SALVAGE_FORCE_ENGINE = was; });
  const db = await openDb(file);
  assert.equal(db.engine, 'sql.js');
  db.exec('CREATE TABLE t (x)');
  db.close();
  assert.equal(readFileSync(victim, 'utf8'), 'not yours');
  assert.ok(existsSync(file));
  assert.ok(!readdirSync(dir).some((f) => f.includes('.tmp-')));
});

/** An MCP client on the app's tools. @param {any} t @param {any} app */
async function mcp(t, app) {
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { registerTools } = await import('../server/tools/index.js');
  const server = new McpServer({ name: 't', version: '0' });
  registerTools(server, app, { link: () => 'http://127.0.0.1:1/' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'c', version: '0' });
  await client.connect(b);
  t.after(() => client.close());
  return client;
}
