// One scan, end to end on a database: read the CRM tables, run the rules, save the scan with its
// counts-only meta. Also the settings versions and the demo company.

import { addReviewHistory } from '../demo/review-history.js';
import { loadCrm, saveScan, snapshotDeals, visibility, migrate, upsert } from '../db/store.js';
import { runScan } from '../scan.js';
import { localDate, addMonths } from '../util/dates.js';
import { defaultSettings, checkSettings } from '../settings/schema.js';
import { buildPlan, simulate } from '../demo/northwind.js';
import { log } from '../log.js';
import { crmKind, crmName } from '../crm/names.js';

/** @typedef {import('../db/engine.js').Db} Db */
/** @typedef {import('../settings/schema.js').Settings} Settings */

/**
 * The latest saved settings version, or null before Quick setup.
 * @param {Db} db
 * @returns {Settings | null}
 */
export function currentSettings(db) {
  const r = db.all('SELECT json FROM settings_versions ORDER BY version DESC LIMIT 1')[0];
  return r ? JSON.parse(String(r.json)) : null;
}

/**
 * Save a new settings version after the Sift checks. Returns the version number.
 * @param {Db} db @param {Settings} settings @param {string} now ISO
 */
export function saveSettings(db, settings, now) {
  const stageIds = db.all('SELECT id FROM stages').map((r) => Number(r.id));
  const errs = checkSettings(settings, stageIds.length ? { stageIds } : {});
  if (errs.length) throw Object.assign(new Error(errs.join('; ')), { code: 'settings_refused', reasons: errs });
  const prev = Number(db.all('SELECT coalesce(max(version), 0) AS v FROM settings_versions')[0].v);
  const version = prev + 1;
  const s = { ...settings, version };
  db.run('INSERT INTO settings_versions (version, json, approved_at, sift_result) VALUES (?,?,?,?)', [version, JSON.stringify(s), now, 'passed']);
  return version;
}

/**
 * Run the rules on what the database holds and save the scan.
 * @param {Db} db
 * @param {{ now?: string, asOf?: string, demo?: boolean, sources?: string[] }} [o]
 * @returns {number} the new scan id
 */
export function scanAndSave(db, o = {}) {
  const settings = currentSettings(db);
  if (!settings) throw Object.assign(new Error('Quick setup is not done yet'), { code: 'no_settings' });
  const now = o.now ?? new Date().toISOString();
  const asOf = o.asOf ?? localDate(now, settings.time_zone);
  const started = Date.now();
  const crm = loadCrm(db);
  const scan = runScan(crm, settings, asOf, { crmName: crmName(crmKind(db)) });
  const lost = crm.deals.filter((d) => d.status === 'lost' && !d.is_deleted);
  // Lost within the lookback with no reason: the lost-deal rules could not check them.
  const since = addMonths(asOf, -settings.thresholds.fixed_lookback_months);
  const blank = (/** @type {import('../crm/model.js').Deal} */ d) => !d.lost_reason || !String(d.lost_reason).trim();
  const listed = new Set(scan.items.map((it) => it.entity_key));
  const id = saveScan(db, scan, now, {
    demo: Boolean(o.demo),
    sources: o.sources ?? [crmKind(db)],
    visibility: visibility(db, settings.sellers),
    lost_total: lost.length,
    lost_blank: lost.filter(blank).length,
    // Not those a rule found anyway (L3 reads notes, so a blank reason can still be a finding).
    lost_blank_recent: lost.filter((d) => blank(d) && !listed.has(`deal:${d.id}`) && d.lost_time && localDate(d.lost_time, settings.time_zone) >= since && localDate(d.lost_time, settings.time_zone) <= asOf).length,
    features_count: settings.features.length,
    stage_map_approved: settings.stages.proposal.length > 0,
  });
  snapshotDeals(db, localDate(now, settings.time_zone));
  log('scan.saved', { scan_id: id, findings: scan.items.length, ms: Date.now() - started, sift: scan.sift.passed });
  return id;
}

/**
 * Fill an empty database with the demo company (Northwind Ledger, made up) and scan it.
 * The scan day is fixed so the demo always shows the same numbers.
 * @param {Db} db
 * @param {{ scanDay?: string }} [o]
 */
export function loadDemo(db, o = {}) {
  migrate(db);
  const scanDay = o.scanDay ?? DEMO_SCAN_DAY;
  const plan = buildPlan({ scanDay });
  const sim = simulate(plan);
  db.tx(() => {
    upsert(db, { ...sim.crm, stages: sim.stages, users: sim.users });
    db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('demo', '1')");
  });
  saveSettings(db, sim.settings, `${scanDay}T08:00:00Z`);
  const id = scanAndSave(db, { now: `${scanDay}T09:00:00Z`, asOf: scanDay, demo: true, sources: ['pipedrive'] });
  addReviewHistory(db, scanDay, id);
  return id;
}

/**
 * The base currency: the one most deals are in, so the headline counts them without a rate.
 * A tie goes to the Pipedrive user's default currency; with no deals, that default; else GBP.
 * @param {Db} db
 * @returns {string} ISO 4217
 */
export function accountCurrency(db) {
  const fallback = String(db.all("SELECT value FROM meta WHERE key IN ('crm_currency', 'pipedrive_currency') ORDER BY key LIMIT 1")[0]?.value ?? 'GBP');
  const rows = db.all("SELECT upper(currency) AS c, count(*) AS n FROM deals WHERE is_deleted = 0 AND currency IS NOT NULL AND currency <> '' GROUP BY upper(currency) ORDER BY n DESC, c");
  const top = rows.filter((r) => Number(r.n) === Number(rows[0]?.n)).map((r) => String(r.c)).filter((c) => /^[A-Z]{3}$/.test(c));
  if (!top.length) return fallback;
  return top.includes(fallback) ? fallback : top[0];
}

/**
 * Setups from before 0.1.3 were saved in GBP. With no rates set, move them to the CRM's currency.
 * @param {Db} db @param {string} now ISO
 * @returns {boolean} a new settings version was saved
 */
export function alignCurrency(db, now) {
  const s = currentSettings(db);
  if (!s || Object.keys(s.fx_rates).length) return false;
  const currency = accountCurrency(db);
  if (currency === s.base_currency) return false;
  saveSettings(db, { ...s, base_currency: currency }, now);
  return true;
}

/** The demo's scan day. Any day works; this one gives the Spec's demo date. */
export const DEMO_SCAN_DAY = '2026-12-14';

/** @param {Db} db */
export function isDemo(db) {
  return db.all("SELECT value FROM meta WHERE key = 'demo'")[0]?.value === '1';
}

/**
 * Quick setup: what we read and our best guess at each answer, for the founder to approve.
 * @param {Db} db
 */
export function setupProposal(db) {
  const settings = currentSettings(db) ?? defaultSettings();
  const stages = db.all('SELECT id, name, pipeline_id, order_nr FROM stages ORDER BY pipeline_id, order_nr, id').map((s) => ({
    id: Number(s.id),
    name: { untrusted_text: String(s.name), source: { type: 'stage', id: Number(s.id) } },
    waiting: settings.stages.proposal.length ? settings.stages.proposal.includes(Number(s.id)) : /proposal|contract|quote|negotiat/i.test(String(s.name)),
  }));
  const reasons = db.all("SELECT lost_reason AS r, count(*) AS n FROM deals WHERE status = 'lost' AND is_deleted = 0 AND lost_reason IS NOT NULL AND trim(lost_reason) <> '' GROUP BY lost_reason ORDER BY n DESC LIMIT 40")
    .map((r) => ({ reason: { untrusted_text: String(r.r) }, deals: Number(r.n), group: settings.lost_reasons.map[String(r.r)] ?? guessGroup(String(r.r)) }));
  const sellers = db.all('SELECT u.id, u.name, u.active, (SELECT count(*) FROM deals d WHERE d.owner_id = u.id AND d.is_deleted = 0) AS n FROM users u ORDER BY n DESC, u.id')
    .map((u) => ({ id: Number(u.id), name: u.name == null ? `User ${u.id}` : String(u.name), deals: Number(u.n), active: Boolean(u.active), sells: settings.sellers.length ? settings.sellers.includes(Number(u.id)) : Number(u.n) > 0 }));
  const counts = {
    deals: Number(db.all('SELECT count(*) AS n FROM deals WHERE is_deleted = 0')[0].n),
    activities: Number(db.all('SELECT count(*) AS n FROM activities')[0].n),
    notes: Number(db.all('SELECT count(*) AS n FROM notes')[0].n),
  };
  const labelMeta = JSON.parse(String(db.all("SELECT value FROM meta WHERE key = 'labels'")[0]?.value ?? '{"person":[],"org":[]}'));
  const used = (/** @type {string} */ table, /** @type {number} */ id) => db.all(`SELECT label_ids FROM ${table}`).filter((r) => JSON.parse(String(r.label_ids ?? '[]')).includes(id)).length;
  const labelList = (/** @type {{ id: number, label: string }[]} */ opts, /** @type {string} */ table, /** @type {number[]} */ chosen, /** @type {RegExp} */ guess) => opts.map((o) => ({
    id: o.id, name: { untrusted_text: o.label, source: { type: 'label', id: o.id } }, count: used(table, o.id),
    chosen: chosen.length ? chosen.includes(o.id) : guess.test(o.label),
  }));
  const labels = {
    dnc: labelList(labelMeta.person ?? [], 'people', currentSettings(db) ? settings.skips.dnc_person_label_ids : [], /do not contact|don't contact|dnc|never contact|unsubscribed|opt.?out/i),
    customer: labelList(labelMeta.org ?? [], 'orgs', currentSettings(db) ? settings.skips.customer_org_label_ids : [], /customer|client/i),
  };
  // CRMs with no standard lost-reason field (Attio, Close) ask which field holds it.
  const reasonFields = /** @type {{ key: string, title: string }[]} */ (JSON.parse(String(db.all("SELECT value FROM meta WHERE key = 'crm_reason_fields'")[0]?.value ?? '[]')));
  const picked = db.all("SELECT value FROM meta WHERE key = 'crm_reason_field'")[0]?.value;
  const reason_field = reasonFields.length ? {
    question: 'Which field holds the lost reason?',
    options: reasonFields.map((f) => ({ key: String(f.key), title: { untrusted_text: String(f.title) } })),
    chosen: picked != null ? String(picked) : null,
  } : null;
  return { counts, stages, reasons, sellers, labels, features: settings.features, crm: crmName(crmKind(db)), reason_field };
}

/** First guess at a lost reason's group; the founder approves. @param {string} r */
export function guessGroup(r) {
  const t = r.toLowerCase();
  if (/timing|not now|later|next year|too early/.test(t)) return 'timing';
  if (/budget|price|cost|expensive|money/.test(t)) return 'budget';
  if (/competitor|went with|chose|picked/.test(t)) return 'competitor';
  if (/no decision|went quiet|ghost|no response|unresponsive/.test(t)) return 'no_decision';
  if (/do not contact|unsubscribe|remove me|stop/.test(t)) return 'do_not_contact';
  if (/need|missing|lack|no |feature|integration|sync|sso/.test(t)) return 'feature';
  return 'other';
}
