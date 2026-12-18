// CRM ids that aren't small whole numbers (Attio UUIDs, Close "lead_..." ids, HubSpot ids) map to
// local integers here, so the neutral model, findings and settings keep their number ids.
// The map lives in the crm_ids table: the same record gets the same local id on every sync.

/**
 * @param {import('../db/engine.js').Db} db
 * @param {string} crm e.g. 'attio'
 * @returns {(kind: string, external: string | number | null | undefined) => number | null}
 */
export function idMap(db, crm) {
  /** @type {Map<string, number>} */
  const cache = new Map();
  for (const r of db.all('SELECT id, kind, ext FROM crm_ids WHERE crm = ?', [crm])) cache.set(`${r.kind}\u0000${r.ext}`, Number(r.id));
  return (kind, external) => {
    if (external == null || external === '') return null;
    const ext = String(external);
    const key = `${kind}\u0000${ext}`;
    const hit = cache.get(key);
    if (hit != null) return hit;
    db.run('INSERT OR IGNORE INTO crm_ids (crm, kind, ext) VALUES (?,?,?)', [crm, kind, ext]);
    const id = Number(db.all('SELECT id FROM crm_ids WHERE crm = ? AND kind = ? AND ext = ?', [crm, kind, ext])[0].id);
    cache.set(key, id);
    return id;
  };
}

/** @typedef {ReturnType<typeof idMap>} IdMap */
