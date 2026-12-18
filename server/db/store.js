// Reads and writes the neutral CRM model and scans. The only SQL outside engine.js.

import { readFileSync } from 'node:fs';

const SCHEMA = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');

/** Columns added after a table first shipped. CREATE TABLE IF NOT EXISTS skips old tables, so add them here. */
const ADDED = [
  ['sync_runs', 'stopped_at', 'TEXT'],
  ['deals', 'title', 'TEXT'],
  ['users', 'name', 'TEXT'],
  ['scans', 'meta_json', 'TEXT'],
  // The deal's status and update_time when the preview was built (Security pass, 14 Dec).
  ['actions', 'deal_basis', 'TEXT'],
  ['people', 'country', 'TEXT'],
  ['orgs', 'country', 'TEXT'],
  // Pipeline review (0.1.6): the close date and owner in each day's snapshot, to see slips and moves.
  ['deal_snapshots', 'expected_close_date', 'TEXT'],
  ['deal_snapshots', 'owner_id', 'INTEGER'],
  // The deal's own page in CRMs whose links can't be built from the id (HubSpot, Attio, Close).
  ['deals', 'url', 'TEXT'],
];

/** @param {import('./engine.js').Db} db */
export function migrate(db) {
  db.exec(SCHEMA);
  for (const [table, col, type] of ADDED) {
    if (!db.all(`PRAGMA table_info(${table})`).some((r) => r.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  }
  // Dismissals made before 0.1.5 lived only on their finding: keep the latest one per record and rule.
  db.exec(`INSERT OR IGNORE INTO dismissals (entity_key, rule_id, reason, finding_id, scan_id, at)
    SELECT entity_key, CASE WHEN dismissed_reason IN ('bad_data', 'not_real') THEN '*' ELSE rule_id END, dismissed_reason, id, scan_id, NULL FROM findings
    WHERE dismissed_reason IS NOT NULL AND id = (SELECT max(f2.id) FROM findings f2 WHERE f2.entity_key = findings.entity_key AND f2.rule_id = findings.rule_id AND f2.dismissed_reason IS NOT NULL)`);
  // And the newest record-level answer per record, whatever rule it was under, so a later
  // rule-level answer on the same rule doesn't hide it.
  db.exec(`INSERT OR IGNORE INTO dismissals (entity_key, rule_id, reason, finding_id, scan_id, at)
    SELECT entity_key, '*', dismissed_reason, id, scan_id, NULL FROM findings
    WHERE dismissed_reason IN ('bad_data', 'not_real') AND id = (SELECT max(f2.id) FROM findings f2 WHERE f2.entity_key = findings.entity_key AND f2.dismissed_reason IN ('bad_data', 'not_real'))`);
}

const j = (/** @type {unknown} */ v) => JSON.stringify(v ?? []);
const b = (/** @type {unknown} */ v) => (v ? 1 : 0);

/**
 * @param {import('./engine.js').Db} db
 * @param {number | null} [seenRun] the sync run that saw these rows
 * @param {{ deals?: (import('../crm/model.js').Deal & Record<string, any>)[], activities?: import('../crm/model.js').Activity[], notes?: import('../crm/model.js').Note[], people?: (import('../crm/model.js').Person & { name?: string, marketing_status?: string | null })[], orgs?: (import('../crm/model.js').Org & { name?: string })[], stages?: { id: number, pipeline_id: number, name: string, order_nr?: number }[], users?: { id: number, name?: string | null, active: boolean }[] }} rows
 */
export function upsert(db, rows, seenRun = null) {
  for (const d of rows.deals ?? []) {
    db.run(`INSERT OR REPLACE INTO deals (id, title, org_id, person_id, owner_id, pipeline_id, stage_id, status, value, currency, lost_reason, lost_time, won_time,
      close_time, stage_change_time, expected_close_date, add_time, update_time, origin, channel, channel_id, source_lead_id, label_ids,
      last_incoming_mail_time, last_outgoing_mail_time, email_messages_count, is_archived, is_deleted, raw_json, seen_run, url)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [
      d.id, d.title ?? null, d.org_id, d.person_id, d.owner_id, d.pipeline_id ?? null, d.stage_id, d.status, d.value, d.currency, d.lost_reason, d.lost_time, d.won_time,
      d.close_time ?? null, d.stage_change_time, d.expected_close_date ?? null, d.add_time, d.update_time ?? null, d.origin ?? null, d.channel ?? null,
      d.channel_id ?? null, d.source_lead_id ?? null, j(d.label_ids), d.last_incoming_mail_time ?? null, d.last_outgoing_mail_time ?? null,
      d.email_messages_count ?? null, b(d.is_archived), b(d.is_deleted), d.raw_json ?? (d.custom_fields ? JSON.stringify({ custom_fields: d.custom_fields }) : null), seenRun,
      typeof d.url === 'string' && /^https:\/\//.test(d.url) ? d.url : null,
    ]);
  }
  for (const a of rows.activities ?? []) {
    db.run(`INSERT OR REPLACE INTO activities (id, deal_id, person_id, org_id, subject, done, due_date, marked_as_done_time, add_time, note, seen_run)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`, [a.id, a.deal_id, a.person_id, a.org_id, a.subject, b(a.done), a.due_date ?? null, a.marked_as_done_time, a.add_time, a.note ?? null, seenRun]);
  }
  for (const n of rows.notes ?? []) {
    db.run('INSERT OR REPLACE INTO notes (id, deal_id, person_id, org_id, content, add_time, seen_run) VALUES (?,?,?,?,?,?,?)', [n.id, n.deal_id, n.person_id, n.org_id, n.content, n.add_time, seenRun]);
  }
  for (const p of rows.people ?? []) {
    db.run('INSERT OR REPLACE INTO people (id, name, emails, org_id, label_ids, marketing_status, country, seen_run) VALUES (?,?,?,?,?,?,?,?)', [p.id, p.name ?? null, j(p.emails), p.org_id, j(p.label_ids), p.marketing_status ?? null, p.country ?? null, seenRun]);
  }
  for (const o of rows.orgs ?? []) {
    db.run('INSERT OR REPLACE INTO orgs (id, name, label_ids, country, seen_run) VALUES (?,?,?,?,?)', [o.id, o.name ?? null, j(o.label_ids), o.country ?? null, seenRun]);
  }
  for (const s of rows.stages ?? []) {
    db.run('INSERT OR REPLACE INTO stages (id, pipeline_id, name, order_nr, seen_run) VALUES (?,?,?,?,?)', [s.id, s.pipeline_id, s.name, s.order_nr ?? null, seenRun]);
  }
  for (const u of rows.users ?? []) {
    db.run('INSERT OR REPLACE INTO users (id, name, active, seen_run) VALUES (?,?,?,?)', [u.id, u.name ?? null, b(u.active), seenRun]);
  }
}

const num = (/** @type {unknown} */ v) => (v == null ? null : Number(v));
const arr = (/** @type {unknown} */ v) => (v ? JSON.parse(String(v)) : []);

/** Custom fields kept from the deal's raw JSON, if any. @param {unknown} raw */
function customFields(raw) {
  if (raw == null) return {};
  try {
    const cf = JSON.parse(String(raw))?.custom_fields;
    return cf && typeof cf === 'object' ? { custom_fields: cf } : {};
  } catch {
    return {};
  }
}

/**
 * Load the neutral CRM model the rules read.
 * @param {import('./engine.js').Db} db
 * @returns {import('../crm/model.js').Crm}
 */
export function loadCrm(db) {
  return {
    deals: db.all('SELECT * FROM deals ORDER BY id').map((r) => ({
      id: Number(r.id), title: /** @type {string | null} */ (r.title), org_id: num(r.org_id), person_id: num(r.person_id), owner_id: num(r.owner_id), stage_id: num(r.stage_id),
      status: /** @type {any} */ (r.status), value: num(r.value), currency: /** @type {string | null} */ (r.currency),
      lost_reason: /** @type {any} */ (r.lost_reason), lost_time: /** @type {any} */ (r.lost_time), won_time: /** @type {any} */ (r.won_time),
      stage_change_time: /** @type {any} */ (r.stage_change_time), add_time: String(r.add_time),
      last_incoming_mail_time: /** @type {any} */ (r.last_incoming_mail_time), last_outgoing_mail_time: /** @type {any} */ (r.last_outgoing_mail_time),
      email_messages_count: num(r.email_messages_count), is_archived: Boolean(r.is_archived), is_deleted: Boolean(r.is_deleted),
      ...(r.expected_close_date != null ? { expected_close_date: String(r.expected_close_date) } : {}),
      ...customFields(r.raw_json),
    })),
    activities: db.all('SELECT * FROM activities ORDER BY id').map((r) => ({
      id: Number(r.id), deal_id: num(r.deal_id), person_id: num(r.person_id), org_id: num(r.org_id), subject: /** @type {any} */ (r.subject),
      done: Boolean(r.done), add_time: String(r.add_time), marked_as_done_time: /** @type {any} */ (r.marked_as_done_time),
      due_date: /** @type {any} */ (r.due_date), note: /** @type {any} */ (r.note),
    })),
    notes: db.all('SELECT * FROM notes ORDER BY id').map((r) => ({
      id: Number(r.id), deal_id: num(r.deal_id), person_id: num(r.person_id), org_id: num(r.org_id), content: /** @type {any} */ (r.content), add_time: String(r.add_time),
    })),
    people: db.all('SELECT * FROM people ORDER BY id').map((r) => ({
      id: Number(r.id), name: /** @type {string | null} */ (r.name), org_id: num(r.org_id), emails: arr(r.emails), label_ids: arr(r.label_ids),
      ...(r.marketing_status != null ? { marketing_status: String(r.marketing_status) } : {}),
    })),
    orgs: db.all('SELECT * FROM orgs ORDER BY id').map((r) => ({ id: Number(r.id), name: r.name == null ? null : String(r.name), label_ids: arr(r.label_ids) })),
  };
}

/**
 * Save a scan and its findings. Returns the scan id.
 * @param {import('./engine.js').Db} db
 * @param {ReturnType<typeof import('../scan.js').runScan>} scan
 * @param {string} runAt ISO
 * @param {Record<string, unknown>} [meta] counts and flags only, never CRM text
 */
export function saveScan(db, scan, runAt, meta = {}) {
  return db.tx(() => {
    db.run('INSERT INTO scans (run_at, as_of, settings_version, headline_idle_pence, headline_leaking_pence, untracked_pence, sift_passed, meta_json) VALUES (?,?,?,?,?,?,?,?)', [
      runAt, scan.as_of, scan.settings_version, scan.headline.idle_pence, scan.headline.leaking_pence, scan.headline.untracked_pence, b(scan.sift.passed),
      JSON.stringify({ email_coverage: scan.email_coverage, feature_warnings: scan.feature_warnings, ...meta }),
    ]);
    const id = Number(db.all('SELECT max(id) AS id FROM scans')[0].id);
    for (const it of scan.items) {
      db.run('INSERT INTO findings (scan_id, rule_id, entity_key, bucket, value_pence, confidence, evidence_json, inferred) VALUES (?,?,?,?,?,?,?,?)', [
        id, it.rule_id, it.entity_key, it.bucket, it.value_pence, it.finding.confidence,
        JSON.stringify({
          records: it.finding.records, numbers: it.finding.numbers, also_matched: it.also_matched, listed_reason: it.listed_reason,
          deal_id: it.finding.deal_id, org_id: it.finding.org_id, owner_id: it.finding.owner_id, label: it.finding.label, quote: it.finding.quote,
          full_value_pence: it.full_value_pence,
        }),
        b(it.finding.inferred),
      ]);
    }
    // "Not right?" carries forward: dismissed before (for any rule, or for this rule) stays dismissed.
    const match = "d.entity_key = findings.entity_key AND d.rule_id IN ('*', findings.rule_id)";
    db.run(`UPDATE findings SET dismissed_reason = (SELECT d.reason FROM dismissals d WHERE ${match} ORDER BY d.rule_id = '*' DESC LIMIT 1)
      WHERE scan_id = ? AND EXISTS (SELECT 1 FROM dismissals d WHERE ${match})`, [id]);
    return id;
  });
}

/**
 * Today's snapshot of every deal (our own history: Pipedrive keeps history per deal only).
 * @param {import('./engine.js').Db} db @param {string} day YYYY-MM-DD
 */
export function snapshotDeals(db, day) {
  db.run(`INSERT OR REPLACE INTO deal_snapshots (snapshot_date, deal_id, status, stage_id, value, lost_reason, expected_close_date, owner_id)
    SELECT ?, id, status, stage_id, value, lost_reason, expected_close_date, owner_id FROM deals WHERE is_deleted = 0`, [day]);
}

/**
 * After a complete backfill: anything that run didn't see is gone from the CRM. Deals are kept and
 * marked deleted (so history still explains old scans); the rest is removed.
 * @param {import('./engine.js').Db} db @param {number} runId
 */
export function retireUnseen(db, runId) {
  db.run('UPDATE deals SET is_deleted = 1 WHERE seen_run IS NOT ?', [runId]);
  for (const t of ['activities', 'notes', 'people', 'orgs', 'stages', 'users']) db.run(`DELETE FROM ${t} WHERE seen_run IS NOT ?`, [runId]);
}

/**
 * How much of the team the token can see: owners with deals in view vs active users.
 * A token that sees every seller's deals gets no warning.
 * @param {import('./engine.js').Db} db
 * @param {number[]} sellers user ids ticked as sellers; empty means every active user
 */
export function visibility(db, sellers = []) {
  // With no seller list (Quick setup not done), every active user counts, as the Spec's default.
  const active = db.all('SELECT id FROM users WHERE active = 1').map((r) => Number(r.id));
  const team = sellers.length ? sellers : active;
  const seen = new Set(db.all('SELECT DISTINCT owner_id FROM deals WHERE is_deleted = 0 AND owner_id IS NOT NULL').map((r) => Number(r.owner_id)));
  const seenSellers = team.filter((id) => seen.has(id)).length;
  return { sellers_total: team.length, sellers_seen: seenSellers, partial: team.length > 0 && seenSellers < team.length };
}
