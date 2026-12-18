// Money shows in the CRM's own currency: picked from the deals (tie or none: the Pipedrive user's
// default), counted without a rate, and written with that currency's sign everywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../server/db/engine.js';
import { migrate, upsert } from '../server/db/store.js';
import { accountCurrency, alignCurrency, currentSettings, saveSettings, scanAndSave } from '../server/app/scanner.js';
import { revealModel, leakRows } from '../server/view/report.js';
import { codeWhyNow } from '../server/queue/actions.js';
import { money, roughK, amountsIn } from '../server/money/format.js';
import { moneyIn } from '../server/queue/text.js';
import { defaultSettings } from '../server/settings/schema.js';
import { deal } from './helpers.js';

const lost = (/** @type {number} */ id, /** @type {string} */ currency, value = 5000) =>
  deal({ id, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', value, currency });

/** @param {any[]} deals @param {string | null} [userDefault] */
async function dbWith(deals, userDefault = null) {
  const db = await openDb(':memory:');
  migrate(db);
  db.tx(() => upsert(db, { deals }));
  if (userDefault) db.run("INSERT INTO meta (key, value) VALUES ('pipedrive_currency', ?)", [userDefault]);
  return db;
}

test('format: whole units with the currency sign, British digits', () => {
  assert.equal(money(15_450_000, 'GBP'), '£154,500');
  assert.equal(money(15_450_000, 'USD'), '$154,500');
  assert.equal(money(600_000, 'EUR'), '€6,000');
  assert.equal(money(0, 'USD'), '$0');
  assert.equal(roughK(4_100_000, 'USD'), '$41k');
  assert.equal(roughK(4_100_000, 'GBP'), '£41k');
  assert.equal(money(100, 'nonsense'), '£1');
});

test('money in text: any sign or ISO code, and no false hits on SSO or Q1', () => {
  assert.deepEqual(amountsIn('£6,000 and $6,000 and US$1,200.50 and €41k'), [600_000, 600_000, 120_050, 4_100_000]);
  assert.deepEqual(amountsIn('USD 6,000 then 2,500 EUR'), [600_000, 250_000]);
  assert.deepEqual(amountsIn('Lost for SSO 7 times in Q1 2026. Proposal sent 28 Nov.'), []);
  assert.deepEqual(moneyIn('$6,​000'), [600_000]);
});

test('base currency: most deals win, a tie goes to the user default, no deals means the default', async () => {
  assert.equal(accountCurrency(await dbWith([lost(1, 'USD'), lost(2, 'USD'), lost(3, 'GBP')], 'GBP')), 'USD');
  assert.equal(accountCurrency(await dbWith([lost(1, 'USD'), lost(2, 'EUR')], 'EUR')), 'EUR');
  assert.equal(accountCurrency(await dbWith([], 'CAD')), 'CAD');
  assert.equal(accountCurrency(await dbWith([])), 'GBP');
  // The sandbox case: the user's default is USD but every deal is in GBP. GBP wins, no rate needed.
  assert.equal(accountCurrency(await dbWith([lost(1, 'GBP'), lost(2, 'GBP')], 'USD')), 'GBP');
});

test('a USD team sees dollars: counted without a rate, $ on the reveal, the list and the task note', async () => {
  const db = await dbWith([lost(1, 'USD', 9000), lost(2, 'USD', 6000), lost(3, 'GBP', 1000)], 'USD');
  saveSettings(db, { ...defaultSettings(), base_currency: accountCurrency(db), lost_reasons: { map: { Timing: 'timing' } } }, '2026-12-14T09:00:00Z');
  const id = scanAndSave(db, { now: '2026-12-14T09:00:00Z', asOf: '2026-12-14' });
  const r = /** @type {any} */ (revealModel(db, id));
  assert.equal(r.currency, 'USD');
  assert.equal(r.big, '$15,000');
  assert.match(r.under, /^\$0 leaking now · \$15,000 stalled/);
  assert.doesNotMatch(JSON.stringify(r), /£/);
  const rows = leakRows(db, id).rows;
  assert.equal(rows.find((x) => x.deal_id === 1)?.money, '$9,000');
  // The GBP deal has no rate: listed at $0, not counted.
  assert.equal(rows.find((x) => x.deal_id === 3)?.money, '$0');
  const f = { rule_id: 'L1', value_pence: 900_000, currency: 'USD', numbers: { reason_group: 'timing', lost_on: '2026-06-01' } };
  assert.match(codeWhyNow(/** @type {any} */ (f)), /\$9,000\.$/);
});

test('a setup saved in GBP before 0.1.3 moves to the CRM currency, unless rates were set', async () => {
  const db = await dbWith([lost(1, 'USD'), lost(2, 'USD')], 'USD');
  saveSettings(db, defaultSettings(), '2026-12-14T09:00:00Z');
  assert.equal(alignCurrency(db, '2026-12-15T09:00:00Z'), true);
  assert.equal(currentSettings(db)?.base_currency, 'USD');
  assert.equal(alignCurrency(db, '2026-12-15T09:00:00Z'), false, 'once only');
  const withRates = await dbWith([lost(1, 'USD')], 'USD');
  saveSettings(withRates, { ...defaultSettings(), fx_rates: { USD: 0.79 } }, '2026-12-14T09:00:00Z');
  assert.equal(alignCurrency(withRates, '2026-12-15T09:00:00Z'), false);
  assert.equal(currentSettings(withRates)?.base_currency, 'GBP');
});
