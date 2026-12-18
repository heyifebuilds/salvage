// Attio connector, part 1: map Attio records into the neutral CRM model. Pure: no network, no db.
// Every Attio id is a UUID; the caller's idMap turns each into a stable local integer.
// A reply without the fields the plan relies on throws CrmError('shape_mismatch'): the sync stops
// and saves nothing, rather than guessing. (Recording the reply under fixtures/recorded/ is not built.)
// Plan and sources: docs/connectors/attio.md.

import { CrmError } from '../crm/http.js';

/** @typedef {import('../crm/ids.js').IdMap} IdMap */

/** @param {string} kind @param {string} field */
const shape = (kind, field) => new CrmError('shape_mismatch', `Attio ${kind} reply has no usable ${field}`);

/**
 * Attio timestamps carry nanoseconds ("2022-11-21T13:22:49.061281000Z"). Returns ISO 8601 UTC with
 * milliseconds, or null for anything that isn't a full timestamp.
 * @param {unknown} t
 */
export function isoTime(t) {
  if (typeof t !== 'string') return null;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})$/.exec(t);
  if (!m) return null;
  const ms = Date.parse(`${m[1]}.${(m[2] ?? '0').slice(0, 3).padEnd(3, '0')}${m[3]}`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** The YYYY-MM-DD part of a date or timestamp, or null. @param {unknown} t */
const isoDay = (t) => (typeof t === 'string' && /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : null);

/** Active values of one attribute (Attio keeps history; a read returns the current ones). @param {any} rec @param {string} slug @returns {any[]} */
const vals = (rec, slug) => {
  const v = rec?.values?.[slug];
  return Array.isArray(v) ? v.filter((x) => x && x.active_until == null) : [];
};

/** Plain text of a text, select or status value. @param {any} v @returns {string | null} */
export function valueText(v) {
  if (!v || typeof v !== 'object') return null;
  const t = v.attribute_type === 'select' ? v.option?.title : v.attribute_type === 'status' ? v.status?.title : v.attribute_type === 'text' ? v.value : (v.option?.title ?? v.value);
  return typeof t === 'string' && t.trim() ? t.trim() : null;
}

/**
 * Stage to status. Attio statuses carry no won or lost flag, so this is a guess the founder can
 * correct later: celebration on, or a title like "Won", is won; a title like "Lost" is lost.
 * @param {{ title?: unknown, celebration_enabled?: unknown }} s
 * @returns {'open' | 'won' | 'lost'}
 */
export function guessStatus(s) {
  const title = typeof s?.title === 'string' ? s.title : '';
  // Whole words only: "Won't proceed" is not won. Common names for a dead deal count as lost.
  if (/\b(lost|disqualified|churned|dead|rejected)\b/i.test(title)) return 'lost';
  if (s?.celebration_enabled === true || /\bwon\b(?!['’])/i.test(title)) return 'won';
  return 'open';
}

/** The one pipeline Attio's deal stages make (the Deals object's stage attribute). */
export const PIPELINE_EXT = 'deals.stage';

/**
 * @param {any[]} statuses GET /v2/objects/deals/attributes/stage/statuses data
 * @param {IdMap} ids
 */
export function mapStages(statuses, ids) {
  const pipeline = /** @type {number} */ (ids('pipeline', PIPELINE_EXT));
  return statuses.map((s, i) => {
    const sid = s?.id?.status_id;
    if (typeof sid !== 'string' || typeof s.title !== 'string') throw shape('status', 'id or title');
    return { id: /** @type {number} */ (ids('stage', sid)), pipeline_id: pipeline, name: s.title, order_nr: i, status: guessStatus(s), ext: sid };
  });
}

/**
 * The setup question: which deal attribute holds the lost reason. Every select or text attribute
 * but the name is a candidate; one whose title or slug reads like "lost reason" is the default.
 * @param {any[]} attributes GET /v2/objects/deals/attributes data
 * @returns {{ reason_fields: { key: string, title: string }[], default_reason_field: string | null }}
 */
export function reasonFields(attributes) {
  const reason_fields = attributes
    .filter((a) => a && !a.is_archived && (a.type === 'select' || a.type === 'text') && typeof a.api_slug === 'string' && a.api_slug !== 'name')
    .map((a) => ({ key: String(a.api_slug), title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : String(a.api_slug) }));
  const hits = reason_fields.filter((f) => /lost.?reason/i.test(f.title) || /lost.?reason/i.test(f.key));
  return { reason_fields, default_reason_field: hits.length === 1 ? hits[0].key : null };
}

/** "Open in Attio": only an https link on app.attio.com. @param {unknown} u */
export function safeUrl(u) {
  if (typeof u !== 'string') return null;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && url.hostname === 'app.attio.com' ? url.href : null;
  } catch {
    return null;
  }
}

/** @param {any} rec @param {string} slug */
const firstRef = (rec, slug) => {
  const r = vals(rec, slug).find((v) => typeof v.target_record_id === 'string');
  return r ? String(r.target_record_id) : null;
};

/** Attribute slugs a workspace may use for the expected close date. */
export const CLOSE_DATE_SLUGS = ['close_date', 'expected_close_date', 'estimated_close_date'];

/**
 * @param {any} d a deals record from POST /v2/objects/deals/records/query
 * @param {IdMap} ids
 * @param {{ stages: Map<string, 'open' | 'won' | 'lost'>, reasonKeys: string[], defaultReasonField: string | null }} o
 */
export function mapDeal(d, ids, o) {
  const rid = d?.id?.record_id;
  if (typeof rid !== 'string' || !rid) throw shape('deal', 'id');
  const add = isoTime(d.created_at);
  if (!add) throw shape('deal', 'created_at');
  const stage = vals(d, 'stage')[0];
  const sid = stage?.status?.id?.status_id;
  if (typeof sid !== 'string') throw shape('deal', 'stage');
  const status = o.stages.get(sid) ?? guessStatus(stage.status);
  const since = isoTime(stage.active_from);

  const money = vals(d, 'value').find((v) => v.currency_value != null);
  const value = money && Number.isFinite(Number(money.currency_value)) ? Number(money.currency_value) : null;
  const currency = value != null && typeof money?.currency_code === 'string' ? money.currency_code : null;

  const owner = vals(d, 'owner').find((v) => v.referenced_actor_type === 'workspace-member' && typeof v.referenced_actor_id === 'string');

  // The lost reason lives in an attribute the founder picks in setup. Lost deals carry every
  // candidate's text, so a new pick applies at once. Open and won deals carry none.
  /** @type {Record<string, string>} */
  const reasonValues = {};
  if (status === 'lost') {
    for (const key of o.reasonKeys) {
      const texts = vals(d, key).map(valueText).filter((t) => t != null);
      if (texts.length) reasonValues[key] = texts.join(', ');
    }
  }
  const lostReason = status === 'lost' && o.defaultReasonField ? reasonValues[o.defaultReasonField] ?? null : null;

  const title = valueText(vals(d, 'name')[0]);
  return {
    id: /** @type {number} */ (ids('deal', rid)),
    title,
    org_id: ids('org', firstRef(d, 'associated_company')),
    person_id: ids('person', firstRef(d, 'associated_people')),
    owner_id: owner ? ids('user', owner.referenced_actor_id) : null,
    pipeline_id: ids('pipeline', PIPELINE_EXT),
    stage_id: ids('stage', sid),
    status,
    value,
    currency,
    lost_reason: lostReason,
    lost_time: status === 'lost' ? since : null,
    won_time: status === 'won' ? since : null,
    stage_change_time: since,
    // Attio has no standard close date: a date attribute named close date, if the workspace has one. Unverified against a real reply.
    expected_close_date: status === 'open' ? CLOSE_DATE_SLUGS.map((k) => isoDay(vals(d, k)[0]?.value)).find(Boolean) ?? null : null,
    add_time: add,
    update_time: null,
    last_incoming_mail_time: null,
    last_outgoing_mail_time: null,
    email_messages_count: null,
    is_archived: false,
    is_deleted: false,
    url: safeUrl(d.web_url),
    raw_json: JSON.stringify(status === 'lost' ? { reason_values: reasonValues, default_reason: null, record_id: rid } : { record_id: rid }),
  };
}

/** ISO 3166 country code of a location value, if any. Unverified against a real reply. @param {any} rec */
const country = (rec) => {
  const c = vals(rec, 'primary_location')[0]?.country_code;
  return typeof c === 'string' && /^[A-Z]{2}$/.test(c) ? c : null;
};

/** @param {any} p a people record @param {IdMap} ids */
export function mapPerson(p, ids) {
  const rid = p?.id?.record_id;
  if (typeof rid !== 'string' || !rid) throw shape('person', 'id');
  const n = vals(p, 'name')[0];
  const name = typeof n?.full_name === 'string' && n.full_name.trim() ? n.full_name.trim() : null;
  const emails = vals(p, 'email_addresses').map((e) => e.email_address).filter((e) => typeof e === 'string' && e.includes('@'));
  return { id: /** @type {number} */ (ids('person', rid)), name, org_id: ids('org', firstRef(p, 'company')), emails, label_ids: [], marketing_status: null, country: country(p) };
}

/** @param {any} c a companies record @param {IdMap} ids */
export function mapOrg(c, ids) {
  const rid = c?.id?.record_id;
  if (typeof rid !== 'string' || !rid) throw shape('company', 'id');
  return { id: /** @type {number} */ (ids('org', rid)), name: valueText(vals(c, 'name')[0]), label_ids: [], country: country(c) };
}

/** @param {any} m a workspace member @param {IdMap} ids */
export function mapUser(m, ids) {
  const mid = m?.id?.workspace_member_id;
  if (typeof mid !== 'string' || !mid) throw shape('workspace member', 'id');
  const name = [m.first_name, m.last_name].filter((x) => typeof x === 'string' && x.trim()).join(' ').trim();
  return { id: /** @type {number} */ (ids('user', mid)), name: name || null, active: m.access_level !== 'suspended' };
}

/**
 * Which object a record id belongs to. Linked records name their object by slug or by UUID, so
 * the record id decides; the slug is a fallback for records outside the pull.
 * @typedef {{ deals: Set<string>, people: Set<string>, companies: Set<string> }} Known
 * @param {Known} known @param {unknown} object @param {string} rid
 * @returns {'deals' | 'people' | 'companies' | null}
 */
function objectOf(known, object, rid) {
  if (known.deals.has(rid)) return 'deals';
  if (known.people.has(rid)) return 'people';
  if (known.companies.has(rid)) return 'companies';
  return object === 'deals' || object === 'people' || object === 'companies' ? object : null;
}

/** @param {any} n a note from GET /v2/notes @param {IdMap} ids @param {Known} known */
export function mapNote(n, ids, known) {
  const nid = n?.id?.note_id;
  if (typeof nid !== 'string' || !nid) throw shape('note', 'id');
  const add = isoTime(n.created_at);
  if (!add) throw shape('note', 'created_at');
  const parent = typeof n.parent_record_id === 'string' ? n.parent_record_id : null;
  const obj = parent ? objectOf(known, n.parent_object, parent) : null;
  const title = typeof n.title === 'string' && n.title.trim() ? n.title.trim() : null;
  const body = typeof n.content_plaintext === 'string' ? n.content_plaintext : null;
  const content = [title, body].filter((x) => x != null && x !== '').join('\n') || null;
  return {
    id: /** @type {number} */ (ids('note', nid)),
    deal_id: obj === 'deals' ? ids('deal', parent) : null,
    person_id: obj === 'people' ? ids('person', parent) : null,
    org_id: obj === 'companies' ? ids('org', parent) : null,
    content,
    add_time: add,
  };
}

/**
 * A task is one Activity per linked deal (so each deal sees its own touch), or one Activity when
 * it links no deal. A done task with no completed_at uses created_at (unverified that this happens).
 * @param {any} t a task from GET /v2/tasks @param {IdMap} ids @param {Known} known
 */
export function mapTask(t, ids, known) {
  const tid = t?.id?.task_id;
  if (typeof tid !== 'string' || !tid) throw shape('task', 'id');
  const add = isoTime(t.created_at);
  if (!add) throw shape('task', 'created_at');
  /** @type {{ rid: string, obj: 'deals' | 'people' | 'companies' | null }[]} */
  const links = (Array.isArray(t.linked_records) ? t.linked_records : [])
    .filter((/** @type {any} */ l) => l && typeof l.target_record_id === 'string')
    .map((/** @type {any} */ l) => ({ rid: String(l.target_record_id), obj: objectOf(known, l.target_object_id ?? l.target_object, String(l.target_record_id)) }));
  const deals = [...new Set(links.filter((l) => l.obj === 'deals').map((l) => l.rid))];
  const person = links.find((l) => l.obj === 'people')?.rid ?? null;
  const org = links.find((l) => l.obj === 'companies')?.rid ?? null;
  /** @type {string} */
  const text = typeof t.content_plaintext === 'string' ? t.content_plaintext : '';
  const subject = text.split('\n').map((s) => s.trim()).find((s) => s) ?? null;
  const done = t.is_completed === true;
  const base = {
    person_id: ids('person', person),
    org_id: ids('org', org),
    subject,
    done,
    add_time: add,
    marked_as_done_time: done ? isoTime(t.completed_at) ?? add : null,
    due_date: isoDay(t.deadline_at),
    note: text || null,
  };
  if (!deals.length) return [{ id: /** @type {number} */ (ids('task', tid)), deal_id: null, ...base }];
  return deals.map((rid) => ({ id: /** @type {number} */ (ids('task', `${tid}:${rid}`)), deal_id: ids('deal', rid), ...base }));
}
