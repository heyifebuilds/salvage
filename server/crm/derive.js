// The lost reason, when it lives in a field the founder picks (Attio has no standard one; Close
// keeps it in a custom field or the lost status's name). Connectors keep every candidate value in
// the deal's raw_json as reason_values, so a new pick applies at once, with no new read.

/**
 * Set deals.lost_reason from the picked field. Deals with no reason_values (Pipedrive, HubSpot)
 * are left alone. A blank pick falls back to the connector's default_reason.
 * @param {import('../db/engine.js').Db} db @param {string} field
 * @returns {number} deals changed
 */
export function applyReasonField(db, field) {
  let n = 0;
  for (const r of db.all("SELECT id, raw_json, lost_reason FROM deals WHERE raw_json LIKE '%reason_values%'")) {
    /** @type {any} */
    let raw;
    try {
      raw = JSON.parse(String(r.raw_json));
    } catch {
      continue;
    }
    if (!raw || typeof raw.reason_values !== 'object' || raw.reason_values === null) continue;
    const v = field ? raw.reason_values[field] : undefined;
    const text = typeof v === 'string' && v.trim() ? v.trim() : typeof raw.default_reason === 'string' && raw.default_reason.trim() ? raw.default_reason.trim() : null;
    if (text === (r.lost_reason == null ? null : String(r.lost_reason))) continue;
    db.run('UPDATE deals SET lost_reason = ? WHERE id = ?', [text, r.id]);
    n += 1;
  }
  return n;
}
