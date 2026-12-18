// The review's input from the local database (full mode): the records as of the last sync, the
// stage order, owner names, deal links and the daily copies Salvage keeps of every deal.

import { loadCrm } from '../db/store.js';
import { currentSettings } from '../app/scanner.js';
import { latestScanId, dealUrl, pipedriveCompany } from '../view/report.js';
import { crmName, crmKind } from '../crm/names.js';

/**
 * @param {import('../db/engine.js').Db} db
 * @returns {null | { input: import('./review.js').ReviewInput, crm: string, demo: boolean, url: (id: number) => string | null, stageNames: Map<number, string> }}
 */
export function reviewFromDb(db) {
  const settings = currentSettings(db);
  const scanId = latestScanId(db);
  if (!settings || scanId == null) return null;
  const scan = db.all('SELECT as_of, meta_json FROM scans WHERE id = ?', [scanId])[0];
  const meta = scan?.meta_json ? JSON.parse(String(scan.meta_json)) : {};
  const stages = db.all('SELECT id, name, order_nr, pipeline_id FROM stages').map((r) => ({ id: Number(r.id), name: r.name == null ? null : String(r.name), order_nr: r.order_nr == null ? null : Number(r.order_nr), pipeline_id: r.pipeline_id == null ? null : Number(r.pipeline_id) }));
  // A blank name is no name: the review says User N for it.
  const owners = new Map(db.all('SELECT id, name FROM users WHERE name IS NOT NULL').map((r) => /** @type {[number, string]} */ ([Number(r.id), String(r.name).trim()])).filter(([, n]) => n));
  const urls = new Map(db.all('SELECT id, url FROM deals WHERE url IS NOT NULL').map((r) => [Number(r.id), String(r.url)]));
  const snapshots = db.all('SELECT snapshot_date, deal_id, status, stage_id, value, expected_close_date, owner_id FROM deal_snapshots').map((r) => ({
    snapshot_date: String(r.snapshot_date), deal_id: Number(r.deal_id), status: r.status == null ? null : String(r.status),
    stage_id: r.stage_id == null ? null : Number(r.stage_id), value: r.value == null ? null : Number(r.value),
    expected_close_date: r.expected_close_date == null ? null : String(r.expected_close_date), owner_id: r.owner_id == null ? null : Number(r.owner_id),
  }));
  const kind = crmKind(db);
  const company = pipedriveCompany(db);
  return {
    input: {
      crm: loadCrm(db),
      asOf: String(scan.as_of),
      timeZone: settings.time_zone,
      currency: settings.base_currency,
      stages,
      owners,
      snapshots,
    },
    crm: crmName(kind),
    demo: Boolean(meta.demo),
    url: (id) => dealUrl(kind, company, id, urls.get(id)),
    stageNames: new Map(stages.filter((s) => s.name != null).map((s) => [s.id, /** @type {string} */ (s.name)])),
  };
}
