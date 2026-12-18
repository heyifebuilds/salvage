// Close connector, part 2: read a Close organisation, read only, and map it into the neutral
// model. One full pull per sync (server/crm/sync.js saves it). Every call is a GET on the
// allowlist below; a Close API key made "Read only" in Close is all it needs.
//
// Auth: the API key is the HTTP Basic username with a blank password.
// Paging: _limit and _skip, until has_more is false.

import { Buffer } from 'node:buffer';
import { createHttpClient, CrmError } from '../crm/http.js';
import { mapDeal, mapLead, mapContact, mapNote, mapCall, mapTask, mapStatuses, mapUsers, reasonFields, dealForLead, statusChanges, emailStats } from './map.js';

export const BASE = 'https://api.close.com';
const LIMIT = 100; // calls and emails allow 100 at most
const MAX_PAGES = 2000;

/** @type {import('../crm/http.js').Route[]} */
export const ROUTES = [
  { method: 'GET', path: /^\/api\/v1\/me\/$/ },
  { method: 'GET', path: /^\/api\/v1\/organization\/orga_[A-Za-z0-9]+\/$/ },
  { method: 'GET', path: /^\/api\/v1\/user\/$/ },
  { method: 'GET', path: /^\/api\/v1\/status\/opportunity\/$/ },
  { method: 'GET', path: /^\/api\/v1\/status\/lead\/$/ },
  { method: 'GET', path: /^\/api\/v1\/custom_field\/opportunity\/$/ },
  { method: 'GET', path: /^\/api\/v1\/opportunity\/$/ },
  { method: 'GET', path: /^\/api\/v1\/lead\/$/ },
  { method: 'GET', path: /^\/api\/v1\/contact\/$/ },
  { method: 'GET', path: /^\/api\/v1\/activity\/status_change\/opportunity\/$/ },
  { method: 'GET', path: /^\/api\/v1\/activity\/note\/$/ },
  { method: 'GET', path: /^\/api\/v1\/activity\/call\/$/ },
  { method: 'GET', path: /^\/api\/v1\/activity\/email\/$/ },
  { method: 'GET', path: /^\/api\/v1\/task\/$/ },
];

/**
 * Every page of a list.
 * @param {import('../crm/http.js').HttpClient} client @param {string} path
 * @param {Record<string, string | number>} [query]
 * @returns {Promise<any[]>}
 */
export async function listAll(client, path, query = {}) {
  const out = [];
  let skip = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await client.get(path, { ...query, _limit: LIMIT, _skip: skip });
    if (!r || !Array.isArray(r.data)) throw new CrmError('shape_mismatch', `Close ${path} reply has no data list`);
    out.push(...r.data);
    if (r.has_more !== true || r.data.length === 0) return out;
    skip += r.data.length;
  }
  throw new CrmError('too_many_pages', `Close ${path} kept paging`);
}

/** A list Close returns in one go (statuses). @param {import('../crm/http.js').HttpClient} client @param {string} path */
async function listOnce(client, path) {
  const r = await client.get(path);
  if (!r || !Array.isArray(r.data)) throw new CrmError('shape_mismatch', `Close ${path} reply has no data list`);
  return /** @type {any[]} */ (r.data);
}

/** @type {import('../crm/sync.js').Connector} */
export const connector = {
  kind: 'close',
  name: 'Close',
  createClient({ token, fetch, sleep }) {
    if (typeof token !== 'string' || !token.trim()) throw new CrmError('bad_token', 'No Close API key');
    return createHttpClient({
      crm: 'close',
      base: BASE,
      routes: ROUTES,
      headers: { authorization: `Basic ${Buffer.from(`${token.trim()}:`).toString('base64')}` },
      fetch,
      sleep,
    });
  },

  async readAll(client, ids, o) {
    // Activity lists stop at the rules' lookback (24 months, plus one): smaller reads, and well
    // under Close's _skip ceiling on busy accounts. Oldest first, so paging is stable.
    const since = new Date(Date.parse(o?.now ?? new Date().toISOString()) - 25 * 30.44 * 86_400_000).toISOString().slice(0, 10);
    const recent = { date_created__gte: since, _order_by: 'date_created' };
    const me = await client.get('/api/v1/me/', { _fields: 'id,organizations' });
    const orgId = Array.isArray(me?.organizations) ? me.organizations.find((/** @type {any} */ o) => typeof o?.id === 'string')?.id : null;
    if (typeof orgId !== 'string' || !/^orga_[A-Za-z0-9]+$/.test(orgId)) throw new CrmError('shape_mismatch', 'Close /me/ reply has no organisation id');
    const org = await client.get(`/api/v1/organization/${orgId}/`);
    const currency = typeof org?.currency === 'string' && /^[A-Z]{3}$/.test(org.currency) ? org.currency : null;

    const users = await listAll(client, '/api/v1/user/');
    const statuses = await listOnce(client, '/api/v1/status/opportunity/');
    const leadStatuses = await listOnce(client, '/api/v1/status/lead/');
    const fields = await listAll(client, '/api/v1/custom_field/opportunity/');
    // Oldest first, so an opportunity added mid-sync lands on the last page instead of shifting the rest.
    const opps = await listAll(client, '/api/v1/opportunity/', { _order_by: 'date_created' });
    const leads = await listAll(client, '/api/v1/lead/', { _fields: 'id,display_name,name,status_id,status_label,addresses' });
    const contacts = await listAll(client, '/api/v1/contact/', { _fields: 'id,lead_id,name,display_name,emails' });
    const changes = await listAll(client, '/api/v1/activity/status_change/opportunity/', { ...recent, _fields: 'id,opportunity_id,new_status_id,new_status_type,activity_at,date_created' });
    const notes = await listAll(client, '/api/v1/activity/note/', { ...recent, _fields: 'id,lead_id,contact_id,note,date_created,activity_at' });
    const calls = await listAll(client, '/api/v1/activity/call/', { ...recent, _fields: 'id,lead_id,contact_id,note,status,activity_at,date_created' });
    // Email metadata only: never the body.
    const emails = await listAll(client, '/api/v1/activity/email/', { ...recent, _fields: 'id,lead_id,contact_id,direction,status,date_sent,activity_at,date_created' });
    const tasks = await listAll(client, '/api/v1/task/', { ...recent, _type: 'lead' });

    const leadDeal = dealForLead(opps);
    const reasons = reasonFields(fields);
    const ctx = { ids, changes: statusChanges(changes), emails: emailStats(emails, leadDeal), reasonFields: reasons.fields, defaultReasonField: reasons.default_field, currency };

    return {
      deals: opps.map((o) => mapDeal(o, ctx)),
      activities: [...calls.map((a) => mapCall(a, ids, leadDeal)), ...tasks.map((t) => mapTask(t, ids, leadDeal))],
      notes: notes.map((n) => mapNote(n, ids, leadDeal)),
      people: contacts.map((p) => mapContact(p, ids)),
      orgs: leads.map((l) => mapLead(l, ids)),
      stages: mapStatuses(statuses, ids),
      users: mapUsers(users, org, ids),
      labels: {
        person: [],
        org: leadStatuses
          .filter((s) => typeof s?.id === 'string' && typeof s.label === 'string')
          .map((s) => ({ id: /** @type {number} */ (ids('label', s.id)), label: String(s.label) })),
      },
      reason_fields: reasons.fields,
      default_reason_field: reasons.default_field,
      currency,
    };
  },
};
