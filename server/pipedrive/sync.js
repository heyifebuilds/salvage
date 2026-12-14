// Pipedrive connector, part 2: the backfill. List endpoints only, one call at a time, cursor pages
// of 500 (v1 offset pages for notes). Each page and its cursor are saved in one transaction, so a
// killed sync resumes at the page it stopped on with no duplicate rows. A budget 429 stops the run;
// it resumes next time. Each run is a full backfill: when it finishes, rows it didn't see are
// retired (deals marked deleted), so a deal deleted in Pipedrive leaves the £.

import { upsert, retireUnseen } from '../db/store.js';
import { mapDeal, mapActivity, mapNote, mapPerson, mapOrg, mapStage } from './map.js';
import { log } from '../log.js';
import { READ_ROUTES } from './client.js';

/** Lite, 1 seat: 30,000 tokens a day × the default 25% share. Plan and seats come from the v2 interview. */
export const DEFAULT_TOKEN_CAP = 7500;

const DEAL_FIELDS = 'last_incoming_mail_time,last_outgoing_mail_time,email_messages_count,source_lead_id,first_won_time';

/** Steps in order. kind v2 = cursor paging, v1 = offset paging. */
export const STEPS = [
  { name: 'users', path: '/api/v1/users', kind: 'v1', map: (/** @type {any} */ u) => ({ id: Number(u.id), name: u.name == null ? null : String(u.name), active: Boolean(u.active_flag) }), table: 'users', query: {} },
  { name: 'stages', path: '/api/v2/stages', kind: 'v2', map: mapStage, table: 'stages', query: {} },
  { name: 'deals', path: '/api/v2/deals', kind: 'v2', map: (/** @type {any} */ d) => mapDeal(d), table: 'deals', query: { include_fields: DEAL_FIELDS } },
  { name: 'archived_deals', path: '/api/v2/deals/archived', kind: 'v2', map: (/** @type {any} */ d) => mapDeal(d, { archived: true }), table: 'deals', query: { include_fields: DEAL_FIELDS } },
  { name: 'persons', path: '/api/v2/persons', kind: 'v2', map: mapPerson, table: 'people', query: {} },
  { name: 'organizations', path: '/api/v2/organizations', kind: 'v2', map: mapOrg, table: 'orgs', query: {} },
  { name: 'activities', path: '/api/v2/activities', kind: 'v2', map: mapActivity, table: 'activities', query: {} },
  { name: 'notes', path: '/api/v1/notes', kind: 'v1', map: mapNote, table: 'notes', query: {} },
];

/**
 * Run or resume the backfill.
 * @param {import('./client.js').PipedriveClient} client
 * @param {import('../db/engine.js').Db} db
 * @param {{ now?: () => string, sleep?: (ms: number) => Promise<void>, tokenCap?: number, campaigns?: boolean }} [o]
 *   campaigns: the account has Pipedrive Campaigns, so persons carry marketing_status (Spec: only ask then).
 *   tokenCap: our own share of today's budget (Spec: api_budget_share of the plan's budget). The run
 *   stops with own_cap when today's spend reaches it, and resumes on the next sync.
 * @returns {Promise<{ run_id: number, status: 'done' | 'stopped', records: number, tokens: number, error?: string, held_until?: string }>}
 */
export async function syncPipedrive(client, db, o = {}) {
  const now = o.now ?? (() => new Date().toISOString());
  let run = db.all("SELECT * FROM sync_runs WHERE source = 'pipedrive' AND status IN ('running', 'stopped') ORDER BY id DESC LIMIT 1")[0];
  // Hold after Pipedrive said stop: hammering a spent budget or a Cloudflare block makes it worse.
  // budget_429: wait for the next day. cloudflare_403: wait 24 hours. No call is made while held.
  const held = run ? holdFor(run, now()) : null;
  if (held) {
    log('sync.held', { code: held.code, until: held.until });
    return { run_id: Number(run.id), status: 'stopped', records: Number(run.records), tokens: 0, error: held.code, held_until: held.until };
  }
  if (!run) {
    db.run("INSERT INTO sync_runs (source, started_at, status, cursor_json) VALUES ('pipedrive', ?, 'running', ?)", [now(), JSON.stringify({ step: 0, cursor: null })]);
    run = db.all('SELECT * FROM sync_runs ORDER BY id DESC LIMIT 1')[0];
  } else {
    db.run("UPDATE sync_runs SET status = 'running', error = NULL WHERE id = ?", [run.id]);
  }
  const runId = Number(run.id);
  /** refresh: the second pass over the deal lists has started (see below) */
  /** @type {{ step: number, cursor: string | number | null, refresh?: boolean }} */
  let pos = JSON.parse(String(run.cursor_json));
  let records = Number(run.records);
  const tokensBefore = client.stats.tokens;
  let tokensSaved = client.stats.tokens;

  const cap = o.tokenCap ?? DEFAULT_TOKEN_CAP;
  const today = () => String(now()).slice(0, 10);
  const spentToday = () => Number(db.all('SELECT coalesce(sum(tokens), 0) AS t FROM sync_spend WHERE day = ?', [today()])[0].t);
  const costOf = (/** @type {string} */ path) => READ_ROUTES.find((r) => r.method === 'GET' && r.path.test(path))?.cost ?? 20;
  const dealsStep = STEPS.findIndex((s) => s.name === 'deals');
  const afterDeals = STEPS.findIndex((s) => s.name === 'archived_deals') + 1;
  /** steps already restarted after an expired cursor in this call: once each, never a loop */
  const restarted = new Set();
  try {
    while (pos.step < STEPS.length) {
      const step = STEPS[pos.step];
      if (spentToday() + costOf(step.path) > cap) throw Object.assign(new Error('Our own share of today\'s API budget is used'), { code: 'own_cap' });
      const query = { limit: 500, ...step.query, ...(step.name === 'persons' && o.campaigns ? { include_fields: 'marketing_status' } : {}), ...(step.kind === 'v2' ? { cursor: pos.cursor ?? undefined } : { start: pos.cursor ?? 0 }) };
      let json;
      try {
        json = await getWithBurstRetry(client, step.path, query, o.sleep);
      } catch (e) {
        // A saved cursor can expire while a run is paused. Pipedrive answers 400: read this list
        // again from its start (rows are upserted, so nothing doubles) rather than stop for good.
        const err = /** @type {any} */ (e);
        if (!(pos.cursor != null && err.code === 'api_error' && err.status === 400) || restarted.has(pos.step)) throw e;
        restarted.add(pos.step);
        log('sync.cursor_restart', { step: pos.step });
        pos = { step: pos.step, cursor: null, refresh: pos.refresh };
        continue;
      }
      const rows = (json.data ?? []).map(step.map);
      const next = step.kind === 'v2'
        ? json.additional_data?.next_cursor ?? null
        : json.additional_data?.pagination?.more_items_in_collection ? json.additional_data.pagination.next_start : null;
      /** @type {typeof pos} */
      let newPos = next == null ? { step: pos.step + 1, cursor: null, refresh: pos.refresh } : { step: pos.step, cursor: next, refresh: pos.refresh };
      // The refresh pass ends after the deal lists.
      if (newPos.refresh && newPos.step === afterDeals) newPos = { step: STEPS.length, cursor: null, refresh: true };
      // A run that started over 12 hours ago (it hit a cap and resumed another day): read the deal
      // lists again before retiring unseen rows, so deals deleted while it was paused leave the £ now.
      const startRefresh = newPos.step === STEPS.length && !newPos.refresh && Date.parse(now()) - Date.parse(String(run.started_at)) > 12 * 3_600_000;
      if (startRefresh) newPos = { step: dealsStep, cursor: null, refresh: true };
      const spent = client.stats.tokens - tokensSaved;
      const total = pos.refresh ? records : records + rows.length;
      db.tx(() => {
        upsert(db, { [step.table]: rows }, runId);
        if (startRefresh) db.run('UPDATE deals SET seen_run = NULL WHERE seen_run = ?', [runId]);
        db.run('UPDATE sync_runs SET cursor_json = ?, records = ?, tokens_used = tokens_used + ? WHERE id = ?', [JSON.stringify(newPos), total, spent, runId]);
        db.run('INSERT INTO sync_spend (day, tokens) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET tokens = tokens + excluded.tokens', [today(), spent]);
      });
      records = total;
      tokensSaved = client.stats.tokens;
      pos = newPos;
      log('sync.page', { step: step.name, rows: rows.length });
    }
    const tokens = client.stats.tokens - tokensBefore;
    db.tx(() => {
      retireUnseen(db, runId);
      db.run("UPDATE sync_runs SET status = 'done', finished_at = ? WHERE id = ?", [now(), runId]);
    });
    return { run_id: runId, status: 'done', records, tokens };
  } catch (e) {
    const err = /** @type {any} */ (e);
    const tokens = client.stats.tokens - tokensBefore;
    const unsaved = client.stats.tokens - tokensSaved;
    db.tx(() => {
      db.run("UPDATE sync_runs SET status = 'stopped', error = ?, stopped_at = ?, tokens_used = tokens_used + ? WHERE id = ?", [String(err.code ?? 'error'), now(), unsaved, runId]);
      db.run('INSERT INTO sync_spend (day, tokens) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET tokens = tokens + excluded.tokens', [today(), unsaved]);
    });
    log('sync.stopped', { code: String(err.code ?? 'error'), step: pos.step });
    if (err.code === 'shape_mismatch') throw err;
    return { run_id: runId, status: 'stopped', records, tokens, error: String(err.code ?? 'error') };
  }
}

/**
 * A burst 429 is short-lived: wait and retry the same page, up to 3 times. A budget 429 is not retried.
 * @param {import('./client.js').PipedriveClient} client @param {string} path @param {Record<string, any>} query
 * @param {((ms: number) => Promise<void>) | undefined} sleep
 */
async function getWithBurstRetry(client, path, query, sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.get(path, query);
    } catch (e) {
      if (/** @type {any} */ (e).code !== 'burst_429' || attempt >= 3) throw e;
      await sleep(2000 * (attempt + 1));
    }
  }
}

/**
 * Is a stopped run still on hold? budget_429 holds until the next UTC day; cloudflare_403 for 24 hours.
 * @param {Record<string, unknown>} run
 * @param {string} nowIso
 * @returns {{ code: string, until: string } | null}
 */
export function holdFor(run, nowIso) {
  if (run.status !== 'stopped' || !run.stopped_at) return null;
  const at = String(run.stopped_at);
  let until = null;
  if (run.error === 'budget_429') until = new Date(Date.parse(at.slice(0, 10) + 'T00:00:00Z') + 86_400_000).toISOString();
  else if (run.error === 'cloudflare_403') until = new Date(Date.parse(at) + 86_400_000).toISOString();
  if (!until || Date.parse(nowIso) >= Date.parse(until)) return null;
  return { code: String(run.error), until };
}
