// The read for every CRM but Pipedrive (which has its own resumable sync in server/pipedrive/).
// HubSpot, Attio and Close have no daily token budget to pace across days, so each sync is one
// full pull: the connector reads everything and maps it into the neutral model, then one
// transaction saves it and retires what the pull didn't see (deals marked deleted). A failed
// pull saves nothing, so the last good copy stays as it was.

import { upsert, retireUnseen } from '../db/store.js';
import { idMap } from './ids.js';
import { applyReasonField } from './derive.js';
import { log } from '../log.js';

/**
 * What a connector's readAll returns: rows in the neutral model, plus what setup needs.
 * Deals may carry `url` (the "Open in <CRM>" link) and `raw_json` with `reason_values`
 * ({ field key: text }) when the lost reason comes from a field the founder picks in setup.
 * @typedef {object} ReadResult
 * @property {any[]} deals
 * @property {any[]} activities
 * @property {any[]} notes
 * @property {any[]} people
 * @property {any[]} orgs
 * @property {{ id: number, pipeline_id: number, name: string, order_nr?: number }[]} stages
 * @property {{ id: number, name: string | null, active: boolean }[]} users
 * @property {{ person: { id: number, label: string }[], org: { id: number, label: string }[] }} labels
 * @property {{ key: string, title: string }[]} [reason_fields] fields that may hold the lost reason (setup question)
 * @property {string | null} [default_reason_field] the field to use until the founder picks one
 * @property {string | null} [currency] the account's default currency, ISO 4217
 */

/**
 * @typedef {object} Connector
 * @property {string} kind 'hubspot' | 'attio' | 'close'
 * @property {string} name shown to people: 'HubSpot'
 * @property {(o: { token: string, fetch?: typeof fetch, sleep?: (ms: number) => Promise<void> }) => import('./http.js').HttpClient} createClient
 * @property {(client: import('./http.js').HttpClient, ids: import('./ids.js').IdMap, o: { now: string }) => Promise<ReadResult>} readAll
 */

/**
 * @param {Connector} connector
 * @param {import('./http.js').HttpClient} client
 * @param {import('../db/engine.js').Db} db
 * @param {{ now?: () => string }} [o]
 * @returns {Promise<{ run_id: number, status: 'done' | 'stopped', records: number, tokens: number, error?: string }>}
 */
export async function syncCrm(connector, client, db, o = {}) {
  const now = o.now ?? (() => new Date().toISOString());
  db.run("INSERT INTO sync_runs (source, started_at, status, cursor_json) VALUES (?, ?, 'running', NULL)", [connector.kind, now()]);
  const runId = Number(db.all('SELECT max(id) AS id FROM sync_runs')[0].id);
  try {
    const r = await connector.readAll(client, idMap(db, connector.kind), { now: now() });
    const records = r.deals.length + r.activities.length + r.notes.length + r.people.length + r.orgs.length;
    db.tx(() => {
      upsert(db, { deals: r.deals, activities: r.activities, notes: r.notes, people: r.people, orgs: r.orgs, stages: r.stages, users: r.users }, runId);
      retireUnseen(db, runId);
      const meta = (/** @type {string} */ k, /** @type {string} */ v) => db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [k, v]);
      meta('crm', connector.kind);
      meta('labels', JSON.stringify(r.labels));
      meta('crm_reason_fields', JSON.stringify(r.reason_fields ?? []));
      if (r.currency && /^[A-Z]{3}$/.test(r.currency)) meta('crm_currency', r.currency);
      // The founder's pick wins; until then the connector's own default.
      const picked = db.all("SELECT value FROM meta WHERE key = 'crm_reason_field'")[0]?.value;
      const field = picked != null ? String(picked) : r.default_reason_field ?? null;
      if (field != null) applyReasonField(db, field);
      db.run("UPDATE sync_runs SET status = 'done', finished_at = ?, records = ?, tokens_used = ? WHERE id = ?", [now(), records, client.stats.calls, runId]);
    });
    log('sync.done', { crm: connector.kind, records, calls: client.stats.calls });
    return { run_id: runId, status: 'done', records, tokens: client.stats.calls };
  } catch (e) {
    const code = String(/** @type {any} */ (e)?.code ?? 'api_error');
    db.run("UPDATE sync_runs SET status = 'stopped', error = ?, stopped_at = ?, tokens_used = ? WHERE id = ?", [code, now(), client.stats.calls, runId]);
    log('sync.stopped', { crm: connector.kind, code });
    return { run_id: runId, status: 'stopped', records: 0, tokens: client.stats.calls, error: code };
  }
}
