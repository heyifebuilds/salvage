// Attio connector, part 2: the read. One full pull each sync (Attio has no "updated since" for
// records, notes or tasks). Read only: GET routes, plus the records query, a read sent as a POST.
// The allowlist below is every route this connector may call; anything else is refused before
// any network call. Plan and sources: docs/connectors/attio.md.

import { createHttpClient, CrmError } from '../crm/http.js';
import { mapDeal, mapNote, mapOrg, mapPerson, mapStages, mapTask, mapUser, reasonFields } from './map.js';

export const BASE = 'https://api.attio.com';

/** @type {import('../crm/http.js').Route[]} */
export const ROUTES = [
  { method: 'GET', path: /^\/v2\/self$/ },
  { method: 'GET', path: /^\/v2\/objects\/deals\/attributes$/ },
  { method: 'GET', path: /^\/v2\/objects\/deals\/attributes\/stage\/statuses$/ },
  // A read sent as a POST: List records. Never any other POST.
  { method: 'POST', path: /^\/v2\/objects\/(deals|companies|people)\/records\/query$/ },
  { method: 'GET', path: /^\/v2\/notes$/ },
  { method: 'GET', path: /^\/v2\/tasks$/ },
  { method: 'GET', path: /^\/v2\/workspace_members$/ },
];

/** Page sizes: records default 500, notes at most 50, tasks at most 1,000 (Attio docs). */
const LIMITS = { records: 500, notes: 50, tasks: 500 };

/** @param {any} json @param {string} what @returns {any[]} */
function dataOf(json, what) {
  if (!json || !Array.isArray(json.data)) throw new CrmError('shape_mismatch', `Attio ${what} reply has no data list`);
  return json.data;
}

/**
 * Limit and offset paging: a page shorter than the limit is the last one.
 * @param {(offset: number) => Promise<any>} fetchPage @param {number} limit @param {string} what
 */
async function allPages(fetchPage, limit, what) {
  /** @type {any[]} */
  const out = [];
  for (let offset = 0; ; offset += limit) {
    const page = dataOf(await fetchPage(offset), what);
    out.push(...page);
    if (page.length < limit) return out;
    if (offset > 1_000_000) throw new CrmError('shape_mismatch', `Attio ${what} paging did not end`);
  }
}

/**
 * The account currency: the value attribute's default, else the code most deals use.
 * Where the default sits in the attribute reply is unverified.
 * @param {any[]} attributes @param {{ currency: string | null }[]} deals
 */
function accountCurrency(attributes, deals) {
  const attr = attributes.find((a) => a?.api_slug === 'value');
  const def = attr?.config?.currency?.default_currency_code;
  if (typeof def === 'string' && /^[A-Z]{3}$/.test(def)) return def;
  /** @type {Map<string, number>} */
  const n = new Map();
  for (const d of deals) if (d.currency) n.set(d.currency, (n.get(d.currency) ?? 0) + 1);
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
}

/**
 * @param {{ limits?: Partial<typeof LIMITS> }} [o] smaller page sizes, for tests of paging
 * @returns {import('../crm/sync.js').Connector}
 */
export function makeConnector(o = {}) {
  const limits = { ...LIMITS, ...(o.limits ?? {}) };
  return {
    kind: 'attio',
    name: 'Attio',
    createClient: ({ token, fetch, sleep }) =>
      createHttpClient({
        crm: 'attio',
        base: BASE,
        routes: ROUTES,
        headers: { authorization: `Bearer ${token}` },
        fetch,
        sleep,
        // About 4 calls a second: well under 100 reads a second and the notes limit of 10.
        gapMs: 250,
      }),

    async readAll(client, ids) {
      // Token check. An inactive token still answers 200, with { active: false }.
      const self = await client.get('/v2/self');
      if (!self || self.active !== true) throw new CrmError('bad_token', 'Attio says the token is not active');
      // Read only: a token that can write is refused, so a leaked key can't change the CRM.
      /** @type {string[]} */
      const scopes = typeof self.scope === 'string' ? self.scope.split(/\s+/) : [];
      if (scopes.some((s) => /:read-write$/.test(s))) throw new CrmError('write_scope', 'Attio token has write scopes; Salvage needs a read-only token');

      const attributes = dataOf(await client.get('/v2/objects/deals/attributes', { limit: 1000 }), 'attributes');
      const statuses = dataOf(await client.get('/v2/objects/deals/attributes/stage/statuses', { show_archived: true }), 'statuses');
      const members = dataOf(await client.get('/v2/workspace_members'), 'workspace members');

      /** @param {'deals' | 'companies' | 'people'} object */
      const records = (object) => allPages((offset) => client.query(`/v2/objects/${object}/records/query`, { limit: limits.records, offset, sorts: [{ attribute: 'created_at', direction: 'asc' }] }), limits.records, object);
      const rawDeals = await records('deals');
      const rawCompanies = await records('companies');
      const rawPeople = await records('people');
      const rawNotes = await allPages((offset) => client.get('/v2/notes', { limit: limits.notes, offset }), limits.notes, 'notes');
      const rawTasks = await allPages((offset) => client.get('/v2/tasks', { limit: limits.tasks, offset }), limits.tasks, 'tasks');

      const stageRows = mapStages(statuses, ids);
      const stageStatus = new Map(stageRows.map((s) => [s.ext, s.status]));
      const setup = reasonFields(attributes);
      const reasonKeys = setup.reason_fields.map((f) => f.key);

      const deals = rawDeals.map((d) => mapDeal(d, ids, { stages: stageStatus, reasonKeys, defaultReasonField: setup.default_reason_field }));
      const rid = (/** @type {any} */ r) => String(r?.id?.record_id ?? '');
      const known = { deals: new Set(rawDeals.map(rid)), people: new Set(rawPeople.map(rid)), companies: new Set(rawCompanies.map(rid)) };

      return {
        deals,
        activities: rawTasks.flatMap((t) => mapTask(t, ids, known)),
        notes: rawNotes.map((n) => mapNote(n, ids, known)),
        people: rawPeople.map((p) => mapPerson(p, ids)),
        orgs: rawCompanies.map((c) => mapOrg(c, ids)),
        stages: stageRows.map(({ id, pipeline_id, name, order_nr }) => ({ id, pipeline_id, name, order_nr })),
        users: members.map((m) => mapUser(m, ids)),
        // Attio has no built-in person or company labels; setup offers none yet.
        labels: { person: [], org: [] },
        reason_fields: setup.reason_fields,
        default_reason_field: setup.default_reason_field,
        currency: accountCurrency(attributes, deals),
      };
    },
  };
}

/** @type {import('../crm/sync.js').Connector} */
export const connector = makeConnector();
