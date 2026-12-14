#!/usr/bin/env node
// Sync the Northwind sandbox, scan it, and compare with planted.json (build brief step 2 gate).
//
//   PIPEDRIVE_SANDBOX_TOKEN=... node scripts/check-scan.js --scan-day 2026-12-30
//
// A Pipedrive reply that doesn't match the Spec is saved under fixtures/recorded/ and the run stops.

import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildPlan, northwindSettings } from './northwind/plan.js';
import { createClient } from '../server/pipedrive/client.js';
import { syncPipedrive } from '../server/pipedrive/sync.js';
import { openDb } from '../server/db/engine.js';
import { migrate, loadCrm, saveScan, snapshotDeals, visibility } from '../server/db/store.js';
import { localDate } from '../server/util/dates.js';
import { runScan } from '../server/scan.js';
import { money } from '../server/money/format.js';
import { checkScan, M1_GOLDEN } from './check-scan-lib.js';

const { values } = parseArgs({ options: { 'scan-day': { type: 'string' }, db: { type: 'string' }, 'as-of': { type: 'string' } } });
const scanDay = values['scan-day'];
if (!scanDay) {
  console.error('Give --scan-day YYYY-MM-DD (the one the seed used).');
  process.exit(2);
}
const token = process.env.PIPEDRIVE_SANDBOX_TOKEN;
if (!token) {
  console.error('Set PIPEDRIVE_SANDBOX_TOKEN (the sandbox token only).');
  process.exit(2);
}
const state = JSON.parse(readFileSync(new URL(`../fixtures/northwind/planted-${scanDay}.json`, import.meta.url), 'utf8'));
const plan = buildPlan({ scanDay });
const asOf = values['as-of'] ?? scanDay;

const db = await openDb(values.db ?? join(tmpdir(), `salvage-northwind-${scanDay}.sqlite`));
migrate(db);
try {
  const res = await syncPipedrive(createClient({ token, gapMs: 100 }), db);
  console.log(`Sync ${res.status}: ${res.records} records, about ${res.tokens} API tokens${res.error ? `, stopped: ${res.error}` : ''}`);
  if (res.status !== 'done') process.exit(1);
} catch (e) {
  const err = /** @type {any} */ (e);
  if (err.code !== 'shape_mismatch') throw e;
  const dir = new URL('../fixtures/recorded/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  const file = new URL(`${err.kind}-${new Date().toISOString().slice(0, 10)}.json`, dir);
  writeFileSync(file, JSON.stringify(err.sample, null, 2) + '\n');
  console.error(`Stopped: ${err.message}. Saved the reply to ${file.pathname}. Check it against the Spec before going on.`);
  process.exit(3);
}

const settings = northwindSettings(plan, { proposalStageId: state.ids.stages['Proposal sent'], dncLabelId: state.ids.labels.person_dnc, customerLabelId: state.ids.labels.org_customer });
const scan = runScan(loadCrm(db), settings, asOf);
saveScan(db, scan, new Date().toISOString());
snapshotDeals(db, localDate(new Date().toISOString(), settings.time_zone)); // the day the data was read, not --as-of
const check = checkScan(scan, state, state.ids.deals, M1_GOLDEN);
const vis = visibility(db, [...new Set(Object.values(state.ids.users).map(Number))]); // the 4 Northwind sellers
if (vis.partial) console.log(`Seeing deals from ${vis.sellers_seen} of ${vis.sellers_total} reps.`);
console.log(`Headline ${money(scan.headline.total_pence, settings.base_currency)} from ${scan.headline.counted_findings} findings. Email coverage ${scan.email_coverage.with_email} of ${scan.email_coverage.open}. Sift ${scan.sift.passed ? 'passed' : 'FAILED'}.`);
if (check.passed) console.log('check-scan: PASS. Every planted leak found, every trap held.');
else {
  console.log(`check-scan: FAIL (${check.errors.length})`);
  for (const e of check.errors) console.log(`  ${e}`);
}
db.close();
process.exit(check.passed ? 0 : 1);
