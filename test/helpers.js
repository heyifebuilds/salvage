// Test helpers: load a rule fixture and fill the fields it leaves out.
import { readFileSync } from 'node:fs';
import { defaultSettings } from '../server/settings/schema.js';

const root = new URL('../fixtures/rules/', import.meta.url);

/** @param {any} d */
export const deal = (d) => ({
  org_id: d.id + 1000, person_id: d.id + 2000, owner_id: 1, stage_id: 1, status: 'open', value: 1000, currency: 'GBP',
  lost_reason: null, lost_time: null, won_time: null, stage_change_time: null, add_time: '2026-01-01T10:00:00Z',
  last_incoming_mail_time: null, last_outgoing_mail_time: null, email_messages_count: 1, is_deleted: false, ...d,
});
/** @param {any} a */
export const activity = (a) => ({ deal_id: null, person_id: null, org_id: null, subject: 'Call', done: true, add_time: a.marked_as_done_time ?? '2026-01-01T10:00:00Z', marked_as_done_time: null, note: null, ...a });
/** @param {any} n */
export const note = (n) => ({ deal_id: null, person_id: null, org_id: null, ...n });

/**
 * Load fixtures/rules/<name>.json and <name>.expected.json. People and orgs are made for every
 * deal that doesn't list its own.
 * @param {string} name
 */
export function loadFixture(name) {
  const fx = JSON.parse(readFileSync(new URL(`${name}.json`, root), 'utf8'));
  const expected = JSON.parse(readFileSync(new URL(`${name}.expected.json`, root), 'utf8'));
  const deals = fx.deals.map(deal);
  const people = new Map((fx.people ?? []).map((/** @type {any} */ p) => [p.id, { org_id: null, emails: [], label_ids: [], ...p }]));
  const orgs = new Map((fx.orgs ?? []).map((/** @type {any} */ o) => [o.id, { label_ids: [], ...o }]));
  for (const d of deals) {
    if (d.person_id != null && !people.has(d.person_id)) people.set(d.person_id, { id: d.person_id, org_id: d.org_id, emails: [`p${d.person_id}@org${d.org_id}.example`], label_ids: [] });
    if (d.org_id != null && !orgs.has(d.org_id)) orgs.set(d.org_id, { id: d.org_id, label_ids: [] });
  }
  const settings = { ...defaultSettings(), ...fx.settings };
  return {
    as_of: fx.as_of,
    settings,
    crm: { deals, people: [...people.values()], orgs: [...orgs.values()], activities: (fx.activities ?? []).map(activity), notes: (fx.notes ?? []).map(note) },
    expected,
    /** v2 billing fixtures: Stripe's own objects. */
    stripe: fx.stripe ?? null,
  };
}
