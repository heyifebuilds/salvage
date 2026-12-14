// Approve-and-send (v2, behind SALVAGE_V2_WRITES): follow-ups go to Pipedrive as tasks only, one
// human yes at a time. Tested against the stand-in Pipedrive. Spec: Approval and write-back.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../server/app/state.js';
import { startDashboard } from '../dashboard/server.js';
import { buildPlan } from '../server/demo/northwind.js';
import { seed, emptyState, SEED_ROUTES } from '../scripts/northwind/seed.js';
import { fakePipedrive } from '../scripts/northwind/fake-pipedrive.js';
import { createClient } from '../server/pipedrive/client.js';
import { createWriteClient } from '../server/queue/writeclient.js';
import * as actions from '../server/queue/actions.js';
import { clean, noteHtml, redFlags } from '../server/queue/text.js';

const NOW = '2026-12-30T09:00:00Z'; // a Wednesday

/**
 * A seeded, synced, set-up Northwind on the fake, with a first scan, served with writes on.
 * @param {{ writes?: boolean, wrap?: (f: typeof fetch) => typeof fetch, noDeletePermission?: boolean, timeoutMs?: number }} [o]
 */
async function world(o = {}) {
  const plan = buildPlan({ scanDay: '2026-12-30' });
  let clock = `${plan.d0}T09:00:00Z`;
  const fake = fakePipedrive({ now: () => clock, noDeletePermission: o.noDeletePermission });
  const writer = createClient({ token: 't', routes: SEED_ROUTES, fetch: fake.fetch });
  await seed(writer, plan, emptyState(plan), 'create', { save: () => {}, say: () => {}, sleep: async () => {}, sandboxDomain: 'northwind-sandbox' });
  clock = NOW;
  const f = o.wrap ? o.wrap(fake.fetch) : fake.fetch;
  let now = NOW;
  const app = await createApp({ dataDir: null, pipedriveToken: 'sandbox', fetch: f, now: () => now, writes: o.writes ?? true, writeGapMs: 0, writeTimeoutMs: o.timeoutMs ?? 2000 });
  const dash = await startDashboard({ app });
  const origin = dash.url.slice(0, -1);
  const swap = await fetch(dash.link(), { redirect: 'manual' });
  const cookie = String(swap.headers.get('set-cookie')).split(';')[0];
  const get = async (/** @type {string} */ p) => {
    const r = await fetch(origin + p, { headers: { cookie } });
    return { status: r.status, body: await r.json() };
  };
  const post = async (/** @type {string} */ p, /** @type {any} */ body, /** @type {Record<string, string>} */ extra = {}) => {
    const r = await fetch(origin + p, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json', ...extra }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  await app.syncNow();
  assert.equal(app.sync.status, 'done');
  const prop = (await get('/api/setup')).body;
  const proposal = prop.stages.find((/** @type {any} */ x) => x.name.untrusted_text === 'Proposal sent');
  const reasons = Object.fromEntries(prop.reasons.map((/** @type {any} */ r) => [r.reason.untrusted_text, r.group]));
  const sellers = prop.sellers.filter((/** @type {any} */ u) => u.sells).map((/** @type {any} */ u) => u.id);
  const dnc = [prop.labels.dnc.find((/** @type {any} */ l) => l.chosen).id];
  const customer = [prop.labels.customer.find((/** @type {any} */ l) => l.chosen).id];
  const r = await post('/api/setup', { stages: [proposal.id], reasons, sellers, dnc_labels: dnc, customer_labels: customer, features: [{ name: 'SSO', shipped_on: plan.features[0].shipped_on }] });
  assert.equal(r.body.ok, true);
  fake.calls.length = 0;
  const writes = () => fake.calls.filter((c) => !c.startsWith('GET'));
  return {
    plan, fake, app, dash, get, post, origin, cookie, writes,
    setNow: (/** @type {string} */ t) => { now = t; clock = t; },
    close: async () => { await dash.close(); await app.close(); },
  };
}

/** Findings the queue can take, biggest first. @param {Awaited<ReturnType<typeof world>>} w */
async function eligible(w) {
  const rows = (await w.get('/api/leaks')).body.rows;
  return rows.filter((/** @type {any} */ r) => ['Q1', 'L1', 'L2', 'L3'].includes(r.rule_id) && r.value_pence > 0);
}

test('flag off (M1): no queue, no propose_action, and the manifest still lists 6 tools', async (t) => {
  const app = await createApp({ dataDir: null, writes: false });
  t.after(() => app.close());
  const dash = await startDashboard({ app });
  t.after(() => dash.close());
  const origin = dash.url.slice(0, -1);
  const swap = await fetch(dash.link(), { redirect: 'manual' });
  const cookie = String(swap.headers.get('set-cookie')).split(';')[0];
  assert.equal((await fetch(`${origin}/api/queue`, { headers: { cookie } })).status, 404);
  const p = await fetch(`${origin}/api/queue/plan10`, { method: 'POST', headers: { cookie, origin, 'content-type': 'application/json' }, body: '{}' });
  assert.equal(p.status, 404);
  assert.equal(app.writeClient(), null);
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.ok(!manifest.tools.some((/** @type {any} */ x) => x.name === 'propose_action'));
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { registerTools } = await import('../server/tools/index.js');
  const server = new McpServer({ name: 't', version: '0' });
  registerTools(server, app, dash);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'c', version: '0' });
  await client.connect(b);
  t.after(() => client.close());
  const names = (await client.listTools()).tools.map((x) => x.name);
  assert.ok(!names.includes('propose_action'));
});

test('one yes, one task: the request matches the preview, lands as a task for the deal owner, and is in the ledger', async (t) => {
  const w = await world();
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = await w.post('/api/queue/propose', { finding_id: f.finding_id });
  assert.equal(p.status, 200, JSON.stringify(p.body));
  assert.equal(p.body.state, 'ready', p.body.reason);
  assert.equal(w.writes().length, 0, 'proposing writes nothing');
  assert.match(p.body.confirm, /^This adds 1 task in Pipedrive on ".+" for .+, due \w{3} \d{1,2} \w{3}\. Nothing is emailed\. You can undo it\.$/);
  const req = p.body.preview.request;
  assert.deepEqual(Object.keys(req).filter((k) => k !== 'participants'), ['subject', 'type', 'owner_id', 'deal_id', 'due_date', 'done', 'note']);
  assert.equal(req.type, 'task');
  assert.ok(req.subject.startsWith('Salvage: '));
  assert.equal(req.done, false);
  assert.match(req.note, /Added by Salvage after Mikes said yes on/);
  assert.match(req.note, new RegExp(`\\[rls:${p.body.id}\\]`));
  assert.equal(req.due_date, '2026-12-31', 'next working day');

  const ok = await w.post(`/api/queue/${p.body.id}/approve`, { nonce: p.body.preview.nonce, hash: p.body.preview.hash });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(ok.body.state, 'done');
  assert.deepEqual(w.writes(), ['POST /api/v2/activities'], 'exactly one write: the task');
  const task = w.fake.db.activities.find((/** @type {any} */ a) => a.id === ok.body.pipedrive_id);
  assert.equal(task.type, 'task');
  assert.equal(task.owner_id, req.owner_id);
  assert.equal(task.deal_id, f.deal_id);
  assert.equal(task.note, req.note, 'what was sent is what was previewed');
  const deal = w.fake.db.deals.find((/** @type {any} */ d) => d.id === f.deal_id);
  assert.equal(task.owner_id, deal.owner_id, 'for the deal owner');

  const led = actions.ledgerRows(w.app.real);
  assert.deepEqual(led.map((r) => r.call), ['approve', 'create']);
  assert.equal(led[1].said_yes, 'Mikes');
  assert.deepEqual(JSON.parse(String(led[1].undo_json)), { call: 'DELETE', path: `/api/v2/activities/${task.id}` });

  const again = await w.post(`/api/queue/${p.body.id}/approve`, { nonce: p.body.preview.nonce, hash: p.body.preview.hash });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'already_done');
  assert.equal(w.writes().length, 1, 'a double click sends nothing more');
  const dup = await w.post('/api/queue/propose', { finding_id: f.finding_id });
  assert.equal(dup.body.error, 'cooldown', 'a deal that just got a task is not offered again');
});

test('approval needs the right nonce, the previewed hash, a session and our origin', async (t) => {
  const w = await world();
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  const bad = await w.post(`/api/queue/${p.id}/approve`, { nonce: 'x'.repeat(22), hash: p.preview.hash });
  assert.equal(bad.status, 403);
  assert.equal(bad.body.error, 'bad_nonce');
  const noCookie = await fetch(`${w.origin}/api/queue/${p.id}/approve`, { method: 'POST', headers: { origin: w.origin, 'content-type': 'application/json' }, body: JSON.stringify({ nonce: p.preview.nonce, hash: p.preview.hash }) });
  assert.equal(noCookie.status, 401);
  const evil = await fetch(`${w.origin}/api/queue/${p.id}/approve`, { method: 'POST', headers: { cookie: w.cookie, origin: 'http://evil.example', 'content-type': 'application/json' }, body: JSON.stringify({ nonce: p.preview.nonce, hash: p.preview.hash }) });
  assert.equal(evil.status, 403);
  const form = await fetch(`${w.origin}/api/queue/${p.id}/approve`, { method: 'POST', headers: { cookie: w.cookie, origin: w.origin, 'content-type': 'text/plain' }, body: JSON.stringify({ nonce: p.preview.nonce, hash: p.preview.hash }) });
  assert.equal(form.status, 415);
  const hm = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: '0'.repeat(64) });
  assert.equal(hm.status, 409);
  assert.equal(hm.body.error, 'hash_mismatch');
  assert.equal((await w.get('/api/queue')).body.waiting[0].state, 'proposed', 'back to proposed: needs a fresh look');
  // The stored request was tampered with after the preview: refused too.
  const p2 = (await w.post(`/api/queue/${p.id}/refresh`, {})).body;
  assert.equal(p2.state, 'ready');
  w.app.real.run("UPDATE actions SET request_json = replace(request_json, 'task', 'call') WHERE id = ?", [p.id]);
  const tam = await w.post(`/api/queue/${p.id}/approve`, { nonce: p2.preview.nonce, hash: p2.preview.hash });
  assert.equal(tam.body.error, 'hash_mismatch');
  assert.equal(w.writes().length, 0);
});

test('the write client refuses anything but the 4 task calls, before the network', async () => {
  /** @type {string[]} */
  const seen = [];
  const wc = createWriteClient({ token: 't', fetch: async (u, i) => { seen.push(`${i?.method} ${u}`); return new Response('{}'); }, gapMs: 0, madeByUs: () => false });
  const raw = /** @type {any} */ (wc);
  assert.equal(raw.put, undefined);
  assert.equal(raw.patch, undefined);
  await assert.rejects(wc.deleteTask(5), /no record of Salvage making this task/);
  const { WRITE_ROUTES } = await import('../server/queue/writeclient.js');
  const c = createClient({ token: 't', routes: WRITE_ROUTES, fetch: async () => { seen.push('x'); return new Response('{}'); } });
  await assert.rejects(c.put('/api/v2/deals/1', { status: 'open' }), (e) => /** @type {any} */ (e).code === 'not_allowed');
  await assert.rejects(c.patch('/api/v2/deals/1', {}), (e) => /** @type {any} */ (e).code === 'not_allowed');
  await assert.rejects(c.post('/api/v1/notes', {}), (e) => /** @type {any} */ (e).code === 'retired_route' || /** @type {any} */ (e).code === 'not_allowed');
  await assert.rejects(c.post('/api/v2/deals', {}), (e) => /** @type {any} */ (e).code === 'not_allowed');
  assert.deepEqual(seen, [], 'no call left the building');
});

test('due dates spread at 3 per rep per working day; 15 open per rep; 60 writes a day', async (t) => {
  const w = await world();
  t.after(w.close);
  const plan = await w.post('/api/queue/plan10', {});
  assert.equal(plan.status, 200);
  assert.ok(plan.body.items.length > 0 && plan.body.items.length <= 10);
  assert.equal(w.writes().length, 0, 'planning writes nothing');
  /** @type {Map<string, number>} */
  const perDay = new Map();
  for (const it of plan.body.items.filter((/** @type {any} */ x) => x.state === 'ready')) {
    const fresh = (await w.post(`/api/queue/${it.id}/refresh`, {})).body;
    const r = await w.post(`/api/queue/${it.id}/approve`, { nonce: fresh.preview.nonce, hash: fresh.preview.hash });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const key = `${r.body.owner_id} ${r.body.due_date}`;
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
    const day = new Date(`${r.body.due_date}T12:00:00Z`).getUTCDay();
    assert.ok(day >= 1 && day <= 5, 'a working day');
  }
  assert.ok([...perDay.values()].every((n) => n <= 3), JSON.stringify([...perDay]));

  // Open cap: pretend this rep already has 15 open Salvage tasks.
  const any = /** @type {any} */ (w.app.real.all("SELECT * FROM actions WHERE state = 'done' LIMIT 1")[0]);
  for (let i = 0; i < 15; i++) {
    w.app.real.run("INSERT INTO actions (id, scan_id, finding_id, entity_key, rule_id, deal_id, owner_id, value_pence, kind, source, why_now, state, due_date, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [`a_cap${String(i).padStart(7, '0')}`, any.scan_id, any.finding_id, `x${i}`, 'Q1', 999000 + i, any.owner_id, 0, 'task', 'founder', 'x', 'done', '2026-12-31', NOW, NOW]);
  }
  const more = (await eligible(w)).filter((/** @type {any} */ r) => !w.app.real.all('SELECT 1 FROM actions WHERE deal_id = ?', [r.deal_id]).length);
  const sameRep = more.find((/** @type {any} */ r) => Number(w.fake.db.deals.find((/** @type {any} */ d) => d.id === r.deal_id).owner_id) === Number(any.owner_id));
  assert.ok(sameRep, 'a finding for the same rep');
  {
    const b = (await w.post('/api/queue/propose', { finding_id: sameRep.finding_id })).body;
    assert.equal(b.state, 'blocked');
    assert.match(b.reason, /already has 15 open Salvage tasks/);
  }

  // Day cap: 60 creates in the ledger today stops the 61st.
  const next = more.find((/** @type {any} */ r) => r !== sameRep && Number(w.fake.db.deals.find((/** @type {any} */ d) => d.id === r.deal_id).owner_id) !== Number(any.owner_id));
  assert.ok(next, 'a finding for another rep');
  {
    for (let i = 0; i < 60; i++) w.app.real.run("INSERT INTO ledger (action_id, call, at) VALUES ('a_fill', 'create', ?)", [NOW]);
    const it = (await w.post('/api/queue/propose', { finding_id: next.finding_id })).body;
    assert.equal(it.state, 'ready', it.reason);
    {
      const before = w.writes().length;
      const r = await w.post(`/api/queue/${it.id}/approve`, { nonce: it.preview.nonce, hash: it.preview.hash });
      assert.equal(r.body.error, 'day_cap');
      assert.equal(w.writes().length, before);
    }
  }
});

test('under 50 daily requests left: nothing is sent, with plain words', async (t) => {
  const w = await world();
  t.after(w.close);
  w.fake.dailyLeft = 40;
  await w.app.syncNow(); // the sync sees the header and remembers it for today
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  w.fake.calls.length = 0;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.status, 502);
  assert.equal(r.body.message, actions.COPY.floor);
  assert.deepEqual(w.writes(), [], 'no write');
  assert.equal((await w.get('/api/queue')).body.waiting[0].state, 'failed');
});

test('a timeout after Pipedrive made the task: found by its tag, never sent twice', async (t) => {
  let stall = false;
  const w = await world({
    timeoutMs: 100,
    wrap: (f) => async (u, i) => {
      const res = await f(u, i);
      // Pipedrive made it, but the answer never arrives in time.
      if (stall && i?.method === 'POST') {
        stall = false;
        await new Promise((_, rej) => i.signal?.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))));
      }
      return res;
    },
  });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  stall = true;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.state, 'done');
  assert.equal(w.writes().filter((c) => c === 'POST /api/v2/activities').length, 1, 'one POST only');
  assert.equal(w.fake.db.activities.filter((/** @type {any} */ a) => String(a.note ?? '').includes(`[rls:${p.id}]`)).length, 1);
});

test('a timeout where Pipedrive made nothing: failed, and a retry sends once', async (t) => {
  let drop = false;
  const w = await world({
    timeoutMs: 100,
    wrap: (f) => async (u, i) => {
      if (drop && i?.method === 'POST') {
        drop = false;
        return new Promise((_, rej) => i.signal?.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))));
      }
      return f(u, i);
    },
  });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  drop = true;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.status, 502);
  assert.equal(r.body.message, actions.COPY.timeout);
  const again = (await w.post(`/api/queue/${p.id}/refresh`, {})).body;
  assert.equal(again.state, 'ready');
  const r2 = await w.post(`/api/queue/${p.id}/approve`, { nonce: again.preview.nonce, hash: again.preview.hash });
  assert.equal(r2.body.state, 'done');
  assert.equal(w.fake.db.activities.filter((/** @type {any} */ a) => String(a.note ?? '').includes(`[rls:${p.id}]`)).length, 1);
});

test('429 on the write: nothing more is sent, the item says why', async (t) => {
  let block = false;
  const w = await world({
    wrap: (f) => async (u, i) => (block && i?.method === 'POST' ? new Response('{}', { status: 429, headers: { 'content-type': 'application/json', 'x-ratelimit-remaining': '0' } }) : f(u, i)),
  });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  block = true;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.body.message, actions.COPY.rate);
  assert.equal(w.fake.db.activities.filter((/** @type {any} */ a) => String(a.note ?? '').includes('[rls:')).length, 0);
  assert.equal(actions.ledgerRows(w.app.real).at(-1)?.call, 'create_failed');
});

test('undo: removes our task; a rep who ticked it gets asked about by name; a 403 explains itself', async (t) => {
  const w = await world();
  t.after(w.close);
  const [f1, f2] = await eligible(w);
  const send = async (/** @type {any} */ f) => {
    const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
    return (await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash })).body;
  };
  const a = await send(f1);
  const u = await w.post(`/api/queue/${a.id}/undo`, {});
  assert.equal(u.body.state, 'undone');
  assert.ok(w.fake.db.activities.find((/** @type {any} */ x) => x.id === a.pipedrive_id).is_deleted);
  assert.deepEqual(actions.ledgerRows(w.app.real).map((r) => r.call), ['approve', 'create', 'undo']);

  const b = await send(f2);
  const task = w.fake.db.activities.find((/** @type {any} */ x) => x.id === b.pipedrive_id);
  task.done = true;
  task.update_time = '2026-12-30T10:00:00Z';
  const ask = await w.post(`/api/queue/${b.id}/undo`, {});
  assert.equal(ask.status, 200);
  assert.equal(ask.body.needs_confirm, actions.COPY.changed(ask.body.rep.untrusted_text));
  assert.ok(!task.is_deleted, 'not removed without a second yes');
  const yes = await w.post(`/api/queue/${b.id}/undo`, { confirm: true });
  assert.equal(yes.body.state, 'undone');

  // Our own record says it's not ours: refused before the network.
  const wc = /** @type {any} */ (w.app.writeClient());
  await assert.rejects(wc.deleteTask(1), /no record of Salvage/);
});

test('undo without delete permission: the 403 copy, and the task stays', async (t) => {
  const w = await world({ noDeletePermission: true });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  const a = (await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash })).body;
  const u = await w.post(`/api/queue/${a.id}/undo`, {});
  assert.equal(u.status, 403);
  assert.equal(u.body.message, actions.COPY.undo403);
  assert.equal((await w.get('/api/queue')).body.done[0].state, 'done');
});

test('things that change after the preview: owner gone, a do-not-contact label, the finding dismissed', async (t) => {
  const w = await world();
  t.after(w.close);
  const [f1, f2, f3] = await eligible(w);
  const prop = async (/** @type {any} */ f) => (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  const a = await prop(f1);
  w.app.real.run('UPDATE users SET active = 0 WHERE id = ?', [a.owner_id]);
  const ra = await w.post(`/api/queue/${a.id}/approve`, { nonce: a.preview.nonce, hash: a.preview.hash });
  assert.equal(ra.body.error, 'blocked');
  assert.match(ra.body.message, /isn't an active Pipedrive user any more/);
  w.app.real.run('UPDATE users SET active = 1 WHERE id = ?', [a.owner_id]);

  const b = await prop(f2);
  const settings = JSON.parse(String(w.app.real.all('SELECT json FROM settings_versions ORDER BY version DESC LIMIT 1')[0].json));
  const deal = /** @type {any} */ (w.app.real.all('SELECT person_id FROM deals WHERE id = ?', [b.deal_id])[0]);
  assert.ok(deal.person_id != null);
  {
    w.app.real.run('UPDATE people SET label_ids = ? WHERE id = ?', [JSON.stringify(settings.skips.dnc_person_label_ids), deal.person_id]);
    const rb = await w.post(`/api/queue/${b.id}/approve`, { nonce: b.preview.nonce, hash: b.preview.hash });
    assert.equal(rb.body.error, 'blocked');
    assert.match(rb.body.message, /do not contact/);
  }

  const c = await prop(f3);
  await w.post(`/api/findings/${f3.finding_id}/dismiss`, { reason: 'bad_data' });
  const rc = await w.post(`/api/queue/${c.id}/approve`, { nonce: c.preview.nonce, hash: c.preview.hash });
  assert.equal(rc.body.error, 'expired');
  assert.equal(w.writes().length, 0, 'none of them sent');
});

test('Claude-written follow-ups: must cite evidence, right £, no links or prices; CRM text is escaped in the note', async (t) => {
  const w = await world();
  t.after(w.close);
  const rows = await eligible(w);
  const f = rows[0];
  const prop = (/** @type {any} */ o) => actions.propose(w.app.real, { finding_id: f.finding_id, source: 'claude', now: NOW, ...o });
  const noCite = prop({ why_now: `Quiet a while. ${f.money}.` });
  assert.equal(noCite.state, 'blocked');
  assert.match(String(noCite.reason), /names no evidence/);
  actions.reject(w.app.real, noCite.id, NOW);
  w.app.real.run("UPDATE actions SET updated_at = '2000-01-01' WHERE id = ?", [noCite.id]);

  const findingsRow = /** @type {any} */ (w.app.real.all('SELECT evidence_json FROM findings WHERE id = ?', [f.finding_id])[0]);
  const records = JSON.parse(String(findingsRow.evidence_json)).records ?? [];
  const cite = records[0] ? `${records[0].type} ${records[0].id}` : 'deal 0';
  const wrongMoney = prop({ why_now: `See ${cite}. Worth £1,234,567.`, draft: 'Hi, call me at +44 7700 900123 or see https://x.example. Our price is good.' });
  assert.equal(wrongMoney.state, 'blocked');
  assert.match(String(wrongMoney.reason), /says £1,234,567, but this finding is/);
  assert.match(String(wrongMoney.reason), /mentions money, a price or a discount/);
  assert.ok(wrongMoney.flags.length >= 2, JSON.stringify(wrongMoney.flags));

  // Escaping and invisible characters.
  assert.equal(clean('a​b‮c [x](http://y)'), 'abc x');
  const html = noteHtml({ whyNow: '<script>alert(1)</script> & "q"', draft: 'Hi <b>there</b>', footer: 'Jo.', endLine: 'end [rls:a_1]' });
  assert.ok(!html.includes('<script>') && !html.includes('<b>'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /DRAFT, NOT SENT\./);
  assert.deepEqual(redFlags('mail bob@evil.example now', { emails: ['ann@ok.example'] }).length, 1);
});

test('the ledger is append-only: no code updates or deletes it', () => {
  for (const file of ['../server/queue/actions.js', '../server/app/state.js', '../dashboard/server.js', '../server/db/store.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    assert.ok(!/UPDATE\s+ledger|DELETE\s+FROM\s+ledger/i.test(src), file);
  }
});

test('writes never run on the demo', async (t) => {
  const w = await world();
  t.after(w.close);
  await w.post('/api/view', { view: 'demo' });
  const q = await w.get('/api/queue');
  assert.equal(q.status, 409);
  assert.equal(q.body.error, 'demo');
  assert.equal(w.app.writeClient(), null);
});

test('propose_action (flag on): strict input, queues only, never writes to Pipedrive', async (t) => {
  const w = await world();
  t.after(w.close);
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
  const { registerTools } = await import('../server/tools/index.js');
  const server = new McpServer({ name: 't', version: '0' });
  registerTools(server, w.app, w.dash);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'c', version: '0' });
  await client.connect(b);
  t.after(() => client.close());
  assert.ok((await client.listTools()).tools.some((x) => x.name === 'propose_action'));
  const f = (await eligible(w))[0];
  const extra = await client.callTool({ name: 'propose_action', arguments: { finding_id: f.finding_id, kind: 'task', why_now: 'x', send_now: true } });
  assert.equal(extra.isError, true, 'no extra fields');
  const note = await client.callTool({ name: 'propose_action', arguments: { finding_id: f.finding_id, kind: 'note', why_now: 'x' } });
  assert.equal(note.isError, true, 'tasks only');
  const ok = await client.callTool({ name: 'propose_action', arguments: { finding_id: f.finding_id, kind: 'task', why_now: `Quiet since deal ${f.deal_id}.` } });
  assert.ok(!ok.isError, JSON.stringify(ok.content));
  assert.match(/** @type {any} */ (ok.structuredContent).dashboard_url, /focus=queue/);
  assert.equal(w.writes().length, 0);
});

test('audit fixes: odd pence, a stuck yes, owner change, ticked-done tasks free the cap, a new day lifts the floor', async (t) => {
  const w = await world();
  t.after(w.close);
  const rows = await eligible(w);

  // Odd pence: the founder's own why-now rounds to whole £ and must not block itself.
  const f0 = rows[0];
  w.app.real.run('UPDATE findings SET value_pence = value_pence + 56 WHERE id = ?', [f0.finding_id]);
  const odd = (await w.post('/api/queue/propose', { finding_id: f0.finding_id })).body;
  assert.equal(odd.state, 'ready', odd.reason);

  // A yes that never finished: after 2 minutes "Check again" settles it, and the retry finds the tag.
  const p = (await w.post('/api/queue/propose', { finding_id: rows[1].finding_id })).body;
  await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  const sent = /** @type {any} */ (w.app.real.all('SELECT pipedrive_id FROM actions WHERE id = ?', [p.id])[0]).pipedrive_id;
  w.app.real.run("UPDATE actions SET state = 'approved', pipedrive_id = NULL WHERE id = ?", [p.id]); // as if it crashed after the call
  w.setNow('2026-12-30T09:05:00Z');
  const q = (await w.get('/api/queue')).body;
  assert.ok(q.waiting.some((/** @type {any} */ x) => x.id === p.id && x.state === 'approved'), 'shown, not lost');
  const again = (await w.post(`/api/queue/${p.id}/refresh`, {})).body;
  assert.equal(again.state, 'ready');
  const before = w.writes().length;
  const done = (await w.post(`/api/queue/${p.id}/approve`, { nonce: again.preview.nonce, hash: again.preview.hash })).body;
  assert.equal(done.state, 'done');
  assert.equal(done.pipedrive_id, sent, 'found by its tag');
  assert.equal(w.writes().length, before, 'not sent twice');

  // Owner change after the preview: the new preview names the new owner.
  const c = (await w.post('/api/queue/propose', { finding_id: rows[2].finding_id })).body;
  const other = c.owner_id === 1 ? 2 : 1;
  w.app.real.run('UPDATE deals SET owner_id = ? WHERE id = ?', [other, c.deal_id]);
  const stale = await w.post(`/api/queue/${c.id}/approve`, { nonce: c.preview.nonce, hash: c.preview.hash });
  assert.equal(stale.body.error, 'stale');
  const c2 = (await w.post(`/api/queue/${c.id}/refresh`, {})).body;
  assert.equal(c2.owner_id, other);
  assert.equal(c2.preview.request.owner_id, other);

  // Ticked done in Pipedrive (seen by the sync): no longer open, so the cap frees up.
  const owner = done.owner_id;
  const openNow = () => Number(w.app.real.all("SELECT count(*) AS n FROM actions x WHERE x.owner_id = ? AND x.state = 'done' AND NOT EXISTS (SELECT 1 FROM activities t WHERE t.id = x.pipedrive_id AND t.done = 1)", [owner])[0].n);
  const n0 = openNow();
  w.fake.db.activities.find((/** @type {any} */ a) => a.id === sent).done = true;
  await w.app.syncNow();
  assert.equal(openNow(), n0 - 1);

  // Floor: under 50 yesterday, a new day starts clean.
  const wc = /** @type {any} */ (w.app.writeClient());
  wc.stats.daily_left = 10;
  const d = (await w.post('/api/queue/propose', { finding_id: rows[3].finding_id })).body;
  w.setNow('2026-12-31T09:00:00Z');
  const fresh = (await w.post(`/api/queue/${d.id}/refresh`, {})).body;
  const r = await w.post(`/api/queue/${d.id}/approve`, { nonce: fresh.preview.nonce, hash: fresh.preview.hash });
  assert.equal(r.body.state, 'done', JSON.stringify(r.body));
});

test('a reply whose body times out is a timeout (tag looked up), not "nothing was written"', async (t) => {
  let slow = false;
  const w = await world({
    timeoutMs: 100,
    wrap: (f) => async (u, i) => {
      const res = await f(u, i);
      if (slow && i?.method === 'POST') {
        slow = false;
        const text = await res.text();
        const body = new ReadableStream({
          start(ctrl) {
            i.signal?.addEventListener('abort', () => ctrl.error(Object.assign(new Error('t'), { name: 'TimeoutError' })));
            void text;
          },
        });
        return new Response(body, { status: 200, headers: res.headers });
      }
      return res;
    },
  });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  slow = true;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.body.state, 'done', JSON.stringify(r.body));
  assert.equal(w.fake.db.activities.filter((/** @type {any} */ a) => String(a.note ?? '').includes(`[rls:${p.id}]`)).length, 1);
});

test('audit round 2: our tag is not a touch, ids are not phones, ambiguous errors settle by tag, skip looks first', async (t) => {
  const { buildContext } = await import('../server/rules/context.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const note = noteHtml({ whyNow: 'x', draft: null, footer: null, endLine: 'Added by Salvage. [rls:a_0123456789]' });
  const ctx = buildContext(/** @type {any} */ ({ deals: [], people: [], orgs: [], users: [], stages: [], notes: [], leads: [], suppressions: [], changelog: [], features: [], activities: [{ id: 1, deal_id: 1, note, done: 1 }] }), defaultSettings(), '2026-12-30');
  assert.equal(ctx.activitiesByDeal.get(1)?.length ?? 0, 0, 'a task we wrote never counts as a touch');
  assert.deepEqual(redFlags('activities 1001 1002 1003 went unanswered', { emails: [] }), []);
  assert.equal(redFlags('call 07700 900123', { emails: [] }).length, 1);
  assert.deepEqual(redFlags('call 07700 900123', { emails: [], phones: ['07700900123'] }), []);

  let fail502 = false;
  const w = await world({ wrap: (f) => async (u, i) => {
    const res = await f(u, i);
    if (fail502 && i?.method === 'POST') { fail502 = false; return new Response('{"success":false}', { status: 502, headers: { 'content-type': 'application/json' } }); }
    return res;
  } });
  t.after(w.close);
  const [f1, f2] = await eligible(w);
  // 502 but the task was made: found by tag on the spot.
  const p = (await w.post('/api/queue/propose', { finding_id: f1.finding_id })).body;
  fail502 = true;
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.body.state, 'done', JSON.stringify(r.body));

  // A yes that crashed after the call; the founder presses "Not now": we look first and keep the task's undo.
  const q = (await w.post('/api/queue/propose', { finding_id: f2.finding_id })).body;
  await w.post(`/api/queue/${q.id}/approve`, { nonce: q.preview.nonce, hash: q.preview.hash });
  w.app.real.run("INSERT INTO ledger (action_id, call, at) VALUES (?, 'approve', ?)", [q.id, NOW]); // as if a later yes crashed mid-way
  w.app.real.run("UPDATE actions SET state = 'failed', pipedrive_id = NULL WHERE id = ?", [q.id]);
  const skip = await w.post(`/api/queue/${q.id}/reject`, {});
  assert.equal(skip.body.settled, true);
  assert.equal(skip.body.state, 'done', 'found in Pipedrive, so it is sent, with undo');
  assert.ok(skip.body.pipedrive_id > 0);
  assert.equal((await w.post(`/api/queue/${q.id}/undo`, {})).body.state, 'undone', 'and undo works on it');
});

// ---------- Security pass, 14 Dec: each runs the attack ----------

test('security: a deal that changes while the founder is looking is not written to', async (t) => {
  const w = await world();
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  assert.equal(p.state, 'ready', p.reason);
  // A sync lands mid-preview: the deal moved in Pipedrive. Same request bytes, same hash.
  w.app.real.run('UPDATE deals SET update_time = ? WHERE id = ?', ['2026-12-30T08:59:00Z', f.deal_id]);
  const r = await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash });
  assert.equal(r.status, 409);
  assert.equal(r.body.error, 'stale');
  assert.equal(w.writes().length, 0, 'nothing sent');
  // A deal that is no longer in the state the rule needs is held, not sent.
  const status = f.rule_id === 'Q1' ? 'won' : 'open';
  w.app.real.run('UPDATE deals SET status = ? WHERE id = ?', [status, f.deal_id]);
  const again = (await w.post(`/api/queue/${p.id}/refresh`, {})).body;
  assert.equal(again.state, 'blocked');
  assert.match(String(again.reason), new RegExp(`It is ${status} now`));
  assert.equal(w.writes().length, 0);
});

test('security: after a timeout, an activity that only quotes our tag is not taken as ours', async (t) => {
  let drop = false;
  const w = await world({
    timeoutMs: 100,
    wrap: (f) => async (u, i) => {
      if (drop && i?.method === 'POST') {
        drop = false;
        return new Promise((_, rej) => i.signal?.addEventListener('abort', () => rej(Object.assign(new Error('t'), { name: 'TimeoutError' }))));
      }
      return f(u, i);
    },
  });
  t.after(w.close);
  const f = (await eligible(w))[0];
  const p = (await w.post('/api/queue/propose', { finding_id: f.finding_id })).body;
  drop = true;
  assert.equal((await w.post(`/api/queue/${p.id}/approve`, { nonce: p.preview.nonce, hash: p.preview.hash })).status, 502);
  // Someone else's activity on the deal carries the same tag, to get undo to delete it.
  w.fake.db.activities.push({ id: 777_777, deal_id: f.deal_id, owner_id: 999, subject: 'Board meeting', type: 'meeting', done: false, note: `<p>Keep this.</p><p>[rls:${p.id}]</p>`, add_time: '2026-12-30T09:00:00Z', update_time: '2026-12-30T09:00:00Z' });
  const again = (await w.post(`/api/queue/${p.id}/refresh`, {})).body;
  assert.notEqual(again.state, 'done', 'not recorded as ours');
  assert.ok(!actions.ledgerRows(w.app.real).some((r) => r.call === 'create' && String(r.response_json).includes('777777')));
});

test('drafts: footer with name and company, US lines, no Salvage or heyife, sole-trader hold, country warning', async (t) => {
  const w = await world();
  t.after(w.close);
  const db = w.app.real;
  const { saveSettings, currentSettings } = await import('../server/app/scanner.js');
  const rows = await eligible(w);
  // Northwind's Q1 deals are in email fallback here, so the Q1 line is checked in recontact.test.js.
  const q1 = rows[0];
  const l1 = rows.find((/** @type {any} */ r) => r.deal_id !== q1.deal_id);
  assert.ok(q1 && l1, 'two lost-deal findings');
  const cite = (/** @type {any} */ f) => {
    const recs = JSON.parse(String(/** @type {any} */ (db.all('SELECT evidence_json FROM findings WHERE id = ?', [f.finding_id])[0]).evidence_json)).records ?? [];
    return `See ${recs[0].type} ${recs[0].id}. ${f.money}.`;
  };
  const prop = (/** @type {any} */ f, /** @type {string} */ draft) => actions.propose(db, { finding_id: f.finding_id, source: 'claude', why_now: cite(f), draft, now: NOW });
  const free = (/** @type {any} */ a) => { actions.reject(db, a.id, NOW); db.run("UPDATE actions SET updated_at = '2000-01-01' WHERE id = ?", [a.id]); };
  const noteOf = (/** @type {any} */ a) => String(a.preview.request.note);

  // No company name in settings yet: blocked with plain words.
  let a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'blocked');
  assert.match(String(a.reason), /Add your company name in Settings/);
  free(a);
  const s = /** @type {any} */ (currentSettings(db));
  saveSettings(db, { ...s, recontact: { ...s.recontact, company_name: 'Northwind Ledger' } }, NOW);

  a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'ready', String(a.reason));
  assert.match(noteOf(a), /, Northwind Ledger<br>If you&#39;d rather not hear from me, just reply no and I won&#39;t get in touch again\./);
  assert.ok(!/sales email/.test(noteOf(a)), 'no US line for a non-US contact');
  free(a);
  // The founder's own footer replaces the default on lost-deal rules.
  const s1 = /** @type {any} */ (currentSettings(db));
  saveSettings(db, { ...s1, recontact: { ...s1.recontact, footer: 'Not for you? Reply no and that is the last you hear from us.' } }, NOW);
  a = prop(l1, 'Hi, we have moved on a lot since we last spoke.');
  assert.equal(a.state, 'ready', String(a.reason));
  assert.match(noteOf(a), /Northwind Ledger<br>Not for you\? Reply no and that is the last you hear from us\./);
  free(a);

  // Drafts never mention Salvage or heyife.
  a = prop(q1, 'Hi, our Salvage scan flagged this. More at heyife.io.');
  assert.equal(a.state, 'blocked');
  assert.match(String(a.reason), /mentions Salvage or heyife/);
  free(a);

  // US contact: blocked without a postal address; with one, the address and the sales-email line follow.
  const deal = /** @type {any} */ (db.all('SELECT org_id, person_id FROM deals WHERE id = ?', [q1.deal_id])[0]);
  db.run('UPDATE orgs SET country = ? WHERE id = ?', ['United States', deal.org_id]);
  a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'blocked');
  assert.match(String(a.reason), /Add your postal address in Settings to send this to a US contact\./);
  free(a);
  const s2 = /** @type {any} */ (currentSettings(db));
  saveSettings(db, { ...s2, recontact: { ...s2.recontact, postal_address: '1 High Street, Leeds LS1 1AA' } }, NOW);
  a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'ready', String(a.reason));
  assert.match(noteOf(a), /from us\.<br>1 High Street, Leeds LS1 1AA<br>This is a sales email from Northwind Ledger\./);
  free(a);

  // Country warning: the person's field first, amber for Germany; a warning, not a block.
  db.run('UPDATE people SET country = ? WHERE id = ?', ['Germany', deal.person_id]);
  a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'ready', String(a.reason));
  assert.deepEqual(a.warnings, ['Consent rules are stricter in this country. Check before sending.']);
  assert.ok(!/sales email/.test(noteOf(a)), 'the person field wins over the org field');
  free(a);

  // Sole trader: an org with no company word is held until the founder confirms, once per org.
  db.run("UPDATE orgs SET name = 'Jo Bloggs Design' WHERE id = ?", [deal.org_id]);
  a = prop(q1, 'Hi, just checking in on the proposal.');
  assert.equal(a.state, 'blocked');
  assert.match(String(a.reason), /sole trader/);
  assert.equal((await w.post(`/api/queue/${a.id}/company`, {})).status, 400, 'needs the confirm');
  const ok = await w.post(`/api/queue/${a.id}/company`, { confirm: true });
  assert.equal(ok.body.state, 'ready', String(ok.body.reason));
  assert.equal(w.writes().length, 0, 'confirming writes nothing to Pipedrive');

  // The reps' note says to log a no within 10 working days.
  assert.match(actions.COPY.repsNote(2), /within 10 working days/);
});
