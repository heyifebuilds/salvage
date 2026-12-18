// The CRMs Salvage reads, by kind, with the name people see. Pipedrive is checked against real
// accounts; the rest are built from each vendor's public API docs and not yet checked against a
// real account (README says so until Michael confirms each one).

/** @type {Record<string, string>} */
export const CRM_NAMES = { pipedrive: 'Pipedrive', hubspot: 'HubSpot', attio: 'Attio', close: 'Close' };

/** @param {string | null | undefined} kind */
export const crmName = (kind) => CRM_NAMES[String(kind ?? 'pipedrive')] ?? 'Pipedrive';

/**
 * The CRM a database holds: the kind its last read wrote, else Pipedrive (every database made
 * before 0.1.5, and the demo, is Pipedrive).
 * @param {import('../db/engine.js').Db} db
 */
export function crmKind(db) {
  const v = db.all("SELECT value FROM meta WHERE key = 'crm'")[0]?.value;
  return v != null && Object.hasOwn(CRM_NAMES, String(v)) ? String(v) : 'pipedrive';
}
