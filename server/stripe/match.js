// Stripe customer → CRM org, tiers 1 to 4 in order, first hit wins (Spec: Stripe to CRM matching).
// 1 metadata key = org id (High). 2 customer email = a person's email (High). 3 work domain = the
// org's domain (Medium). 4 normalised name = org name (Low: Flagged until approved).
// Two orgs at the same tier = no match. Free email domains never match at tier 3.

/**
 * @typedef {{ org_id: number | null, tier: 1 | 2 | 3 | 4 | null, evidence: string, ambiguous?: boolean, person_id?: number }} Match
 *   person_id: the CRM person whose email matched (tier 2), also when that person has no org
 */

/** Lower case, strip Ltd, Limited, LLC, Inc, PLC and punctuation. @param {string | null | undefined} s */
export function normaliseName(s) {
  return String(s ?? '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(ltd|limited|llc|inc|plc)\b/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * The org's domain: its own field if the CRM has one, else the most common work domain among its persons.
 * @param {import('../crm/model.js').Crm} crm @param {string[]} freeDomains
 * @returns {Map<number, string>}
 */
export function orgDomains(crm, freeDomains) {
  /** @type {Map<number, Map<string, number>>} */
  const counts = new Map();
  for (const p of crm.people) {
    if (p.org_id == null) continue;
    for (const e of p.emails) {
      const d = /@([^@\s]+)$/.exec(String(e).toLowerCase())?.[1];
      if (!d || freeDomains.includes(d)) continue;
      const m = counts.get(p.org_id) ?? new Map();
      m.set(d, (m.get(d) ?? 0) + 1);
      counts.set(p.org_id, m);
    }
  }
  /** @type {Map<number, string>} */
  const out = new Map();
  for (const o of crm.orgs) {
    const own = /** @type {any} */ (o).domain;
    if (own) { out.set(o.id, String(own).toLowerCase()); continue; }
    const m = counts.get(o.id);
    if (!m) continue;
    const best = [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    out.set(o.id, best[0]);
  }
  return out;
}

/**
 * @param {import('./model.js').Billing} billing
 * @param {import('../crm/model.js').Crm} crm
 * @param {{ metadata_key: string, free_email_domains: string[], approved?: Record<string, number> }} o approved: customer id → org id the founder linked
 * @returns {Map<string, Match>}
 */
export function matchCustomers(billing, crm, o) {
  const orgIds = new Set(crm.orgs.map((x) => x.id));
  /** @type {Map<string, Set<number>>} */
  const byEmail = new Map();
  /** email → people with it, org or not */
  /** @type {Map<string, number[]>} */
  const personByEmail = new Map();
  for (const p of crm.people) {
    for (const e of p.emails) personByEmail.set(String(e).trim().toLowerCase(), [...(personByEmail.get(String(e).trim().toLowerCase()) ?? []), p.id]);
    if (p.org_id == null) continue;
    for (const e of p.emails) {
      const k = String(e).trim().toLowerCase();
      const s = byEmail.get(k) ?? new Set();
      s.add(p.org_id);
      byEmail.set(k, s);
    }
  }
  /** @type {Map<string, Set<number>>} */
  const byDomain = new Map();
  for (const [id, d] of orgDomains(crm, o.free_email_domains)) {
    const s = byDomain.get(d) ?? new Set();
    s.add(id);
    byDomain.set(d, s);
  }
  /** @type {Map<string, Set<number>>} */
  const byName = new Map();
  for (const org of crm.orgs) {
    const n = normaliseName(/** @type {any} */ (org).name);
    if (!n) continue;
    const s = byName.get(n) ?? new Set();
    s.add(org.id);
    byName.set(n, s);
  }

  /** @type {Map<string, Match>} */
  const out = new Map();
  for (const c of billing.customers) {
    const manual = o.approved?.[c.id];
    if (manual != null && orgIds.has(manual)) { out.set(c.id, { org_id: manual, tier: 1, evidence: 'linked by you' }); continue; }
    /** @type {[1 | 2 | 3 | 4, Set<number> | undefined, string][]} */
    const tiers = [
      [1, (() => { const v = c.metadata[o.metadata_key]; const n = Number(v); return v != null && orgIds.has(n) ? new Set([n]) : undefined; })(), `metadata ${o.metadata_key}`],
      [2, c.email ? byEmail.get(c.email) : undefined, 'same email as a person in the CRM'],
      [3, c.domain ? byDomain.get(c.domain) : undefined, `same email domain (${c.domain})`],
      [4, byName.get(normaliseName(c.name)), 'same company name only'],
    ];
    /** @type {Match} */
    let m = { org_id: null, tier: null, evidence: 'no match' };
    for (const [tier, hit, evidence] of tiers) {
      if (!hit || !hit.size) continue;
      m = hit.size === 1 ? { org_id: [...hit][0], tier, evidence } : { org_id: null, tier, evidence: `matches ${hit.size} orgs`, ambiguous: true };
      break;
    }
    // In the CRM as a person with no org: not untracked, and B1 can find it by the deal's person.
    const people = c.email ? personByEmail.get(c.email) ?? [] : [];
    if (m.org_id == null && !m.ambiguous && people.length === 1) m = { org_id: null, tier: 2, evidence: 'same email as a person with no org', person_id: people[0] };
    else if (m.tier === 2 && people.length === 1) m = { ...m, person_id: people[0] };
    out.set(c.id, m);
  }
  return out;
}
