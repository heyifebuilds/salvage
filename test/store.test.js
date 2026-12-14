// The database round trip: what the rules read back is what was stored, on both engines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../server/db/engine.js';
import { migrate, upsert, loadCrm, saveScan, snapshotDeals } from '../server/db/store.js';
import { buildPlan, simulate } from '../scripts/northwind/plan.js';
import { runScan } from '../server/scan.js';

for (const engine of ['node:sqlite', 'sql.js']) {
  test(`Northwind round trip through the database (${engine})`, async (t) => {
    if (engine === 'sql.js') process.env.SALVAGE_FORCE_ENGINE = 'sql.js';
    t.after(() => { delete process.env.SALVAGE_FORCE_ENGINE; });
    const db = await openDb(':memory:');
    assert.equal(db.engine, engine);
    migrate(db);
    const plan = buildPlan({ scanDay: '2026-12-30' });
    const sim = simulate(plan);
    db.tx(() => upsert(db, sim.crm));
    const crm = loadCrm(db);
    assert.deepEqual(crm, sim.crm);
    const scan = runScan(crm, sim.settings, '2026-12-30');
    assert.equal(scan.headline.total_pence, 15_450_000);
    const id = saveScan(db, scan, '2026-12-30T09:00:00Z');
    assert.equal(Number(db.all('SELECT sum(value_pence) AS s FROM findings WHERE scan_id = ?', [id])[0].s), 15_450_000);
    snapshotDeals(db, '2026-12-30');
    assert.equal(Number(db.all('SELECT count(*) AS n FROM deal_snapshots')[0].n), 300);
    db.close();
  });
}

test('a failed transaction leaves nothing behind', async () => {
  const db = await openDb(':memory:');
  migrate(db);
  assert.throws(() => db.tx(() => {
    db.run("INSERT INTO orgs (id, name, label_ids) VALUES (1, 'a', '[]')");
    throw new Error('boom');
  }));
  assert.equal(Number(db.all('SELECT count(*) AS n FROM orgs')[0].n), 0);
});

test('sql.js keeps the database file: committed rows survive a reopen, rolled back ones do not, file is 0600', async (t) => {
  process.env.SALVAGE_FORCE_ENGINE = 'sql.js';
  const dir = mkdtempSync(join(tmpdir(), 'salvage-'));
  t.after(() => { delete process.env.SALVAGE_FORCE_ENGINE; rmSync(dir, { recursive: true, force: true }); });
  const file = join(dir, 'salvage.sqlite');
  const db = await openDb(file);
  assert.equal(db.engine, 'sql.js');
  migrate(db);
  db.tx(() => db.run("INSERT INTO orgs (id, name, label_ids) VALUES (1, 'a', '[]')"));
  assert.throws(() => db.tx(() => {
    db.run("INSERT INTO orgs (id, name, label_ids) VALUES (2, 'b', '[]')");
    throw new Error('boom');
  }));
  db.run("INSERT INTO orgs (id, name, label_ids) VALUES (3, 'c', '[]')");
  // No close: a crash after the last write must not lose it.
  const again = await openDb(file);
  assert.deepEqual(again.all('SELECT id FROM orgs ORDER BY id').map((r) => Number(r.id)), [1, 3]);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['salvage.sqlite'], 'no temp file left behind');
  again.close();
  db.close();
});

test('migrate adds columns that older local databases lack', async () => {
  const db = await openDb(':memory:');
  db.exec(`CREATE TABLE sync_runs (id INTEGER PRIMARY KEY, source TEXT NOT NULL, started_at TEXT NOT NULL, finished_at TEXT,
    status TEXT NOT NULL DEFAULT 'running', cursor_json TEXT, records INTEGER NOT NULL DEFAULT 0, tokens_used INTEGER NOT NULL DEFAULT 0, error TEXT)`);
  db.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, active INTEGER NOT NULL DEFAULT 1, seen_run INTEGER)');
  migrate(db);
  migrate(db);
  const cols = (/** @type {string} */ t) => db.all(`PRAGMA table_info(${t})`).map((r) => r.name);
  assert.ok(cols('sync_runs').includes('stopped_at'));
  assert.ok(cols('users').includes('name'));
  assert.ok(cols('deals').includes('title'));
  assert.ok(cols('scans').includes('meta_json'));
});
