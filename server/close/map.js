// Close connector, part 1: map Close records into the neutral CRM model. Pure functions, no
// network. Close ids ("oppo_...", "lead_...") become local whole numbers through the id map.
// A reply without a field the rules rely on throws CrmError('shape_mismatch'): the sync stops
// and keeps the last good copy, rather than guessing.
//
// Close shapes, from the public API reference (developer.close.com):
// - an opportunity's `value` is in cents of the organisation's currency (`value_currency`);
// - its status has a `status_type` of active, won or lost; the status is the stage;
// - it belongs to exactly one lead (the company), with an optional contact (the person);
// - activities (notes, calls, emails) and tasks belong to the lead, not the opportunity.

import { CrmError } from '../crm/http.js';

export const APP_BASE = 'https://app.close.com';

/** @typedef {import('../crm/ids.js').IdMap} IdMap */

/** @param {string} kind @param {string} field */
export const shapeError = (kind, field) => new CrmError('shape_mismatch', `Close ${kind} reply has no usable ${field}`);

/**
 * Close times are ISO 8601 with an offset ("2026-11-10T09:00:00.000000+00:00"), and dates
 * ("2026-03-10"). Both become ISO 8601 UTC strings; a time with no offset is read as UTC.
 * @param {unknown} t
 * @returns {string | null}
 */
export function isoTime(t) {
  if (typeof t !== 'string' || !t) return null;
  let s = t.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s = `${s}T00:00:00Z`;
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)) s = `${s}Z`;
  else if (!/^\d{4}-\d{2}-\d{2}T/.test(s)) return null;
  // Date.parse keeps milliseconds only: trim longer fractions first so it parses everywhere.
  s = s.replace(/(\.\d{3})\d+/, '$1');
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** A due date as YYYY-MM-DD, or null. @param {unknown} t */
function dateOnly(t) {
  return typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null;
}

/** Cents to major units. Null stays null. @param {unknown} v */
export function centsToMajor(v) {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n) / 100 : null;
}

const STATUS = /** @type {const} */ ({ active: 'open', won: 'won', lost: 'lost' });

/** @param {unknown} v */
const str = (v) => (typeof v === 'string' && v.trim() ? v : null);

/**
 * A lost status's label as a reason: "Lost - Budget" gives "Budget", "Lost: Timing" gives
 * "Timing", plain "Lost" gives null. A label that doesn't start with "Lost" is the reason itself.
 * @param {unknown} label
 */
export function reasonFromLabel(label) {
  if (typeof label !== 'string') return null;
  const rest = label.replace(/^\s*lost\b/i, '').replace(/^[\s\-–—:|/·,.()]+/, '').replace(/[\s)]+$/, '').trim();
  return rest || null;
}

/**
 * The setup question "which field holds the lost reason?": every opportunity custom field of
 * type text or choices. The default is a field named like "Lost reason" when there is exactly one.
 * @param {any[]} fields GET /custom_field/opportunity/ data
 * @returns {{ fields: { key: string, title: string }[], default_field: string | null }}
 */
export function reasonFields(fields) {
  const out = [];
  for (const f of fields ?? []) {
    if (!f || typeof f.id !== 'string' || !/^(text|choices)$/.test(String(f.type))) continue;
    out.push({ key: `custom.${f.id}`, title: str(f.name) ?? f.id });
  }
  const named = out.filter((f) => /lost.?reason/i.test(f.title));
  return { fields: out, default_field: named.length === 1 ? named[0].key : null };
}

/** A custom field value as text: lists joined, numbers kept as text. @param {unknown} v */
function fieldText(v) {
  if (Array.isArray(v)) {
    const parts = v.map((x) => (x == null ? '' : String(x).trim())).filter(Boolean);
    return parts.length ? parts.join(', ') : null;
  }
  if (v == null) return null;
  const s = String(v).trim();
  return s || null;
}

/**
 * Close activities belong to a lead, not an opportunity. The deal an activity counts for:
 * the lead's only opportunity; else its only open opportunity; else none (the activity still
 * counts for the company through org_id).
 * @param {any[]} opps raw Close opportunities
 * @returns {Map<string, string | null>} lead id to opportunity id (or null)
 */
export function dealForLead(opps) {
  /** @type {Map<string, any[]>} */
  const byLead = new Map();
  for (const o of opps) {
    if (typeof o?.lead_id !== 'string') continue;
    const list = byLead.get(o.lead_id);
    if (list) list.push(o);
    else byLead.set(o.lead_id, [o]);
  }
  /** @type {Map<string, string | null>} */
  const out = new Map();
  for (const [lead, list] of byLead) {
    if (list.length === 1) out.set(lead, list[0].id);
    else {
      const open = list.filter((o) => o.status_type === 'active');
      out.set(lead, open.length === 1 ? open[0].id : null);
    }
  }
  return out;
}

/**
 * The latest status change per opportunity, from GET /activity/status_change/opportunity/.
 * @param {any[]} changes
 * @returns {Map<string, { at: string, new_status_id: string | null, new_status_type: string | null }[]>} newest first
 */
export function statusChanges(changes) {
  /** @type {Map<string, { at: string, new_status_id: string | null, new_status_type: string | null }[]>} */
  const m = new Map();
  for (const c of changes) {
    const at = isoTime(c?.activity_at) ?? isoTime(c?.date_created);
    if (typeof c?.opportunity_id !== 'string' || !at) continue;
    const row = { at, new_status_id: str(c.new_status_id), new_status_type: str(c.new_status_type) };
    const list = m.get(c.opportunity_id);
    if (list) list.push(row);
    else m.set(c.opportunity_id, [row]);
  }
  for (const list of m.values()) list.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return m;
}

/**
 * Email facts per opportunity: latest incoming, latest outgoing, and how many. Only emails that
 * were sent or received count (Close status "sent" or "inbox"); drafts, scheduled and failed don't.
 * @param {any[]} emails GET /activity/email/ data
 * @param {Map<string, string | null>} leadDeal from dealForLead
 * @returns {Map<string, { last_in: string | null, last_out: string | null, count: number }>}
 */
export function emailStats(emails, leadDeal) {
  /** @type {Map<string, { last_in: string | null, last_out: string | null, count: number }>} */
  const m = new Map();
  for (const e of emails) {
    if (typeof e?.lead_id !== 'string') continue;
    const opp = leadDeal.get(e.lead_id);
    if (!opp) continue;
    const dir = e.direction === 'incoming' ? 'in' : e.direction === 'outgoing' ? 'out' : null;
    if (!dir) continue;
    if (e.status != null && e.status !== 'sent' && e.status !== 'inbox') continue;
    const at = isoTime(e.date_sent) ?? isoTime(e.activity_at) ?? isoTime(e.date_created);
    if (!at) continue;
    const s = m.get(opp) ?? { last_in: null, last_out: null, count: 0 };
    s.count += 1;
    if (dir === 'in' && (s.last_in == null || at > s.last_in)) s.last_in = at;
    if (dir === 'out' && (s.last_out == null || at > s.last_out)) s.last_out = at;
    m.set(opp, s);
  }
  return m;
}

/** The lead's page in the Close app: opportunities have no page of their own. @param {unknown} leadId */
export function leadUrl(leadId) {
  return typeof leadId === 'string' && /^lead_[A-Za-z0-9]+$/.test(leadId) ? `${APP_BASE}/lead/${leadId}/` : null;
}

/**
 * @typedef {object} DealCtx
 * @property {IdMap} ids
 * @property {Map<string, { at: string, new_status_id: string | null, new_status_type: string | null }[]>} changes
 * @property {Map<string, { last_in: string | null, last_out: string | null, count: number }>} emails
 * @property {{ key: string, title: string }[]} reasonFields
 * @property {string | null} defaultReasonField
 * @property {string | null} currency the organisation's currency, if value_currency is missing
 */

/**
 * @param {any} o a Close opportunity
 * @param {DealCtx} c
 */
export function mapDeal(o, c) {
  if (typeof o?.id !== 'string' || !o.id) throw shapeError('opportunity', 'id');
  const status = Object.hasOwn(STATUS, o.status_type) ? STATUS[/** @type {keyof typeof STATUS} */ (o.status_type)] : null;
  if (!status) throw shapeError('opportunity', 'status_type');
  if (typeof o.status_id !== 'string' || !o.status_id) throw shapeError('opportunity', 'status_id');
  const addTime = isoTime(o.date_created);
  if (!addTime) throw shapeError('opportunity', 'date_created');
  const id = /** @type {number} */ (c.ids('deal', o.id));
  const updateTime = isoTime(o.date_updated);
  const changes = c.changes.get(o.id) ?? [];
  // When it reached its current status: the latest status change into that status. With none
  // found, date_updated: later than the truth at worst, so Q1 errs towards saying nothing.
  const intoCurrent = changes.find((x) => x.new_status_id === o.status_id);
  const stageChange = intoCurrent?.at ?? updateTime ?? addTime;

  let lostTime = null;
  let wonTime = null;
  if (status === 'lost') lostTime = isoTime(o.date_lost) ?? changes.find((x) => x.new_status_type === 'lost')?.at ?? updateTime;
  // date_won is a date; on an open opportunity it is the expected close date, so only won deals use it.
  if (status === 'won') wonTime = isoTime(o.date_won) ?? changes.find((x) => x.new_status_type === 'won')?.at ?? updateTime;

  /** @type {Record<string, unknown>} */
  const raw = { close_id: o.id, lead_id: o.lead_id ?? null, value_period: o.value_period ?? null };
  let lostReason = null;
  if (status === 'lost') {
    /** @type {Record<string, string>} */
    const values = {};
    for (const f of c.reasonFields) {
      const t = fieldText(o[f.key]);
      if (t != null) values[f.key] = t;
    }
    const defaultReason = reasonFromLabel(o.status_label);
    raw.reason_values = values;
    raw.default_reason = defaultReason;
    lostReason = (c.defaultReasonField ? values[c.defaultReasonField] : undefined) ?? defaultReason;
  }

  const mail = c.emails.get(o.id);
  return {
    id,
    title: str(o.lead_name),
    org_id: c.ids('org', o.lead_id),
    person_id: c.ids('person', o.contact_id),
    owner_id: c.ids('user', o.user_id),
    stage_id: c.ids('stage', o.status_id),
    pipeline_id: c.ids('pipeline', o.pipeline_id),
    status,
    value: centsToMajor(o.value),
    currency: str(o.value_currency) ?? c.currency,
    lost_reason: lostReason,
    lost_time: lostTime,
    won_time: wonTime,
    stage_change_time: stageChange,
    expected_close_date: status === 'open' ? dateOnly(o.date_won) : null,
    add_time: addTime,
    update_time: updateTime,
    last_incoming_mail_time: mail?.last_in ?? null,
    last_outgoing_mail_time: mail?.last_out ?? null,
    email_messages_count: mail?.count ?? 0,
    is_archived: false,
    is_deleted: false,
    url: leadUrl(o.lead_id),
    raw_json: JSON.stringify(raw),
  };
}

/**
 * A lead is the company. Its lead status becomes its one label, so setup can offer
 * "Customer" (or whatever the team calls it) as the current-customer flag.
 * @param {any} l @param {IdMap} ids
 */
export function mapLead(l, ids) {
  if (typeof l?.id !== 'string' || !l.id) throw shapeError('lead', 'id');
  const label = ids('label', l.status_id);
  const addr = Array.isArray(l.addresses) ? l.addresses.find((/** @type {any} */ a) => a && typeof a.country === 'string' && a.country.trim()) : null;
  return {
    id: /** @type {number} */ (ids('org', l.id)),
    name: str(l.display_name) ?? str(l.name),
    label_ids: label == null ? [] : [label],
    country: addr ? String(addr.country).trim().slice(0, 60) : null,
  };
}

/**
 * A contact is the person. An email address unsubscribed in Close means do not contact.
 * @param {any} p @param {IdMap} ids
 */
export function mapContact(p, ids) {
  if (typeof p?.id !== 'string' || !p.id) throw shapeError('contact', 'id');
  const list = Array.isArray(p.emails) ? p.emails : [];
  const emails = list.map((/** @type {any} */ e) => (typeof e === 'string' ? e : e?.email)).filter((/** @type {unknown} */ e) => typeof e === 'string' && e);
  const unsubscribed = list.some((/** @type {any} */ e) => e && e.is_unsubscribed === true);
  return {
    id: /** @type {number} */ (ids('person', p.id)),
    name: str(p.name) ?? str(p.display_name),
    org_id: ids('org', p.lead_id),
    emails,
    label_ids: [],
    marketing_status: unsubscribed ? 'unsubscribed' : null,
    country: null,
  };
}

/** @param {any} n Close note activity @param {IdMap} ids @param {Map<string, string | null>} leadDeal */
export function mapNote(n, ids, leadDeal) {
  if (typeof n?.id !== 'string' || !n.id) throw shapeError('note', 'id');
  const at = isoTime(n.date_created) ?? isoTime(n.activity_at);
  if (!at) throw shapeError('note', 'date_created');
  return {
    id: /** @type {number} */ (ids('note', n.id)),
    deal_id: ids('deal', leadDeal.get(n.lead_id) ?? null),
    person_id: ids('person', n.contact_id),
    org_id: ids('org', n.lead_id),
    content: typeof n.note === 'string' ? n.note : null,
    add_time: at,
  };
}

/** A logged call is a done activity. @param {any} a @param {IdMap} ids @param {Map<string, string | null>} leadDeal */
export function mapCall(a, ids, leadDeal) {
  if (typeof a?.id !== 'string' || !a.id) throw shapeError('call', 'id');
  const at = isoTime(a.activity_at) ?? isoTime(a.date_created);
  if (!at) throw shapeError('call', 'activity_at');
  return {
    id: /** @type {number} */ (ids('call', a.id)),
    deal_id: ids('deal', leadDeal.get(a.lead_id) ?? null),
    person_id: ids('person', a.contact_id),
    org_id: ids('org', a.lead_id),
    subject: 'Call',
    done: true,
    add_time: at,
    marked_as_done_time: at,
    due_date: null,
    note: str(a.note),
  };
}

/**
 * A lead task. Close has no completion time on the task, so date_updated stands in for it.
 * A task about an opportunity (object_type "opportunity") counts for that deal.
 * @param {any} t @param {IdMap} ids @param {Map<string, string | null>} leadDeal
 */
export function mapTask(t, ids, leadDeal) {
  if (typeof t?.id !== 'string' || !t.id) throw shapeError('task', 'id');
  const at = isoTime(t.date_created);
  if (!at) throw shapeError('task', 'date_created');
  const done = t.is_complete === true;
  const opp = t.object_type === 'opportunity' && typeof t.object_id === 'string' ? t.object_id : leadDeal.get(t.lead_id) ?? null;
  return {
    id: /** @type {number} */ (ids('task', t.id)),
    deal_id: ids('deal', opp),
    person_id: ids('person', t.contact_id),
    org_id: ids('org', t.lead_id),
    subject: str(t.text),
    done,
    add_time: at,
    marked_as_done_time: done ? isoTime(t.date_updated) ?? at : null,
    due_date: dateOnly(t.date) ?? dateOnly(t.due_date),
    note: null,
  };
}

/**
 * Opportunity statuses are the stages, in the order Close lists them within each pipeline.
 * @param {any[]} statuses GET /status/opportunity/ data @param {IdMap} ids
 */
export function mapStatuses(statuses, ids) {
  /** @type {Map<string, number>} */
  const nth = new Map();
  return statuses.map((s) => {
    if (typeof s?.id !== 'string' || !str(s.label)) throw shapeError('opportunity status', 'id or label');
    const pipe = typeof s.pipeline_id === 'string' ? s.pipeline_id : '';
    const n = (nth.get(pipe) ?? 0) + 1;
    nth.set(pipe, n);
    return { id: /** @type {number} */ (ids('stage', s.id)), pipeline_id: /** @type {number} */ (ids('pipeline', pipe || 'none')), name: String(s.label), order_nr: n };
  });
}

/**
 * Users, active unless the organisation lists them under inactive_memberships.
 * @param {any[]} users GET /user/ data @param {any} org GET /organization/{id}/ @param {IdMap} ids
 */
export function mapUsers(users, org, ids) {
  const inactive = new Map((Array.isArray(org?.inactive_memberships) ? org.inactive_memberships : []).map((/** @type {any} */ m) => [m?.user_id, m]));
  const out = [];
  /** @type {Set<string>} */
  const seen = new Set();
  for (const u of users) {
    if (typeof u?.id !== 'string' || !u.id) throw shapeError('user', 'id');
    seen.add(u.id);
    const name = [u.first_name, u.last_name].filter((x) => typeof x === 'string' && x.trim()).join(' ').trim();
    out.push({ id: /** @type {number} */ (ids('user', u.id)), name: name || null, active: !inactive.has(u.id) });
  }
  // Former members still own old deals: keep them, marked inactive.
  for (const [uid, m] of inactive) {
    if (typeof uid !== 'string' || seen.has(uid)) continue;
    out.push({ id: /** @type {number} */ (ids('user', uid)), name: str(m?.user_full_name), active: false });
  }
  return out;
}
