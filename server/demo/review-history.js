// The demo company's week before scan day, for the pipeline review: expected close dates, the next
// step booked on most healthy deals, and two earlier copies of every deal so "what changed" has
// slipped dates, stage moves and value changes to show. Made up, like the rest of Northwind, and
// fixed: the same scan day always gives the same history. Added after the demo scan, so the scan's
// own numbers don't move.

import { addDays } from '../util/dates.js';
import { snapshotDeals } from '../db/store.js';

/** @param {number} seed */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * @param {import('../db/engine.js').Db} db
 * @param {string} scanDay YYYY-MM-DD
 * @param {number} scanId the demo scan, whose findings mark the deals that look stuck
 */
export function addReviewHistory(db, scanDay, scanId) {
  const r = rng(20261214);
  const flagged = new Set(db.all('SELECT entity_key FROM findings WHERE scan_id = ?', [scanId])
    .map((f) => /^deal:(\d+)$/.exec(String(f.entity_key))?.[1]).filter(Boolean).map(Number));
  const stages = db.all('SELECT id, order_nr FROM stages ORDER BY order_nr').map((s) => Number(s.id));
  const open = db.all("SELECT id, stage_id, value, owner_id FROM deals WHERE status = 'open' AND is_deleted = 0 ORDER BY id")
    .map((d) => ({ id: Number(d.id), stage_id: d.stage_id == null ? null : Number(d.stage_id), value: d.value == null ? null : Number(d.value), owner_id: d.owner_id == null ? null : Number(d.owner_id) }));
  const weekAgo = addDays(scanDay, -7);
  const twoWeeks = addDays(scanDay, -14);
  const maxActivity = Number(db.all('SELECT MAX(id) AS m FROM activities')[0]?.m ?? 0);
  let nextActivity = maxActivity + 1;
  /** @type {{ day: string, id: number, close: string | null, stage_id: number | null, value: number | null }[]} */
  const earlier = [];
  db.tx(() => {
    open.forEach((d, i) => {
      const stuck = flagged.has(d.id);
      // Close dates: stuck deals mostly overdue; the rest mostly in the next quarter; one in eight blank.
      const roll = r();
      const close = roll < 0.12 ? null
        : stuck && roll < 0.75 ? addDays(scanDay, -(3 + Math.floor(r() * 40)))
          : addDays(scanDay, 6 + Math.floor(r() * 80));
      db.run('UPDATE deals SET expected_close_date = ? WHERE id = ?', [close, d.id]);
      // A booked next step on most healthy deals, none on the stuck ones.
      if (!stuck && r() < 0.8) {
        const due = addDays(scanDay, 1 + Math.floor(r() * 12));
        db.run('INSERT INTO activities (id, deal_id, person_id, org_id, subject, done, due_date, marked_as_done_time, add_time, note) VALUES (?,?,?,?,?,?,?,?,?,?)',
          [nextActivity, d.id, null, null, r() < 0.5 ? 'Follow-up call' : 'Send revised proposal', 0, due, null, `${addDays(scanDay, -2)}T10:00:00Z`, null]);
        nextActivity += 1;
      }
      // Earlier copies. Some close dates slipped (a few twice), some deals moved on a stage, a few values changed.
      let closeWeek = close;
      let closeTwo = close;
      if (close && i % 8 === 0) { closeWeek = addDays(close, -21); closeTwo = addDays(close, -35); }
      else if (close && i % 7 === 3) { closeWeek = addDays(close, -14); }
      const pos = d.stage_id == null ? -1 : stages.indexOf(d.stage_id);
      const stageWeek = pos > 0 && i % 9 === 2 ? stages[pos - 1] : pos >= 0 && pos < stages.length - 1 && i % 17 === 5 ? stages[pos + 1] : d.stage_id;
      const valueWeek = d.value != null && i % 9 === 4 ? Math.round(d.value * 0.8) : d.value != null && i % 13 === 6 ? Math.round(d.value * 1.25) : d.value;
      earlier.push({ day: twoWeeks, id: d.id, close: closeTwo, stage_id: stageWeek, value: valueWeek });
      earlier.push({ day: weekAgo, id: d.id, close: closeWeek, stage_id: stageWeek, value: valueWeek });
    });
    // The scan's own copy was taken before the close dates were set: take it again.
    snapshotDeals(db, scanDay);
    const owners = new Map(open.map((d) => [d.id, d.owner_id]));
    for (const e of earlier) {
      db.run(`INSERT OR REPLACE INTO deal_snapshots (snapshot_date, deal_id, status, stage_id, value, lost_reason, expected_close_date, owner_id)
        VALUES (?,?,?,?,?,?,?,?)`, [e.day, e.id, 'open', e.stage_id, e.value, null, e.close, owners.get(e.id) ?? null]);
    }
  });
}
