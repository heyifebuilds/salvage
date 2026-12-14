// Pipedrive connector, part 1: map Pipedrive records into the neutral CRM model.
// A reply that doesn't have the shape the Spec relies on throws ShapeError: the caller saves it
// under fixtures/recorded/ and stops, rather than guessing.

export class ShapeError extends Error {
  /** @param {string} kind @param {string} field @param {unknown} sample */
  constructor(kind, field, sample) {
    super(`Pipedrive ${kind} reply has no usable ${field}`);
    this.code = 'shape_mismatch';
    this.kind = kind;
    this.field = field;
    this.sample = sample;
  }
}

/** v1 times are "YYYY-MM-DD HH:MM:SS" in UTC; v2 times are ISO 8601. @param {unknown} t */
export function isoTime(t) {
  if (t == null || t === '') return null;
  const s = String(t);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(s)) return `${s.replace(' ', 'T')}Z`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) return s;
  return null;
}

const id = (/** @type {any} */ v) => (v == null ? null : typeof v === 'object' ? (v.value ?? v.id ?? null) : Number(v));
const STATUSES = new Set(['open', 'won', 'lost']);

/** @param {any} d v2 deal @param {{ archived?: boolean }} [o] */
export function mapDeal(d, o = {}) {
  if (!Number.isInteger(d?.id)) throw new ShapeError('deal', 'id', d);
  if (!STATUSES.has(d.status)) throw new ShapeError('deal', 'status', d);
  if (!isoTime(d.add_time)) throw new ShapeError('deal', 'add_time', d);
  return {
    id: d.id, title: d.title == null ? null : String(d.title), org_id: id(d.org_id), person_id: id(d.person_id), owner_id: id(d.owner_id), pipeline_id: id(d.pipeline_id), stage_id: id(d.stage_id),
    status: d.status, value: d.value == null ? null : Number(d.value), currency: d.currency ?? null,
    lost_reason: d.lost_reason ?? null, lost_time: isoTime(d.lost_time), won_time: isoTime(d.won_time), close_time: isoTime(d.close_time),
    stage_change_time: isoTime(d.stage_change_time), expected_close_date: d.expected_close_date ?? null,
    add_time: /** @type {string} */ (isoTime(d.add_time)), update_time: isoTime(d.update_time),
    origin: d.origin ?? null, channel: d.channel == null ? null : String(d.channel), channel_id: d.channel_id ?? null,
    source_lead_id: d.source_lead_id ?? null, label_ids: d.label_ids ?? [],
    last_incoming_mail_time: isoTime(d.last_incoming_mail_time), last_outgoing_mail_time: isoTime(d.last_outgoing_mail_time),
    email_messages_count: d.email_messages_count == null ? null : Number(d.email_messages_count),
    is_archived: Boolean(o.archived || d.is_archived), is_deleted: Boolean(d.is_deleted),
    // Custom fields ride along in raw_json, for a mapped field such as the billing start date (v2).
    ...(d.custom_fields && typeof d.custom_fields === 'object' && Object.keys(d.custom_fields).length ? { raw_json: JSON.stringify({ custom_fields: d.custom_fields }) } : {}),
  };
}

/** @param {any} a v2 activity */
export function mapActivity(a) {
  if (!Number.isInteger(a?.id)) throw new ShapeError('activity', 'id', a);
  if (!isoTime(a.add_time)) throw new ShapeError('activity', 'add_time', a);
  const primary = Array.isArray(a.participants) ? a.participants.find((/** @type {any} */ p) => p.primary) ?? a.participants[0] : null;
  return {
    id: a.id, deal_id: id(a.deal_id), person_id: id(a.person_id) ?? id(primary?.person_id), org_id: id(a.org_id),
    subject: a.subject ?? null, done: Boolean(a.done), add_time: /** @type {string} */ (isoTime(a.add_time)),
    marked_as_done_time: isoTime(a.marked_as_done_time), due_date: a.due_date ?? null, note: a.note ?? null,
  };
}

/** @param {any} n v1 note */
export function mapNote(n) {
  if (!Number.isInteger(n?.id)) throw new ShapeError('note', 'id', n);
  if (!isoTime(n.add_time)) throw new ShapeError('note', 'add_time', n);
  return { id: n.id, deal_id: id(n.deal_id), person_id: id(n.person_id), org_id: id(n.org_id), content: n.content ?? null, add_time: /** @type {string} */ (isoTime(n.add_time)) };
}

/** @param {any} p v2 person */
export function mapPerson(p) {
  if (!Number.isInteger(p?.id)) throw new ShapeError('person', 'id', p);
  const emails = (p.emails ?? []).map((/** @type {any} */ e) => (typeof e === 'string' ? e : e?.value)).filter(Boolean);
  return { id: p.id, name: p.name ?? null, org_id: id(p.org_id), emails, label_ids: p.label_ids ?? [], marketing_status: p.marketing_status ?? null, country: country(p.postal_address) };
}

/** @param {any} o v2 organization */
export function mapOrg(o) {
  if (!Number.isInteger(o?.id)) throw new ShapeError('organization', 'id', o);
  return { id: o.id, name: o.name ?? null, label_ids: o.label_ids ?? [], country: country(o.address) };
}

/**
 * The country part of a Pipedrive address, if any. For the re-contact country warning only (v2).
 * Unverified against a recorded reply: a missing or differently shaped address gives null.
 * @param {any} a
 */
function country(a) {
  const c = a && typeof a === 'object' ? a.country : null;
  return typeof c === 'string' && c.trim() ? c.trim().slice(0, 60) : null;
}

/** @param {any} s v2 stage */
export function mapStage(s) {
  if (!Number.isInteger(s?.id) || !s.name) throw new ShapeError('stage', 'id or name', s);
  return { id: s.id, pipeline_id: Number(s.pipeline_id), name: String(s.name), order_nr: s.order_nr ?? null };
}
