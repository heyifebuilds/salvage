// All clients in one view, for a fractional sales leader who runs Salvage for several companies.
// Each client keeps its own data folder (SALVAGE_DATA_DIR) inside one parent folder
// (SALVAGE_CLIENTS_DIR). This opens each client's database to read only and counts the same review
// for each: one row per client. Nothing is written, and nothing is mixed: each client's money stays
// in its own currency and is never added to another's.

import { readdirSync, lstatSync } from 'node:fs';
import { join } from 'node:path';
import { openDbReadOnly } from '../db/engine.js';
import { reviewFromDb } from './load.js';
import { stalledDeals, changesSince, crmCheck, REVIEW_DEFAULTS } from './review.js';
import { addDays, localDate } from '../util/dates.js';

export const CLIENTS_MAX = 50;

/**
 * @typedef {object} ClientRow
 * @property {string} client the folder's name
 * @property {'ok' | 'no_scan' | 'needs_update' | 'unreadable'} state
 * @property {string | null} crm
 * @property {boolean} [demo] the made-up demo company, not a client
 * @property {string | null} as_of
 * @property {number | null} days_since_scan
 * @property {string | null} currency
 * @property {{ count: number, value: number } | null} open
 * @property {{ count: number, value: number, share: number } | null} stalled
 * @property {{ won: number, lost: number, new_deals: number, slipped: number | null } | null} week
 * @property {{ no_close_date: number, no_next_step: number | null, close_date_passed: number } | null} check shares of open deals, 0..1
 */

/**
 * @param {string} dir the parent folder
 * @param {{ now: string }} o ISO time; each client's today is taken in its own time zone
 * @returns {Promise<{ dir: string, clients: ClientRow[], more: number }>}
 */
export async function clientsOverview(dir, o) {
  /** @type {string[]} */
  let names = [];
  try {
    names = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .filter((n) => lstatSync(join(dir, n, 'salvage.sqlite'), { throwIfNoEntry: false })?.isFile())
      .sort((a, b) => a.localeCompare(b));
  } catch {
    names = [];
  }
  /** @type {ClientRow[]} */
  const clients = [];
  for (const name of names.slice(0, CLIENTS_MAX)) clients.push(await oneClient(name, join(dir, name, 'salvage.sqlite'), o.now));
  // Biggest stalled share first: the client that needs a call this week is at the top.
  clients.sort((a, b) => (b.stalled?.share ?? -1) - (a.stalled?.share ?? -1) || a.client.localeCompare(b.client));
  return { dir, clients, more: Math.max(0, names.length - CLIENTS_MAX) };
}

/** @param {string} name @param {string} path @param {string} now @returns {Promise<ClientRow>} */
async function oneClient(name, path, now) {
  /** @type {ClientRow} */
  const row = { client: name, state: 'unreadable', crm: null, as_of: null, days_since_scan: null, currency: null, open: null, stalled: null, week: null, check: null };
  let db = null;
  try {
    db = await openDbReadOnly(path);
    db.all('SELECT name FROM sqlite_master LIMIT 1'); // not a database: throws, so the row says unreadable
    let loaded;
    try {
      loaded = reviewFromDb(db);
    } catch {
      // A folder from an older Salvage: opening Salvage on it once brings it up to date.
      return { ...row, state: 'needs_update' };
    }
    if (!loaded) return { ...row, state: 'no_scan' };
    const inp = loaded.input;
    const s = stalledDeals(inp, REVIEW_DEFAULTS);
    const c = changesSince(inp, addDays(inp.asOf, -6)); // the last 7 days, the scan day included
    const k = crmCheck(inp, REVIEW_DEFAULTS);
    const share = (/** @type {string} */ key) => k.checks.find((x) => x.key === key)?.share ?? 0;
    const today = localDate(now, inp.timeZone);
    const days = Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${inp.asOf}T00:00:00Z`)) / 86_400_000);
    return {
      client: name,
      state: 'ok',
      crm: loaded.crm,
      demo: loaded.demo,
      as_of: inp.asOf,
      days_since_scan: Number.isFinite(days) ? Math.max(0, days) : null,
      currency: inp.currency,
      open: s.open,
      stalled: { count: s.count, value: s.value, share: s.share_of_open_value },
      week: { won: c.won.count, lost: c.lost.count, new_deals: c.new_deals.count, slipped: c.from_copy ? c.from_copy.slipped.length : null },
      check: { no_close_date: share('no_close_date'), close_date_passed: share('close_date_passed'), no_next_step: k.next_step_known ? share('no_next_step') : null },
    };
  } catch {
    return row;
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}
