// All clients in one view: one row per client folder, read only, each in its own currency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb, openDbReadOnly } from '../server/db/engine.js';
import { migrate } from '../server/db/store.js';
import { loadDemo } from '../server/app/scanner.js';
import { clientsOverview } from '../server/review/clients.js';
import { clientsText } from '../server/review/text.js';

test('clients overview: a row per client, never written to, odd folders said plainly', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'salvage-clients-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Brackets need escaping in Markdown, and unlike | they are allowed in Windows folder names.
  mkdirSync(join(dir, 'Northwind [Ltd]'));
  const demo = await openDb(join(dir, 'Northwind [Ltd]', 'salvage.sqlite'));
  loadDemo(demo);
  demo.close();
  mkdirSync(join(dir, 'Acme'));
  const empty = await openDb(join(dir, 'Acme', 'salvage.sqlite'));
  migrate(empty);
  empty.close();
  mkdirSync(join(dir, 'Broken'));
  writeFileSync(join(dir, 'Broken', 'salvage.sqlite'), 'not a database');
  mkdirSync(join(dir, 'No data here'));
  const before = readFileSync(join(dir, 'Northwind [Ltd]', 'salvage.sqlite'));
  const mtime = statSync(join(dir, 'Northwind [Ltd]', 'salvage.sqlite')).mtimeMs;

  const o = await clientsOverview(dir, { now: '2026-12-18T12:00:00Z' });
  assert.equal(o.clients[0].demo, true, 'a copy of the demo is marked as one');
  assert.deepEqual(o.clients.map((c) => [c.client, c.state]), [['Northwind [Ltd]', 'ok'], ['Acme', 'no_scan'], ['Broken', 'unreadable']]);
  const nw = o.clients[0];
  assert.equal(nw.currency, 'GBP');
  assert.equal(nw.as_of, '2026-12-14');
  assert.equal(nw.days_since_scan, 4);
  assert.ok(nw.stalled && nw.stalled.count > 0);
  assert.ok(nw.week && nw.week.slipped != null && nw.week.slipped > 0);
  assert.deepEqual(readFileSync(join(dir, 'Northwind [Ltd]', 'salvage.sqlite')), before, 'the client file is unchanged');
  assert.equal(statSync(join(dir, 'Northwind [Ltd]', 'salvage.sqlite')).mtimeMs, mtime);

  const said = clientsText(o).join('\n');
  assert.match(said, /^\*\*3 clients\*\*/);
  assert.ok(said.includes('| "Northwind \\[Ltd\\]" (demo company, made up) | Pipedrive | £43,000 (17%), 10 deals | £259,900, 60 | 0 new, 2 won, 0 lost, 12 slipped | 15% | 37% | 14 Dec 2026 |'), said);
  assert.match(said, /\| "Acme" \| \| No scan yet \|/);
  assert.match(said, /\| "Broken" \| \| Couldn’t read this folder \|/);
});

test('clients overview: the read-only database refuses writes', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'salvage-ro-'));
  const db = await openDb(join(dir, 'salvage.sqlite'));
  migrate(db);
  db.close();
  const ro = await openDbReadOnly(join(dir, 'salvage.sqlite'));
  // Close before removing: Windows won't delete a folder with an open file in it.
  t.after(() => { ro.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.throws(() => ro.run("INSERT INTO meta (key, value) VALUES ('x', '1')"));
  assert.throws(() => ro.exec('DELETE FROM meta'));
});

test('clients overview: a missing parent folder gives no rows, not an error', async () => {
  const o = await clientsOverview(join(tmpdir(), 'salvage-nowhere-xyz'), { now: '2026-12-18T12:00:00Z' });
  assert.deepEqual(o.clients, []);
  assert.match(clientsText(o)[0], /^No client folders/);
});
