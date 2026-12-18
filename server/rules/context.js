// Builds the read-only view every rule works from: records indexed by deal, org and person,
// org domains, and the do-not-contact list. Rules never fetch; they only read this.

import { localDate } from '../util/dates.js';
import { stripHtml, emailDomain, tokens, containsPhrase } from '../util/text.js';

/**
 * @typedef {import('../crm/model.js').Deal} Deal
 * @typedef {import('../crm/model.js').Activity} Activity
 * @typedef {import('../crm/model.js').Note} Note
 * @typedef {import('../crm/model.js').Person} Person
 * @typedef {import('../crm/model.js').Org} Org
 * @typedef {import('../crm/model.js').Crm} Crm
 */

/**
 * Every task the app writes starts with this (14 Dec rule: reps can see what the app added).
 * Only for writing: detection uses the rls tag alone, since a rep can type "Salvage: ..." by hand.
 */
export const APP_SUBJECT_PREFIX = 'Salvage: ';

/** Phrases that hold a deal until the founder clears it (Trust and safety, opt-out phrases). */
export const OPT_OUT_PHRASES = [
  'unsubscribe', 'unsubscribed', 'unsubscribing', 'remove me', 'remove us', 'removed me', 'removed us', 'removed from your list',
  'removed from the list', 'stop emailing', 'stop email', 'stop contacting', 'stop calling', "don't contact", 'do not contact',
  'dont contact', "don't email", 'do not email', 'opt out', 'opted out', 'no more emails', 'take me off', 'take us off',
];

/**
 * @param {Crm} crm
 * @param {import('../settings/schema.js').Settings} settings
 * @param {string} asOf YYYY-MM-DD
 * @param {{ payingOrgs?: Set<number>, crmName?: string }} [extra] payingOrgs (v2): orgs with an active
 *   Stripe subscription. crmName: for labels, default Pipedrive.
 */
export function buildContext(crm, settings, asOf, extra = {}) {
  const tz = settings.time_zone;
  /** @template T @param {T[]} rows @param {(r: T) => number | null | undefined} key */
  const groupBy = (rows, key) => {
    /** @type {Map<number, T[]>} */
    const m = new Map();
    for (const r of rows) {
      const k = key(r);
      if (k == null) continue;
      const list = m.get(k);
      if (list) list.push(r);
      else m.set(k, [r]);
    }
    return m;
  };

  /** Anything the app wrote never counts as a touch: its tag "rls:<action id>" in the note. The subject alone proves nothing. */
  const tag = new RegExp(`(^|[\\s>[])${settings.app_marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9a-z_-]+`, 'i');
  const isAppActivity = (/** @type {Activity} */ a) => Boolean(a.note && tag.test(a.note));
  const isAppNote = (/** @type {Note} */ n) => Boolean(n.content && tag.test(n.content));
  const activities = crm.activities.filter((a) => !isAppActivity(a));
  const notes = crm.notes.filter((n) => !isAppNote(n)).map((n) => ({ ...n, text: stripHtml(n.content) }));

  const people = new Map(crm.people.map((p) => [p.id, p]));
  const orgs = new Map(crm.orgs.map((o) => [o.id, o]));
  const free = new Set(settings.free_email_domains);

  // Org domains come from its people's work emails (Pipedrive orgs have no standard domain field).
  /** @type {Map<number, Set<string>>} */
  const orgDomains = new Map();
  for (const p of crm.people) {
    if (p.org_id == null) continue;
    for (const e of p.emails) {
      const d = emailDomain(e);
      if (!d || free.has(d)) continue;
      if (!orgDomains.has(p.org_id)) orgDomains.set(p.org_id, new Set());
      orgDomains.get(p.org_id)?.add(d);
    }
  }

  // Archived deals stay in for the revival rules (old lost deals are often archived), but an
  // archived open deal is not live work: no Q1, and it doesn't block revivals on its org.
  const liveDeals = crm.deals.filter((d) => !d.is_deleted && !(d.is_archived && d.status === 'open'));
  const dealsByOrg = groupBy(liveDeals, (d) => d.org_id);
  /** A deal's company domains: its org's, else its person's work email domain. */
  const dealDomains = (/** @type {Deal} */ d) => {
    const out = new Set(d.org_id != null ? orgDomains.get(d.org_id) ?? [] : []);
    const p = d.person_id != null ? people.get(d.person_id) : undefined;
    for (const e of p?.emails ?? []) {
      const dom = emailDomain(e);
      if (dom && !free.has(dom)) out.add(dom);
    }
    return out;
  };
  /** Orgs with an open deal, and the domains open deals belong to. */
  const openDeals = liveDeals.filter((d) => d.status === 'open');
  const openOrgs = new Set(openDeals.filter((d) => d.org_id != null).map((d) => /** @type {number} */ (d.org_id)));
  const openDomains = new Set(openDeals.flatMap((d) => [...dealDomains(d)]));
  // Won deals, latest win per org and per domain: a company that bought since a deal was lost is
  // a current customer, even with no customer label and no Stripe.
  /** @type {Map<number, string>} */
  const wonByOrg = new Map();
  /** @type {Map<string, string>} */
  const wonByDomain = new Map();
  for (const d of liveDeals) {
    if (d.status !== 'won' || !d.won_time) continue;
    if (d.org_id != null && (wonByOrg.get(d.org_id) ?? '') < d.won_time) wonByOrg.set(d.org_id, d.won_time);
    for (const dom of dealDomains(d)) if ((wonByDomain.get(dom) ?? '') < d.won_time) wonByDomain.set(dom, d.won_time);
  }
  const later = (/** @type {string | undefined} */ won, /** @type {string} */ lost) => won != null && Date.parse(won) > Date.parse(lost);

  const optOut = OPT_OUT_PHRASES.map((p) => tokens(p));
  const hasOptOut = (/** @type {string | null | undefined} */ text) => {
    const t = tokens(text);
    return optOut.some((p) => containsPhrase(t, p));
  };

  /**
   * Opt-out holds. A phrase in a deal's lost reason, notes, or activity subjects or notes, or in any note or
   * activity on its person, holds every deal for that person (and the deal itself if it has none).
   */
  const notesByDeal = groupBy(notes, (n) => n.deal_id);
  const activitiesByDeal = groupBy(activities, (a) => a.deal_id);
  // Opt-out reads every note and every activity, subject and note, the app's own included: an rls
  // tag only proves the app wrote the task once, not that a rep didn't add "stop emailing" to it
  // since (Security pass, 14 Dec). Skipping app-made items is for counting touches only.
  const optNoteHit = (/** @type {Note} */ n) => hasOptOut(stripHtml(n.content));
  const optActHit = (/** @type {Activity} */ a) => hasOptOut(a.subject) || hasOptOut(stripHtml(a.note));
  const allNotesByDeal = groupBy(crm.notes, (n) => n.deal_id);
  const allActsByDeal = groupBy(crm.activities, (a) => a.deal_id);
  const heldPeople = new Set();
  const held = new Set();
  for (const n of crm.notes) if (n.person_id != null && optNoteHit(n)) heldPeople.add(n.person_id);
  for (const a of crm.activities) if (a.person_id != null && optActHit(a)) heldPeople.add(a.person_id);
  for (const d of crm.deals) {
    const hit = hasOptOut(d.lost_reason) || (allNotesByDeal.get(d.id) ?? []).some(optNoteHit) || (allActsByDeal.get(d.id) ?? []).some(optActHit);
    if (!hit) continue;
    if (d.person_id != null) heldPeople.add(d.person_id);
    held.add(d.id);
  }
  for (const d of liveDeals) if (d.person_id != null && heldPeople.has(d.person_id)) held.add(d.id);

  const dncLabels = new Set(settings.skips.dnc_person_label_ids);
  const customerLabels = new Set(settings.skips.customer_org_label_ids);
  const dncGroupReasons = new Set(Object.entries(settings.lost_reasons.map).filter(([, g]) => g === 'do_not_contact').map(([r]) => r.trim().toLowerCase()));

  return {
    asOf,
    tz,
    settings,
    crmName: extra.crmName ?? 'Pipedrive',
    deals: liveDeals,
    allDeals: crm.deals,
    people,
    orgs,
    orgDomains,
    dealsByOrg,
    notesByDeal,
    activitiesByDeal,
    activitiesByPerson: groupBy(activities, (a) => a.person_id),
    notesByPerson: groupBy(notes, (n) => n.person_id),
    /** @param {string} iso */
    day: (iso) => localDate(iso, tz),
    /**
     * Group for a lost reason: settings map, matched on trimmed lower-case text.
     * @param {string | null | undefined} reason
     */
    reasonGroup(reason) {
      if (!reason || !reason.trim()) return null;
      const key = reason.trim().toLowerCase();
      for (const [r, g] of Object.entries(settings.lost_reasons.map)) if (r.trim().toLowerCase() === key) return g;
      return 'other';
    },
    /**
     * Why a deal must be skipped for a rule, or null. Order follows Spec, Skipped every time.
     * @param {string} rule
     * @param {Deal} d
     * @returns {string | null}
     */
    skipFor(rule, d) {
      if (d.is_deleted) return 'deleted';
      const revival = rule === 'L1' || rule === 'L2' || rule === 'L3' || rule === 'C1';
      if (revival) {
        const org = d.org_id != null ? orgs.get(d.org_id) : undefined;
        if (org && org.label_ids.some((l) => customerLabels.has(l))) return 'current_customer';
        // v2: an active Stripe subscription on the org makes it a current customer.
        if (d.org_id != null && extra.payingOrgs?.has(d.org_id)) return 'current_customer';
        if (d.org_id != null && openOrgs.has(d.org_id)) return 'deal_open_on_org';
        if ([...dealDomains(d)].some((dom) => openDomains.has(dom))) return 'deal_open_on_domain';
        // A deal won on the same company after this one was lost: they're a customer now.
        // Lost deals only: C1 checks a won deal, which may still carry an old lost_time.
        if (d.status === 'lost' && d.lost_time && d.org_id != null && later(wonByOrg.get(d.org_id), d.lost_time)) return 'won_since_on_org';
        if (d.status === 'lost' && d.lost_time && [...dealDomains(d)].some((dom) => later(wonByDomain.get(dom), /** @type {string} */ (d.lost_time)))) return 'won_since_on_domain';
      }
      const person = d.person_id != null ? people.get(d.person_id) : undefined;
      if (person && person.label_ids.some((l) => dncLabels.has(l))) return 'do_not_contact';
      if (person && person.marketing_status === 'unsubscribed') return 'do_not_contact';
      if (d.lost_reason && dncGroupReasons.has(d.lost_reason.trim().toLowerCase())) return 'do_not_contact';
      if (held.has(d.id)) return 'opt_out_hold';
      return null;
    },
  };
}

/** @typedef {ReturnType<typeof buildContext>} Ctx */
