#!/usr/bin/env node
// Seed Northwind Ledger into the Pipedrive developer sandbox (build brief step 1).
//
//   node scripts/seed-pipedrive.js --scan-day 2026-12-30 --phase create --dry-run
//   node scripts/seed-pipedrive.js --scan-day 2026-12-30 --phase email-list   (D-1 drafts, writes fixtures/northwind/d-minus-1-<day>.md)
//   PIPEDRIVE_SANDBOX_TOKEN=... PIPEDRIVE_SANDBOX_DOMAIN=<sandbox company domain> \
//     node scripts/seed-pipedrive.js --scan-day 2026-12-30 --phase create --live
// It refuses to write unless the token's company domain equals PIPEDRIVE_SANDBOX_DOMAIN.
//   ... --phase move-d0 --live     (on D0 = scan day minus 15: starts the Q1 clock)
//   ... --phase move-d6 --live     (on D6)
//   ... --phase changelog          (writes the 24-item CHANGELOG.md for this scan day)
//
// Writes fixtures/northwind/planted-<scan-day>.json: every planted record id with its rule, bucket and £.
// Only ever point this at the sandbox token, never a real company's.

import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { buildPlan } from './northwind/plan.js';
import { seed, emptyState, emailList, emailDraftsMarkdown, SEED_ROUTES } from './northwind/seed.js';
import { fakePipedrive } from './northwind/fake-pipedrive.js';
import { changelogMarkdown } from './northwind/changelog.js';
import { createClient } from '../server/pipedrive/client.js';

const { values } = parseArgs({
  options: { 'scan-day': { type: 'string' }, phase: { type: 'string', default: 'create' }, live: { type: 'boolean', default: false }, 'dry-run': { type: 'boolean', default: false } },
});
const scanDay = values['scan-day'];
if (!scanDay || !/^\d{4}-\d{2}-\d{2}$/.test(scanDay)) {
  console.error('Give --scan-day YYYY-MM-DD (D0 is 15 days before it).');
  process.exit(2);
}
const plan = buildPlan({ scanDay });
const phase = /** @type {any} */ (values.phase);

if (phase === 'email-list') {
  // The D-1 sheet: 6 draft emails with To, Bcc and the steps. Deal links once the create phase has run.
  const planted = new URL(`../fixtures/northwind/planted-${scanDay}.json`, import.meta.url);
  /** @type {any} */
  let seeded = null;
  try {
    seeded = existsSync(planted) ? JSON.parse(readFileSync(planted, 'utf8')) : null;
  } catch {
    console.error(`Can't read ${fileURLToPath(planted)}: it may be cut short. Writing the drafts without deal links.`);
  }
  // Only a finished create phase has every deal; a crashed one may have saved stages and orgs only.
  if (seeded && !seeded.phases_done?.includes('create')) seeded = null;
  const out = new URL(`../fixtures/northwind/d-minus-1-${scanDay}.md`, import.meta.url);
  mkdirSync(new URL('../fixtures/northwind/', import.meta.url), { recursive: true });
  writeFileSync(out, emailDraftsMarkdown(plan, seeded));
  console.log(`Email these ${emailList(plan).length} people the day before ${plan.d0}, Bcc each deal's Smart Bcc address:`);
  for (const r of emailList(plan)) console.log(`  ${r.name} <${r.email}>  (${r.deal})`);
  console.log(`Drafts and steps: ${fileURLToPath(out)}${seeded ? '' : '\nNo deal links yet: finish --phase create --live first, then run this again. Each email needs its deal to exist for its Smart Bcc address.'}`);
  process.exit(0);
}
if (phase === 'changelog') {
  const out = new URL(`../fixtures/northwind/CHANGELOG-${scanDay}.md`, import.meta.url);
  mkdirSync(new URL('../fixtures/northwind/', import.meta.url), { recursive: true });
  writeFileSync(out, changelogMarkdown(plan));
  console.log(`Wrote ${fileURLToPath(out)}`);
  process.exit(0);
}
if (!['create', 'move-d0', 'move-d6'].includes(phase)) {
  console.error('--phase is create, move-d0, move-d6, email-list or changelog');
  process.exit(2);
}
if (values.live === values['dry-run']) {
  console.error('Pass exactly one of --live or --dry-run.');
  process.exit(2);
}

const dir = new URL('../fixtures/northwind/', import.meta.url);
const file = new URL(`planted-${scanDay}.json`, dir);
let state = existsSync(file) && values.live ? JSON.parse(readFileSync(file, 'utf8')) : emptyState(plan);
const save = values.live ? (/** @type {any} */ s) => { mkdirSync(dir, { recursive: true }); writeFileSync(file, JSON.stringify(s, null, 2) + '\n'); } : () => {};

let client;
if (values.live) {
  const token = process.env.PIPEDRIVE_SANDBOX_TOKEN;
  if (!token || !process.env.PIPEDRIVE_SANDBOX_DOMAIN) {
    console.error('Set PIPEDRIVE_SANDBOX_TOKEN and PIPEDRIVE_SANDBOX_DOMAIN (the sandbox company domain, e.g. the part before .pipedrive.com).');
    process.exit(2);
  }
  client = createClient({ token, routes: SEED_ROUTES, gapMs: 250, stopBelow: 50 });
} else {
  const fake = fakePipedrive();
  client = createClient({ token: 'dry-run', routes: SEED_ROUTES, fetch: fake.fetch });
  if (phase !== 'create') await seed(client, plan, state, 'create', { save, say: () => {}, sandboxDomain: 'northwind-sandbox' });
}

console.log(`Northwind seed, phase ${phase}, scan day ${scanDay}, D0 ${plan.d0}${values.live ? '' : ' (dry run, nothing sent)'}`);
const sandboxDomain = values.live ? String(process.env.PIPEDRIVE_SANDBOX_DOMAIN) : 'northwind-sandbox';
const res = await seed(client, plan, state, phase, { save, say: (l) => console.log(`  ${l}`), sandboxDomain }).catch((e) => {
  console.error(e.message);
  process.exit(e.code === 'not_the_sandbox' || e.code === 'no_sandbox_domain' ? 4 : 1);
});
console.log(`Done: ${res.calls} calls, about ${res.tokens} API tokens.${values.live ? ` State: ${file.pathname}` : ''}`);
if (state.company) console.log(`Sandbox company: ${state.company}`);
