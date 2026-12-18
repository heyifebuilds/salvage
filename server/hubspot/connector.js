// HubSpot connector, part 2: read a HubSpot account through the CRM v3 API, read only, and hand
// the neutral model to syncCrm. Auth is a private app access token sent as a Bearer token. Every
// call goes through the shared client in server/crm/http.js, whose allowlist below is GET only.

import { createHttpClient, CrmError } from '../crm/http.js';
import { log } from '../log.js';
import {
  readPipelines, mapStages, mapDeal, mapOrg, mapPerson, mapUser, mapNotes, mapActivities, mailByDeal, dealUrlBase, stagePropKey, DEAL_PROPS, CUSTOMER_LABEL,
} from './map.js';

export const BASE = 'https://api.hubapi.com';

/** Every route Salvage may call on HubSpot. All GET. Anything else is refused before the network. */
export const ROUTES = /** @type {import('../crm/http.js').Route[]} */ ([
  { method: 'GET', path: /^\/account-info\/v3\/details$/ },
  { method: 'GET', path: /^\/crm\/v3\/pipelines\/deals$/ },
  { method: 'GET', path: /^\/crm\/v3\/owners\/?$/ },
  { method: 'GET', path: /^\/crm\/v3\/objects\/(deals|companies|contacts|notes|tasks|calls|meetings|emails)$/ },
]);

const PAGE = 100;
/** Stop a runaway paging loop: 2,000 pages of 100 is far beyond a small team's CRM. */
const MAX_PAGES = 2000;
/** Keep the deals URL a sane length when an account has many pipelines. */
const MAX_DEAL_PROPS = 120;

const ENGAGEMENT_PROPS = {
  notes: ['hs_timestamp', 'hs_note_body', 'hs_createdate'],
  tasks: ['hs_timestamp', 'hs_task_subject', 'hs_task_status', 'hs_task_body', 'hs_task_completion_date', 'hs_createdate', 'hs_lastmodifieddate'],
  calls: ['hs_timestamp', 'hs_call_title', 'hs_call_status', 'hs_call_body', 'hs_createdate'],
  meetings: ['hs_timestamp', 'hs_meeting_title', 'hs_meeting_start_time', 'hs_meeting_outcome', 'hs_meeting_body', 'hs_createdate'],
  emails: ['hs_timestamp', 'hs_email_direction', 'hs_createdate'],
};

/**
 * Every record of one list route, following paging.next.after.
 * @param {import('../crm/http.js').HttpClient} client @param {string} path
 * @param {Record<string, string | number | boolean>} query
 * @returns {Promise<any[]>}
 */
export async function listAll(client, path, query) {
  /** @type {any[]} */
  const out = [];
  /** @type {string | undefined} */
  let after;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await client.get(path, { limit: PAGE, ...query, after });
    if (!Array.isArray(r?.results)) throw new CrmError('shape_mismatch', `HubSpot list reply has no results (${path})`);
    out.push(...r.results);
    const next = r.paging?.next?.after;
    if (next == null || next === '' || String(next) === after) return out;
    after = String(next);
  }
  throw new CrmError('shape_mismatch', `HubSpot paging did not end (${path})`);
}

/** @type {import('../crm/sync.js').Connector} */
export const connector = {
  kind: 'hubspot',
  name: 'HubSpot',

  createClient({ token, fetch, sleep }) {
    if (!token || typeof token !== 'string') throw new CrmError('bad_token', 'No HubSpot access token');
    return createHttpClient({ crm: 'hubspot', base: BASE, routes: ROUTES, headers: { authorization: `Bearer ${token}` }, fetch, sleep, gapMs: 110 });
  },

  async readAll(client, ids, { now }) {
    // Account: portal id and UI host for deal links, company currency for deals with none.
    // Optional: if the token may not read it, deals carry no link and no fallback currency.
    /** @type {any} */
    let account = null;
    try {
      account = await client.get('/account-info/v3/details');
    } catch (e) {
      if (!(e instanceof CrmError) || e.code !== 'forbidden') throw e;
      log('hubspot.account_skipped', { code: e.code });
    }
    const currency = typeof account?.companyCurrency === 'string' && /^[A-Z]{3}$/.test(account.companyCurrency) ? account.companyCurrency : null;
    const urlBase = dealUrlBase(account);

    const stageInfo = readPipelines(await client.get('/crm/v3/pipelines/deals'));
    const stages = mapStages(stageInfo, ids);

    const owners = [
      ...(await listAll(client, '/crm/v3/owners', { archived: false })),
      ...(await listAll(client, '/crm/v3/owners', { archived: true })),
    ];
    const seenUsers = new Set();
    const users = owners.map((o) => mapUser(o, ids)).filter((u) => (seenUsers.has(u.id) ? false : (seenUsers.add(u.id), true)));

    // Date entered the current stage: the v2 summary property, else the per-stage v2 and legacy ones.
    const perStage = [...stageInfo.keys()].flatMap((s) => [`hs_v2_date_entered_${stagePropKey(s)}`, `hs_date_entered_${stagePropKey(s)}`]);
    const dealProps = [...DEAL_PROPS, ...perStage].slice(0, MAX_DEAL_PROPS);
    const rawDeals = await listAll(client, '/crm/v3/objects/deals', { properties: dealProps.join(','), associations: 'companies,contacts' });
    const companies = await listAll(client, '/crm/v3/objects/companies', { properties: 'name,domain,country,lifecyclestage' });
    const contacts = await listAll(client, '/crm/v3/objects/contacts', { properties: 'email,firstname,lastname,country,hs_email_optout', associations: 'companies' });

    const assoc = 'deals,contacts,companies';
    /** @param {keyof typeof ENGAGEMENT_PROPS} type */
    const engagements = (type) => listAll(client, `/crm/v3/objects/${type}`, { properties: ENGAGEMENT_PROPS[type].join(','), associations: assoc });
    const rawNotes = await engagements('notes');
    const rawTasks = await engagements('tasks');
    const rawCalls = await engagements('calls');
    const rawMeetings = await engagements('meetings');
    // Email is optional (its scope may be missing). Without it, deals carry no mail times and a
    // null email count, so Q1 runs in its fallback mode.
    /** @type {any[] | null} */
    let rawEmails = null;
    try {
      rawEmails = await engagements('emails');
    } catch (e) {
      if (!(e instanceof CrmError) || e.code !== 'forbidden') throw e;
      log('hubspot.emails_skipped', { code: e.code });
    }
    const mail = rawEmails ? mailByDeal(rawEmails) : null;

    const deals = rawDeals.map((d) => mapDeal(d, { ids, stages: stageInfo, currency, urlBase, mail }));
    const activities = [
      ...rawTasks.flatMap((e) => mapActivities('task', e, ids, now)),
      ...rawCalls.flatMap((e) => mapActivities('call', e, ids, now)),
      ...rawMeetings.flatMap((e) => mapActivities('meeting', e, ids, now)),
    ];
    const notes = rawNotes.flatMap((n) => mapNotes(n, ids));
    const people = contacts.map((c) => mapPerson(c, ids));
    const orgs = companies.map((c) => mapOrg(c, ids));

    log('hubspot.read', { deals: deals.length, activities: activities.length, notes: notes.length, people: people.length, orgs: orgs.length, emails: rawEmails ? rawEmails.length : -1 });
    return {
      deals, activities, notes, people, orgs, stages, users,
      labels: { person: [], org: [{ id: /** @type {number} */ (ids('label', CUSTOMER_LABEL.ext)), label: CUSTOMER_LABEL.label }] },
      // closed_lost_reason is a standard deal property: no setup question.
      reason_fields: [],
      default_reason_field: null,
      currency,
    };
  },
};
