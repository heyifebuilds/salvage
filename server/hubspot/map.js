// HubSpot connector, part 1: map HubSpot CRM v3 records into the neutral CRM model. Pure: no
// network, no database. HubSpot ids are strings; every id goes through the idMap so the neutral
// model keeps whole numbers. A record without the fields the rules rely on throws
// CrmError('shape_mismatch') rather than being guessed.
//
// HubSpot returns every property as a string ("1500.00", "true"), times as ISO 8601 strings, and
// amounts in major units (the docs' examples show "amount": "1500.00").

import { CrmError } from '../crm/http.js';
import { stripHtml } from '../util/text.js';

/** @typedef {import('../crm/ids.js').IdMap} IdMap */

/**
 * An ISO 8601 UTC string, or null. Accepts ISO strings and epoch milliseconds (HubSpot accepts
 * both on write; reads are documented as ISO, but a number costs nothing to handle).
 * @param {unknown} t
 */
export function iso(t) {
  if (t == null || t === '') return null;
  const s = String(t).trim();
  const ms = /^\d{10,14}$/.test(s) ? Number(s) : /^\d{4}-\d{2}-\d{2}/.test(s) ? Date.parse(s) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** @param {unknown} v */
const text = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
/** @param {unknown} v */
const isTrue = (v) => v === true || String(v).toLowerCase() === 'true';

/**
 * The first associated id of one object type, preferring a "primary" association.
 * @param {any} rec a v3 record with `associations`
 * @param {string} type e.g. 'companies'
 * @returns {string | null}
 */
export function firstAssoc(rec, type) {
  const list = assocIds(rec, type, true);
  return list.length ? list[0] : null;
}

/**
 * Every associated id of one object type, primary first when asked.
 * @param {any} rec @param {string} type @param {boolean} [primaryFirst]
 * @returns {string[]}
 */
export function assocIds(rec, type, primaryFirst = false) {
  const results = rec?.associations?.[type]?.results;
  if (!Array.isArray(results)) return [];
  const rows = results.filter((/** @type {any} */ r) => r && r.id != null && r.id !== '');
  if (primaryFirst) rows.sort((/** @type {any} */ a, /** @type {any} */ b) => Number(/primary/i.test(String(b.type ?? ''))) - Number(/primary/i.test(String(a.type ?? ''))));
  return [...new Set(rows.map((/** @type {any} */ r) => String(r.id)))];
}

/** HubSpot property names allow lower-case letters, digits and underscores. @param {string} stageId */
export const stagePropKey = (stageId) => String(stageId).toLowerCase().replace(/[^a-z0-9_]/g, '_');

/**
 * Stage facts from the pipelines reply: status of each stage, keyed by HubSpot stage id.
 * Won is a closed stage with probability 1.0, lost a closed stage with probability 0.0 [docs].
 * The docs' own examples are not consistent about isClosed, so probability decides won or lost
 * and isClosed only has to be true or the stage named by the deal's hs_is_closed flag.
 * @typedef {{ id: string, pipelineId: string, label: string, order: number | null, closed: boolean, probability: number | null }} StageInfo
 * @param {any} reply GET /crm/v3/pipelines/deals
 * @returns {Map<string, StageInfo>}
 */
export function readPipelines(reply) {
  if (!Array.isArray(reply?.results)) throw new CrmError('shape_mismatch', 'HubSpot pipelines reply has no results');
  /** @type {Map<string, StageInfo>} */
  const out = new Map();
  for (const p of reply.results) {
    if (p?.id == null || !Array.isArray(p.stages)) throw new CrmError('shape_mismatch', 'HubSpot pipeline has no id or stages');
    for (const s of p.stages) {
      if (s?.id == null) throw new CrmError('shape_mismatch', 'HubSpot stage has no id');
      const prob = s.metadata?.probability;
      const n = prob == null || prob === '' ? NaN : Number(prob);
      out.set(String(s.id), {
        id: String(s.id), pipelineId: String(p.id), label: String(s.label ?? s.id), order: Number.isFinite(Number(s.displayOrder)) ? Number(s.displayOrder) : null,
        closed: isTrue(s.metadata?.isClosed), probability: Number.isFinite(n) ? n : null,
      });
    }
  }
  return out;
}

/** @param {Map<string, StageInfo>} stages @param {IdMap} ids */
export function mapStages(stages, ids) {
  return [...stages.values()].map((s) => ({
    id: /** @type {number} */ (ids('stage', `${s.pipelineId}:${s.id}`)), pipeline_id: /** @type {number} */ (ids('pipeline', s.pipelineId)), name: s.label,
    ...(s.order != null ? { order_nr: s.order } : {}),
  }));
}

/**
 * open | won | lost from the deal's flags and its stage's metadata.
 * @param {any} p deal properties @param {StageInfo | undefined} stage
 * @returns {'open' | 'won' | 'lost'}
 */
export function dealStatus(p, stage) {
  const closedFlag = p.hs_is_closed == null ? null : isTrue(p.hs_is_closed);
  if (isTrue(p.hs_is_closed_won)) return 'won';
  if (stage && stage.closed && stage.probability === 1) return 'won';
  // HubSpot's own examples disagree on isClosed; a closed deal in a stage at probability 1 is won.
  if (closedFlag === true && stage?.probability === 1) return 'won';
  if (closedFlag === true) return 'lost';
  if (stage && stage.closed && stage.probability === 0) return 'lost';
  // A stage with probability 0 that isn't flagged closed: only lost if the deal says it is closed.
  return 'open';
}

/** Properties asked for on every deal. Per-stage "date entered" names are added by the connector. */
export const DEAL_PROPS = [
  'dealname', 'amount', 'deal_currency_code', 'dealstage', 'pipeline', 'hubspot_owner_id', 'closedate', 'createdate', 'hs_lastmodifieddate',
  'closed_lost_reason', 'hs_is_closed_won', 'hs_is_closed', 'hs_v2_date_entered_current_stage',
];

/**
 * @typedef {object} DealCtx
 * @property {IdMap} ids
 * @property {Map<string, StageInfo>} stages
 * @property {string | null} currency the account's company currency, for deals with no deal_currency_code
 * @property {string | null} urlBase e.g. https://app.hubspot.com/contacts/123/record/0-3/ (null when the account is unknown)
 * @property {Map<string, { count: number, lastIn: string | null, lastOut: string | null }> | null} mail per HubSpot deal id; null when emails can't be read
 */

/**
 * @param {any} d a v3 deal record
 * @param {DealCtx} c
 */
export function mapDeal(d, c) {
  if (d?.id == null || d.id === '' || typeof d.properties !== 'object' || d.properties === null) throw new CrmError('shape_mismatch', 'HubSpot deal has no id or properties');
  const p = d.properties;
  const hsId = String(d.id);
  const stageId = text(p.dealstage);
  if (!stageId) throw new CrmError('shape_mismatch', 'HubSpot deal has no dealstage');
  const added = iso(p.createdate) ?? iso(d.createdAt);
  if (!added) throw new CrmError('shape_mismatch', 'HubSpot deal has no created time');
  const stage = c.stages.get(stageId);
  const pipelineId = text(p.pipeline) ?? stage?.pipelineId ?? null;
  const status = dealStatus(p, stage);
  const key = stagePropKey(stageId);
  const enteredStage = iso(p.hs_v2_date_entered_current_stage) ?? iso(p[`hs_v2_date_entered_${key}`]) ?? iso(p[`hs_date_entered_${key}`]);
  // The time it entered its closed stage first: closedate is only the close time when HubSpot's
  // close date automation is on, and can be the expected (even future) date when it's off.
  const closed = enteredStage ?? iso(p.closedate);
  const amount = text(p.amount);
  const value = amount != null && Number.isFinite(Number(amount)) ? Number(amount) : null;
  const cur = text(p.deal_currency_code)?.toUpperCase() ?? c.currency ?? null;
  const mail = c.mail ? c.mail.get(hsId) ?? { count: 0, lastIn: null, lastOut: null } : null;
  return {
    id: /** @type {number} */ (c.ids('deal', hsId)),
    title: text(p.dealname),
    org_id: c.ids('org', firstAssoc(d, 'companies')),
    person_id: c.ids('person', firstAssoc(d, 'contacts')),
    owner_id: c.ids('user', text(p.hubspot_owner_id)),
    pipeline_id: c.ids('pipeline', pipelineId),
    stage_id: c.ids('stage', `${pipelineId ?? ''}:${stageId}`),
    status,
    value,
    currency: cur && /^[A-Z]{3}$/.test(cur) ? cur : null,
    lost_reason: status === 'lost' ? text(p.closed_lost_reason) : null,
    lost_time: status === 'lost' ? closed : null,
    won_time: status === 'won' ? closed : null,
    close_time: status === 'open' ? null : closed,
    stage_change_time: enteredStage,
    // On an open deal, closedate is the close date the rep expects.
    expected_close_date: status === 'open' ? iso(p.closedate)?.slice(0, 10) ?? null : null,
    add_time: added,
    update_time: iso(p.hs_lastmodifieddate) ?? iso(d.updatedAt),
    last_incoming_mail_time: mail?.lastIn ?? null,
    last_outgoing_mail_time: mail?.lastOut ?? null,
    email_messages_count: mail ? mail.count : null,
    is_archived: false,
    is_deleted: false,
    url: c.urlBase ? `${c.urlBase}${encodeURIComponent(hsId)}` : null,
  };
}

/**
 * The deal page link base from account details: https://{uiDomain}/contacts/{portalId}/record/0-3/.
 * Only HubSpot's own app hosts are accepted (app.hubspot.com, app-eu1.hubspot.com and the like).
 * @param {any} account GET /account-info/v3/details
 */
export function dealUrlBase(account) {
  const portal = account?.portalId;
  if (portal == null || !/^\d+$/.test(String(portal))) return null;
  const host = typeof account.uiDomain === 'string' && /^app(-[a-z0-9]+)?\.hubspot\.com$/.test(account.uiDomain) ? account.uiDomain : 'app.hubspot.com';
  return `https://${host}/contacts/${portal}/record/0-3/`;
}

/** The synthetic org label for HubSpot's lifecycle stage "customer". */
export const CUSTOMER_LABEL = { ext: 'lifecyclestage:customer', label: 'Lifecycle stage: Customer' };

/** @param {any} co a v3 company record @param {IdMap} ids */
export function mapOrg(co, ids) {
  if (co?.id == null || co.id === '') throw new CrmError('shape_mismatch', 'HubSpot company has no id');
  const p = co.properties ?? {};
  const customer = String(p.lifecyclestage ?? '').toLowerCase() === 'customer';
  return {
    id: /** @type {number} */ (ids('org', String(co.id))),
    name: text(p.name),
    label_ids: customer ? [/** @type {number} */ (ids('label', CUSTOMER_LABEL.ext))] : [],
    country: text(p.country)?.slice(0, 60) ?? null,
  };
}

/** @param {any} ct a v3 contact record @param {IdMap} ids */
export function mapPerson(ct, ids) {
  if (ct?.id == null || ct.id === '') throw new CrmError('shape_mismatch', 'HubSpot contact has no id');
  const p = ct.properties ?? {};
  const name = [text(p.firstname), text(p.lastname)].filter(Boolean).join(' ') || null;
  const email = text(p.email);
  return {
    id: /** @type {number} */ (ids('person', String(ct.id))),
    name,
    org_id: ids('org', firstAssoc(ct, 'companies')),
    emails: email ? [email] : [],
    label_ids: [],
    marketing_status: isTrue(p.hs_email_optout) ? 'unsubscribed' : null,
    country: text(p.country)?.slice(0, 60) ?? null,
  };
}

/** @param {any} o a v3 owner @param {IdMap} ids */
export function mapUser(o, ids) {
  if (o?.id == null || o.id === '') throw new CrmError('shape_mismatch', 'HubSpot owner has no id');
  const name = [text(o.firstName), text(o.lastName)].filter(Boolean).join(' ') || null;
  return { id: /** @type {number} */ (ids('user', String(o.id))), name, active: !o.archived };
}

/**
 * Linked deal ids of an engagement, or [null] when it has none, so it still counts for its person.
 * @param {any} e
 * @returns {(string | null)[]}
 */
const dealLinks = (e) => {
  const list = assocIds(e, 'deals');
  return list.length ? list : [null];
};

/** Engagement id per linked deal, so one HubSpot task on two deals gives two stable local ids. @param {any} e @param {string | null} deal */
const engagementExt = (e, deal) => (deal == null ? String(e.id) : `${e.id}:${deal}`);

/** @param {any} e @param {string} kind */
function needId(e, kind) {
  if (e?.id == null || e.id === '') throw new CrmError('shape_mismatch', `HubSpot ${kind} has no id`);
  return e.properties ?? {};
}

/**
 * Notes: hs_note_body is HTML, kept as plain text. One neutral note per linked deal.
 * @param {any} n @param {IdMap} ids
 */
export function mapNotes(n, ids) {
  const p = needId(n, 'note');
  const added = iso(p.hs_timestamp) ?? iso(p.hs_createdate) ?? iso(n.createdAt);
  if (!added) throw new CrmError('shape_mismatch', 'HubSpot note has no time');
  return dealLinks(n).map((deal) => ({
    id: /** @type {number} */ (ids('note', engagementExt(n, deal))),
    deal_id: ids('deal', deal),
    person_id: ids('person', firstAssoc(n, 'contacts')),
    org_id: ids('org', firstAssoc(n, 'companies')),
    content: stripHtml(p.hs_note_body) || null,
    add_time: added,
  }));
}

/**
 * Tasks, calls and meetings become neutral activities (touches). Emails don't: they feed the
 * deal's mail times instead, so the rep's own email never counts as a reply.
 * @param {'task' | 'call' | 'meeting'} kind @param {any} e @param {IdMap} ids @param {string} now ISO
 */
export function mapActivities(kind, e, ids, now) {
  const p = needId(e, kind);
  const created = iso(p.hs_createdate) ?? iso(e.createdAt);
  /** @type {{ subject: string | null, done: boolean, add_time: string | null, done_time: string | null, due_date: string | null, note: string | null }} */
  let a;
  if (kind === 'task') {
    const done = String(p.hs_task_status ?? '').toUpperCase() === 'COMPLETED';
    a = {
      subject: text(p.hs_task_subject), done, add_time: created ?? iso(p.hs_timestamp),
      // hs_task_completion_date is not in the public docs; the last change time stands in for it.
      done_time: done ? iso(p.hs_task_completion_date) ?? iso(p.hs_lastmodifieddate) ?? iso(e.updatedAt) : null,
      due_date: iso(p.hs_timestamp)?.slice(0, 10) ?? null, note: stripHtml(p.hs_task_body) || null,
    };
  } else if (kind === 'call') {
    const status = text(p.hs_call_status)?.toUpperCase() ?? null;
    // A call logged by hand may carry no status: it happened. Any other status but COMPLETED didn't connect.
    const done = status == null || status === 'COMPLETED';
    const at = iso(p.hs_timestamp) ?? created;
    a = { subject: text(p.hs_call_title), done, add_time: at, done_time: done ? at : null, due_date: null, note: stripHtml(p.hs_call_body) || null };
  } else {
    const start = iso(p.hs_meeting_start_time) ?? iso(p.hs_timestamp);
    const outcome = text(p.hs_meeting_outcome)?.toUpperCase().replace(/\s+/g, '_') ?? null;
    const held = outcome === 'COMPLETED' || ((outcome == null || outcome === 'SCHEDULED') && start != null && Date.parse(start) <= Date.parse(now));
    a = { subject: text(p.hs_meeting_title), done: held, add_time: start ?? created, done_time: held ? start : null, due_date: start?.slice(0, 10) ?? null, note: stripHtml(p.hs_meeting_body) || null };
  }
  if (!a.add_time) throw new CrmError('shape_mismatch', `HubSpot ${kind} has no time`);
  return dealLinks(e).map((deal) => ({
    id: /** @type {number} */ (ids(kind, engagementExt(e, deal))),
    deal_id: ids('deal', deal),
    person_id: ids('person', firstAssoc(e, 'contacts')),
    org_id: ids('org', firstAssoc(e, 'companies')),
    subject: a.subject,
    done: a.done,
    add_time: /** @type {string} */ (a.add_time),
    marked_as_done_time: a.done_time,
    due_date: a.due_date,
    note: a.note,
  }));
}

/**
 * Email totals per HubSpot deal id: how many logged, the latest from the buyer (INCOMING_EMAIL)
 * and the latest from the rep (EMAIL, FORWARDED_EMAIL).
 * @param {any[]} emails v3 email records
 */
export function mailByDeal(emails) {
  /** @type {Map<string, { count: number, lastIn: string | null, lastOut: string | null }>} */
  const out = new Map();
  for (const e of emails) {
    const p = needId(e, 'email');
    const at = iso(p.hs_timestamp) ?? iso(p.hs_createdate) ?? iso(e.createdAt);
    const dir = String(p.hs_email_direction ?? '').toUpperCase();
    for (const deal of assocIds(e, 'deals')) {
      const m = out.get(deal) ?? { count: 0, lastIn: null, lastOut: null };
      m.count += 1;
      if (at && dir === 'INCOMING_EMAIL' && (!m.lastIn || at > m.lastIn)) m.lastIn = at;
      if (at && (dir === 'EMAIL' || dir === 'FORWARDED_EMAIL') && (!m.lastOut || at > m.lastOut)) m.lastOut = at;
      out.set(deal, m);
    }
  }
  return out;
}
