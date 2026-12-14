// Northwind Ledger: the made-up company every M1 leak and trap is planted in (Spec, Fake company
// test plan). One plan, two uses: seed-pipedrive.js writes it to the sandbox, and simulate()
// builds the CRM as it will look on scan day, so the golden scan runs offline.
// Every date is relative to the scan day it serves. D0 (seed day) = scan day minus 15.

import { addDays, addMonths } from '../util/dates.js';
import { normaliseBilling } from '../stripe/normalise.js';
import { defaultSettings } from '../settings/schema.js';

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const ADJ = ['Bramble', 'Copper', 'Harbour', 'Juniper', 'Kestrel', 'Larch', 'Marlow', 'Nettle', 'Oriel', 'Pennant', 'Quarry', 'Rowan', 'Saltire', 'Thistle', 'Umber', 'Vale', 'Wren', 'Yarrow', 'Alder', 'Birch'];
const NOUN = ['Analytics', 'Logistics', 'Studio', 'Partners', 'Systems', 'Foods', 'Health', 'Labs', 'Freight', 'Works', 'Media', 'Supply', 'Clinics', 'Energy', 'Homes'];
const FIRST = ['Alex', 'Jordan', 'Sam', 'Chris', 'Robin', 'Taylor', 'Morgan', 'Jamie', 'Casey', 'Riley', 'Avery', 'Quinn', 'Rowan', 'Elliot', 'Frankie', 'Harper', 'Kit', 'Nico', 'Remy', 'Sasha'];
const LAST = ['Adeyemi', 'Brennan', 'Chowdhury', 'Davies', 'Evans', 'Fraser', 'Gallagher', 'Hughes', 'Iqbal', 'Jones', 'Khan', 'Lewis', 'Murphy', 'Nowak', 'Okafor', 'Patel', 'Reid', 'Singh', 'Walsh', 'Young'];
const BG_VALUES = [600, 900, 1200, 1500, 1800, 2400, 3000, 3600, 4200, 4800, 5400, 6000, 7200, 8400, 9600, 12500];

export const SELLERS = ['Sam', 'Priya', 'Leo', 'Ana'];
/** Stage names in the one Northwind pipeline. "Proposal sent" is the proposal stage. */
export const STAGES = ['Lead in', 'Qualified', 'Demo', 'Proposal sent', 'Negotiation'];
export const LABELS = { person_dnc: 'Do not contact', org_customer: 'Customer' };
export const REASONS = { timing: 'Timing', budget: 'Budget', sso: 'No SSO', xero: 'Needed Xero sync', api: 'Needs API', quiet: 'Went quiet', competitor: 'Picked a competitor' };

/**
 * @typedef {'D0' | 'D6'} MoveDay
 * @typedef {object} PlanOrg
 * @property {string} key
 * @property {string} name
 * @property {string} domain
 * @property {boolean} [customer]
 * @typedef {{ key: string, name: string, email: string, org: string, dnc?: boolean }} PlanPersonT
 * @typedef {object} PlanDeal
 * @property {string} key  seed key, also in the title as [nw:key]
 * @property {string} title
 * @property {string} org
 * @property {string} person
 * @property {string} owner one of SELLERS
 * @property {number} value
 * @property {'open' | 'won' | 'lost'} status
 * @property {string} stage stage name on creation
 * @property {{ to: string, on: MoveDay } | null} move
 * @property {string | null} lost_reason
 * @property {string | null} lost_time ISO
 * @property {string | null} won_time ISO
 * @property {boolean} [email_d_minus_1] Mikes emails this person the day before seeding
 * @typedef {{ key: string, deal: string, content: string, add_time: string | 'after_move' }} PlanNote
 * @typedef {{ key: string, deal: string | null, person: string | null, subject: string, done: boolean }} PlanActivity
 * @typedef {{ key: string, rule: string, bucket: 'idle' | 'leaking' | 'untracked', value_gbp: number }} MustFind
 * @typedef {{ key: string, rule: string, trap: string, expect: 'none' | 'listed_zero' | 'counted_under_L2' | 'flagged' | `skipped:${string}` }} Trap
 */

/** @param {number} seed */
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/**
 * @param {{ scanDay: string, v2?: boolean }} opts scan day YYYY-MM-DD
 */
export function buildPlan({ scanDay, v2 = false }) {
  const d0 = addDays(scanDay, -15);
  const at = (/** @type {string} */ day, h = 10) => `${day}T${String(h).padStart(2, '0')}:00:00Z`;
  const daysBefore = (/** @type {number} */ n) => at(addDays(d0, -n));
  const monthsBefore = (/** @type {number} */ n) => at(addMonths(d0, -n));
  const monthName = (/** @type {number} */ offset) => MONTH_NAMES[+addMonths(d0, offset).slice(5, 7) - 1];
  const rand = rng(20261214);

  /** @type {PlanOrg[]} */ const orgs = [];
  /** @type {PlanPersonT[]} */ const people = [];
  /** @type {PlanDeal[]} */ const deals = [];
  /** @type {PlanNote[]} */ const notes = [];
  /** @type {PlanActivity[]} */ const activities = [];
  /** @type {MustFind[]} */ const mustFind = [];
  /** @type {Trap[]} */ const traps = [];

  let n = 0;
  /** A new org with one person. @param {{ customer?: boolean, dnc?: boolean, domain?: string }} [o] */
  const newOrg = (o = {}) => {
    const i = n++;
    const name = `${ADJ[i % ADJ.length]} ${NOUN[Math.floor(i / ADJ.length) % NOUN.length]}${i >= ADJ.length * NOUN.length ? ` ${i}` : ''}`;
    const domain = o.domain ?? `${name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.example`;
    const orgKey = `org${i}`;
    orgs.push({ key: orgKey, name: `${name} Ltd`, domain, ...(o.customer ? { customer: true } : {}) });
    const personKey = addPerson(orgKey, domain, o.dnc);
    return { org: orgKey, person: personKey, domain };
  };
  /** @param {string} org @param {string} domain @param {boolean} [dnc] */
  const addPerson = (org, domain, dnc) => {
    const i = people.length;
    const first = FIRST[i % FIRST.length];
    const last = LAST[Math.floor(i / FIRST.length) % LAST.length];
    const key = `person${i}`;
    people.push({ key, name: `${first} ${last}`, email: `${first}.${last}${i}@${domain}`.toLowerCase(), org, ...(dnc ? { dnc: true } : {}) });
    return key;
  };
  /** @param {string} key @param {Partial<PlanDeal> & { org?: string, person?: string }} d */
  const addDeal = (key, d) => {
    const owner = SELLERS[deals.length % SELLERS.length];
    const where = d.org ? { org: d.org, person: /** @type {string} */ (d.person) } : newOrg();
    deals.push({
      key, title: `[nw:${key}] ${orgs.find((o) => o.key === where.org)?.name.replace(/ Ltd$/, '')} deal`, owner, value: 1000, status: 'open', stage: STAGES[0],
      move: null, lost_reason: null, lost_time: null, won_time: null, ...d, ...where,
    });
  };
  /** @param {string} key @param {string} rule @param {number} value */
  const must = (key, rule, value) => mustFind.push({ key, rule, bucket: 'idle', value_gbp: value });
  /** @param {string} key @param {string} rule @param {string} trap @param {Trap['expect']} expect */
  const trap = (key, rule, trap, expect) => traps.push({ key, rule, trap, expect });

  // Q1 · 9 quiet proposals (£41,000), moved to proposal on D0, nothing after.
  [6000, 5500, 5000, 5000, 4500, 4500, 4000, 3500, 3000].forEach((v, i) => {
    const key = `Q1_${i + 1}`;
    addDeal(key, { value: v, stage: 'Qualified', move: { to: 'Proposal sent', on: 'D0' }, email_d_minus_1: i < 6 });
    must(key, 'Q1', v);
  });
  for (const i of [1, 2]) {
    addDeal(`Q1T_note_${i}`, { value: 4000, stage: 'Qualified', move: { to: 'Proposal sent', on: 'D0' } });
    notes.push({ key: `Q1T_note_${i}`, deal: `Q1T_note_${i}`, content: 'Spoke to them, they are reviewing the proposal.', add_time: 'after_move' });
    trap(`Q1T_note_${i}`, 'Q1', 'Note added after the stage change', 'none');
  }
  for (const i of [1, 2]) {
    addDeal(`Q1T_d6_${i}`, { value: 4000, stage: 'Qualified', move: { to: 'Proposal sent', on: 'D6' } });
    trap(`Q1T_d6_${i}`, 'Q1', 'Moved to proposal on D6', 'none');
  }
  {
    const w = newOrg({ dnc: true });
    addDeal('Q1T_dnc', { value: 4000, stage: 'Qualified', move: { to: 'Proposal sent', on: 'D0' }, ...w });
    trap('Q1T_dnc', 'Q1', 'Person on do-not-contact', 'skipped:do_not_contact');
  }

  // L1 · 15 lost on timing or budget (£15,000), lost 4 to 11 months before D0.
  for (let i = 0; i < 15; i++) {
    const key = `L1_${i + 1}`;
    addDeal(key, { status: 'lost', lost_reason: i < 8 ? REASONS.timing : REASONS.budget, lost_time: monthsBefore(4 + (i % 8)) });
    must(key, 'L1', 1000);
  }
  for (const i of [1, 2, 3, 4]) {
    addDeal(`L1T_open_${i}`, { status: 'lost', lost_reason: REASONS.timing, lost_time: monthsBefore(6) });
    const host = /** @type {PlanDeal} */ (deals.at(-1));
    addDeal(`L1T_open_${i}_live`, { org: host.org, person: host.person, stage: 'Demo', value: 2400 });
    activities.push({ key: `L1T_open_${i}_live_call`, deal: `L1T_open_${i}_live`, person: null, subject: 'Demo call', done: true });
    trap(`L1T_open_${i}`, 'L1', 'Org has an open deal', 'skipped:deal_open_on_org');
  }
  {
    addDeal('L1T_domain', { status: 'lost', lost_reason: REASONS.budget, lost_time: monthsBefore(5) });
    const host = /** @type {PlanDeal} */ (deals.at(-1));
    const domain = /** @type {PlanOrg} */ (orgs.find((o) => o.key === host.org)).domain;
    const w = newOrg({ domain });
    addDeal('L1T_domain_live', { ...w, stage: 'Lead in', value: 3000 });
    activities.push({ key: 'L1T_domain_live_call', deal: 'L1T_domain_live', person: null, subject: 'Intro call', done: true });
    trap('L1T_domain', 'L1', 'New deal on another org with the same email domain', 'skipped:deal_open_on_domain');
  }
  for (const [k, m] of /** @type {const} */ ([['L1T_2m_1', 2], ['L1T_2m_2', 2], ['L1T_13m', 13]])) {
    addDeal(k, { status: 'lost', lost_reason: REASONS.timing, lost_time: monthsBefore(m) });
    trap(k, 'L1', m === 2 ? 'Lost 2 months ago' : 'Lost 13 months ago', 'none');
  }
  for (const i of [1, 2]) {
    addDeal(`L1T_dnc_${i}`, { status: 'lost', lost_reason: REASONS.timing, lost_time: monthsBefore(7), ...newOrg({ dnc: true }) });
    trap(`L1T_dnc_${i}`, 'L1', 'Person on do-not-contact', 'skipped:do_not_contact');
  }
  addDeal('L1T_customer', { status: 'lost', lost_reason: REASONS.budget, lost_time: monthsBefore(8), ...newOrg({ customer: true }) });
  trap('L1T_customer', 'L1', 'Org labelled Customer', 'skipped:current_customer');
  {
    const host = /** @type {PlanDeal} */ (deals.find((d) => d.key === 'L1_1'));
    const person = addPerson(host.org, /** @type {PlanOrg} */ (orgs.find((o) => o.key === host.org)).domain);
    addDeal('L1T_small', { org: host.org, person, status: 'lost', lost_reason: REASONS.timing, lost_time: monthsBefore(6), value: 600 });
    trap('L1T_small', 'L1', 'Second, smaller deal (£600) on an org that already has one', 'listed_zero');
  }
  for (const i of [1, 2, 3]) {
    addDeal(`L1T_blank_${i}`, { status: 'lost', lost_reason: null, lost_time: monthsBefore(6) });
    notes.push({ key: `L1T_blank_${i}`, deal: `L1T_blank_${i}`, content: 'Revisit when budget frees up.', add_time: at(addDays(addMonths(d0, -6), 1)) });
    trap(`L1T_blank_${i}`, 'L1', 'Blank reason, note "revisit when budget frees up" (Flagged in v2)', 'none');
  }

  // L2 · SSO shipped D0-150: 7 lost for it (£64,000). Xero sync shipped D0-100: 3 (£22,500).
  [[12500, 160], [11000, 200], [9500, 250], [9000, 300], [8500, 400], [7500, 500], [6000, 600]].forEach(([v, ago], i) => {
    const key = `L2_SSO_${i + 1}`;
    addDeal(key, { status: 'lost', lost_reason: REASONS.sso, lost_time: daysBefore(ago), value: v });
    must(key, 'L2', v);
  });
  notes.push({ key: 'L2_SSO_7_note', deal: 'L2_SSO_7', content: `They asked us to come back in ${monthName(-2)}.`, add_time: daysBefore(200) });
  trap('L2_SSO_7', 'L3', 'One of the 7 SSO deals also has a past "come back in" note', 'counted_under_L2');
  [[9000, 130], [7500, 200], [6000, 300]].forEach(([v, ago], i) => {
    const key = `L2_XERO_${i + 1}`;
    addDeal(key, { status: 'lost', lost_reason: REASONS.xero, lost_time: daysBefore(ago), value: v });
    must(key, 'L2', v);
  });
  for (const [k, ago] of /** @type {const} */ ([['L2T_xero_after_1', 60], ['L2T_xero_after_2', 30]])) {
    addDeal(k, { status: 'lost', lost_reason: REASONS.xero, lost_time: daysBefore(ago), value: 5000 });
    trap(k, 'L2', 'Lost for Xero sync after it shipped', 'none');
  }
  addDeal('L2T_api', { status: 'lost', lost_reason: REASONS.api, lost_time: daysBefore(90), value: 5000 });
  trap('L2T_api', 'L2', 'Reason "Needs API" (one-word generic alias)', 'none');
  addDeal('L2T_security', { status: 'lost', lost_reason: null, lost_time: daysBefore(120), value: 5000 });
  notes.push({ key: 'L2T_security', deal: 'L2T_security', content: 'Call: security team was not happy with logins.', add_time: daysBefore(119) });
  trap('L2T_security', 'L2', 'Blank reason, call note about logins (Flagged in v2)', 'none');

  // L3 · 8 "come back later" (£12,000). Note written D0-200.
  for (let i = 0; i < 8; i++) {
    const key = `L3_${i + 1}`;
    addDeal(key, { status: 'lost', lost_reason: REASONS.quiet, lost_time: daysBefore(210), value: 1500 });
    notes.push({ key, deal: key, content: i < 6 ? `Good call. They asked us to come back in ${monthName(-2)}.` : 'They asked us to come back next quarter.', add_time: daysBefore(200) });
    must(key, 'L3', 1500);
  }
  for (const i of [1, 2]) {
    addDeal(`L3T_future_${i}`, { status: 'lost', lost_reason: REASONS.quiet, lost_time: daysBefore(210), value: 1500 });
    notes.push({ key: `L3T_future_${i}`, deal: `L3T_future_${i}`, content: `They asked us to come back in ${monthName(2)}.`, add_time: daysBefore(200) });
    trap(`L3T_future_${i}`, 'L3', 'Future date', 'none');
  }
  addDeal('L3T_numeric', { status: 'lost', lost_reason: REASONS.quiet, lost_time: daysBefore(210), value: 1500 });
  notes.push({ key: 'L3T_numeric', deal: 'L3T_numeric', content: 'Come back on 03/04/2026.', add_time: daysBefore(200) });
  trap('L3T_numeric', 'L3', '"03/04/2026"', 'none');
  addDeal('L3T_activity', { status: 'lost', lost_reason: REASONS.quiet, lost_time: daysBefore(210), value: 1500 });
  notes.push({ key: 'L3T_activity', deal: 'L3T_activity', content: `They asked us to come back in ${monthName(-2)}.`, add_time: daysBefore(200) });
  activities.push({ key: 'L3T_activity_call', deal: 'L3T_activity', person: null, subject: 'Catch-up call', done: true });
  trap('L3T_activity', 'L3', 'Activity after the date', 'none');
  addDeal('L3T_optout', { status: 'lost', lost_reason: REASONS.quiet, lost_time: daysBefore(210), value: 1500 });
  notes.push({ key: 'L3T_optout', deal: 'L3T_optout', content: `Come back in ${monthName(-2)}. Actually, please remove me from your list.`, add_time: daysBefore(200) });
  trap('L3T_optout', 'L3', 'Note "please remove me from your list"', 'skipped:opt_out_hold');

  // Background: built clean, must find nothing.
  const lostSoFar = deals.filter((d) => d.status === 'lost').length;
  const openSoFar = deals.filter((d) => d.status === 'open').length;
  const pick = () => BG_VALUES[Math.floor(rand() * BG_VALUES.length)];
  for (let i = 0; i < 120; i++) addDeal(`BG_won_${i + 1}`, { status: 'won', won_time: daysBefore(200 + i * 4), value: pick() });
  for (let i = 0; i < 120 - lostSoFar; i++) {
    const old = i < 40;
    addDeal(`BG_lost_${i + 1}`, old
      ? { status: 'lost', lost_reason: REASONS.timing, lost_time: monthsBefore(25 + (i % 6)), value: pick() }
      : { status: 'lost', lost_reason: REASONS.competitor, lost_time: monthsBefore(1 + (i % 11)), value: pick() });
  }
  for (let i = 0; i < 60 - openSoFar; i++) {
    const key = `BG_open_${i + 1}`;
    addDeal(key, { stage: STAGES[i % 3], value: pick() });
    activities.push({ key: `${key}_call`, deal: key, person: null, subject: 'Call', done: true });
  }

  // v2 · Stripe plants and traps (Spec: Fake company test plan, C1, B1, B3, B2). After every M1 draw,
  // so the M1 plan is the same with or without them.
  const stripe = v2 ? stripePlants({ newOrg, addDeal, deals, people, orgs, activities, mustFind, traps, daysBefore, monthsBefore, scanDay, d0 }) : null;

  const features = [
    { name: 'SSO', aliases: ['sso', 'single sign on'], shipped_on: addDays(d0, -150) },
    { name: 'Xero sync', aliases: ['xero sync', 'xero'], shipped_on: addDays(d0, -100) },
    { name: 'Public API', aliases: ['public api', 'api'], shipped_on: addDays(d0, -30) },
  ];
  return { scan_day: scanDay, d0, orgs, people, deals, notes, activities, features, stripe, planted: { must_find: mustFind, traps } };
}

/**
 * The Stripe side of Northwind, as Stripe's own objects (unix seconds, pence). Customer metadata
 * names the org by plan key; simulateBilling swaps in the real org id.
 * @param {any} p the plan builders
 */
function stripePlants(p) {
  const unix = (/** @type {string} */ iso) => Math.floor(Date.parse(iso) / 1000);
  const inDays = (/** @type {number} */ n) => unix(`${addDays(p.scanDay, n)}T10:00:00Z`);
  /** @type {any[]} */ const customers = [];
  /** @type {any[]} */ const subscriptions = [];
  /** @type {any[]} */ const invoices = [];
  /** @type {any[]} */ const disputes = [];
  /** @type {any[]} */ const payment_intents = [];
  const personOf = (/** @type {string} */ org) => p.people.find((/** @type {any} */ x) => x.org === org);
  const orgName = (/** @type {string} */ org) => p.orgs.find((/** @type {any} */ x) => x.key === org).name;
  /** @param {string} key @param {{ org?: string, email?: string, name?: string, byMetadata?: boolean }} o */
  const customer = (key, o) => {
    const id = `cus_nw_${key}`;
    customers.push({ id, object: 'customer', email: o.email ?? (o.org ? personOf(o.org).email : null), name: o.name ?? (o.org ? orgName(o.org) : null), metadata: o.byMetadata ? { pipedrive_org_key: o.org } : {}, livemode: false });
    return id;
  };
  const plan = (/** @type {number} */ pence) => ({ data: [{ quantity: 1, price: { unit_amount: pence, currency: 'gbp', recurring: { interval: 'month', interval_count: 1 } } }] });
  /** @param {string} key @param {string} cus @param {Record<string, any>} o */
  const sub = (key, cus, o) => subscriptions.push({ id: `sub_nw_${key}`, object: 'subscription', customer: cus, currency: 'gbp', items: plan(o.pence ?? 25000), status: 'active', created: o.created, trial_end: null, canceled_at: null, ended_at: null, cancellation_details: null, livemode: false, ...o.extra });
  /** @param {string} key @param {string} cus @param {Record<string, any>} o */
  const invoice = (key, cus, o) => {
    const id = `in_nw_${key}`;
    invoices.push({ id, object: 'invoice', customer: cus, subscription: null, currency: 'gbp', collection_method: 'charge_automatically', attempt_count: 0, due_date: null, amount_paid: 0, livemode: false, status_transitions: { paid_at: null, finalized_at: o.created }, ...o });
    return id;
  };
  const won = (/** @type {string} */ key, /** @type {number} */ daysAgo, /** @type {number} */ value, /** @type {Record<string, any>} */ extra = {}) => {
    const w = p.newOrg();
    p.addDeal(key, { status: 'won', won_time: p.daysBefore(daysAgo), value, ...w, ...extra });
    return w.org;
  };

  // C1 · 4 ex-customers on good terms: £250 a month, started 12 months before D0, ended a month later.
  const c1Sub = (/** @type {string} */ key, /** @type {string} */ org, /** @type {Record<string, any>} */ o = {}) => {
    const cus = customer(key, { org });
    const start = unix(p.monthsBefore(12));
    const end = o.endedAt ?? unix(p.monthsBefore(11));
    sub(key, cus, { created: start, extra: { status: 'canceled', canceled_at: end, ended_at: end, cancellation_details: { reason: o.reason ?? 'cancellation_requested', feedback: o.feedback ?? 'too_expensive' } } });
    invoice(`${key}_1`, cus, { created: start, status: 'paid', amount_due: 25000, amount_paid: 25000, amount_remaining: 0, status_transitions: { paid_at: start, finalized_at: start } });
    return cus;
  };
  for (let i = 1; i <= 4; i++) {
    const org = won(`C1_${i}`, 400, 3000);
    c1Sub(`C1_${i}`, org);
    p.mustFind.push({ key: org, rule: 'C1', bucket: 'idle', value_gbp: 3000 });
  }
  /** @type {[string, Record<string, any>][]} */
  const c1Traps = [
    ['payment_failed', { reason: 'payment_failed', feedback: null }],
    ['uncollectible', {}],
    ['dispute', {}],
    ['ended_3m', { endedAt: unix(`${addDays(p.scanDay, -91)}T10:00:00Z`) }],
    ['low_quality', { feedback: 'low_quality' }],
  ];
  for (const [what, o] of c1Traps) {
    const key = `C1T_${what}`;
    const org = won(key, 420, 3000);
    const cus = c1Sub(key, org, o);
    if (what === 'uncollectible') invoice(`${key}_bad`, cus, { created: unix(p.monthsBefore(11)), status: 'uncollectible', amount_due: 25000, amount_remaining: 25000 });
    if (what === 'dispute') {
      payment_intents.push({ id: `pi_nw_${key}`, customer: cus });
      disputes.push({ id: `dp_nw_${key}`, payment_intent: `pi_nw_${key}`, status: 'lost', created: unix(p.monthsBefore(11)) });
    }
    p.traps.push({ key: org, rule: 'C1', trap: `C1 ${what.replace(/_/g, ' ')}`, expect: 'none' });
  }

  // B1 · 4 won 20 to 90 days before D0, matched (2 by metadata, 2 by email), nothing billed.
  [[4200, 20], [5800, 40], [7100, 65], [9500, 90]].forEach(([value, ago], i) => {
    const key = `B1_${i + 1}`;
    const org = won(key, ago, value);
    customer(key, { org, byMetadata: i < 2, email: i < 2 ? `billing@${p.orgs.find((/** @type {any} */ x) => x.key === org).domain}` : undefined });
    p.mustFind.push({ key, rule: 'B1', bucket: 'leaking', value_gbp: value });
  });
  // B1 · billed later or unsure: listed in Flagged, not counted.
  {
    const a = won('B1T_invoice_not_due', 30, 6000);
    invoice('B1T_invoice_not_due', customer('B1T_invoice_not_due', { org: a }), { created: inDays(-20), collection_method: 'send_invoice', status: 'open', due_date: inDays(10), amount_due: 600000, amount_remaining: 600000 });
    const b = won('B1T_trial', 30, 6000);
    sub('B1T_trial', customer('B1T_trial', { org: b }), { created: inDays(-25), extra: { status: 'trialing', trial_end: inDays(20) } });
    const c = won('B1T_billing_start', 30, 6000, { custom_fields: { nw_billing_start: addDays(p.scanDay, 30) } });
    customer('B1T_billing_start', { org: c });
    const d = won('B1T_part_paid', 30, 12000);
    invoice('B1T_part_paid', customer('B1T_part_paid', { org: d }), { created: inDays(-25), status: 'paid', amount_due: 200000, amount_paid: 200000, amount_remaining: 0, status_transitions: { paid_at: inDays(-25), finalized_at: inDays(-25) } });
    const e = won('B1T_name_only', 30, 6000);
    customer('B1T_name_only', { name: orgName(e), email: 'accounts.nw@gmail.com' });
    for (const k of ['B1T_invoice_not_due', 'B1T_trial', 'B1T_billing_start', 'B1T_part_paid', 'B1T_name_only']) p.traps.push({ key: k, rule: 'B1', trap: k.slice(4).replace(/_/g, ' '), expect: 'flagged' });
  }
  // B1 · paid: 15 days before the win, and 10 paid after it. No finding.
  {
    const org = won('B1T_prepaid', 45, 5000);
    invoice('B1T_prepaid', customer('B1T_prepaid', { org }), { created: unix(p.daysBefore(60)), status: 'paid', amount_due: 500000, amount_paid: 500000, amount_remaining: 0, status_transitions: { paid_at: unix(p.daysBefore(60)), finalized_at: unix(p.daysBefore(60)) } });
    p.traps.push({ key: 'B1T_prepaid', rule: 'B1', trap: 'Paid 15 days before the win', expect: 'none' });
    for (let i = 1; i <= 10; i++) {
      const key = `B1T_paid_${i}`;
      const o = won(key, 20 + i * 5, 3000);
      const t = unix(p.daysBefore(10 + i * 5));
      invoice(key, customer(key, { org: o }), { created: t, status: 'paid', amount_due: 300000, amount_paid: 300000, amount_remaining: 0, status_transitions: { paid_at: t, finalized_at: t } });
      p.traps.push({ key, rule: 'B1', trap: 'Paid after the win', expect: 'none' });
    }
  }

  // B3 · 5 invoices: 4 failed charges (one try, no retries), 1 send_invoice made 45 days before D0 and
  // due 31 days before D0 (46 days overdue on scan day). Nothing logged after.
  [1800, 2100, 2400, 2700, 3300].forEach((gbp, i) => {
    const key = `B3_${i + 1}`;
    const org = won(key, 300, 5000);
    const cus = customer(key, { org });
    const overdue = i === 4;
    const id = invoice(key, cus, overdue
      ? { created: unix(p.daysBefore(45)), collection_method: 'send_invoice', status: 'open', due_date: unix(p.daysBefore(31)), amount_due: gbp * 100, amount_remaining: gbp * 100 }
      : { created: unix(p.daysBefore(5)), status: 'open', attempt_count: 1, amount_due: gbp * 100, amount_remaining: gbp * 100 });
    p.mustFind.push({ key: id, rule: 'B3', bucket: 'leaking', value_gbp: gbp });
  });
  {
    const org = won('B3T_paid', 300, 5000);
    const id = invoice('B3T_paid', customer('B3T_paid', { org }), { created: unix(p.daysBefore(5)), status: 'paid', attempt_count: 2, amount_due: 200000, amount_paid: 200000, amount_remaining: 0, status_transitions: { paid_at: unix(p.daysBefore(3)), finalized_at: unix(p.daysBefore(5)) } });
    p.traps.push({ key: id, rule: 'B3', trap: 'Failed, then paid', expect: 'none' });
    const org2 = won('B3T_called', 300, 5000);
    const id2 = invoice('B3T_called', customer('B3T_called', { org: org2 }), { created: unix(p.daysBefore(5)), status: 'open', attempt_count: 1, amount_due: 200000, amount_remaining: 200000 });
    p.activities.push({ key: 'B3T_called_call', deal: 'B3T_called', person: null, subject: 'Called about the failed payment', done: true });
    p.traps.push({ key: id2, rule: 'B3', trap: 'Failed, then a call logged on the org', expect: 'none' });
  }

  // B2 · 6 paying £150 a month on domains not in the CRM (untracked £10,800), 5 more on gmail.com.
  for (let i = 1; i <= 11; i++) {
    const key = `B2_${i}`;
    const gmail = i > 6;
    const cus = customer(key, { email: gmail ? `founder${i}.nw@gmail.com` : `billing@untracked${i}.example`, name: `Untracked ${i} Ltd` });
    sub(key, cus, { pence: 15000, created: unix(p.monthsBefore(3)) });
    if (gmail) p.traps.push({ key: cus, rule: 'B2', trap: 'Paying, on gmail.com', expect: 'none' });
    else p.mustFind.push({ key: cus, rule: 'B2', bucket: 'untracked', value_gbp: 1800 });
  }
  return { customers, subscriptions, invoices, disputes, payment_intents };
}

/** @typedef {ReturnType<typeof buildPlan>} Plan */

/**
 * Settings as Quick setup would save them for Northwind, given the ids the CRM uses.
 * @param {Plan} plan
 * @param {{ proposalStageId: number, dncLabelId: number, customerLabelId: number }} ids
 */
export function northwindSettings(plan, ids) {
  const s = defaultSettings();
  s.stages.proposal = [ids.proposalStageId];
  s.lost_reasons.map = {
    [REASONS.timing]: 'timing', [REASONS.budget]: 'budget', [REASONS.sso]: 'feature', [REASONS.xero]: 'feature',
    [REASONS.api]: 'feature', [REASONS.quiet]: 'no_decision', [REASONS.competitor]: 'competitor',
  };
  s.skips.dnc_person_label_ids = [ids.dncLabelId];
  s.skips.customer_org_label_ids = [ids.customerLabelId];
  s.features = plan.features;
  return s;
}

/**
 * The CRM as Pipedrive will hold it on scan day, with made-up ids. For the offline golden scan.
 * @param {Plan} plan
 */
export function simulate(plan) {
  const { d0 } = plan;
  const seedTime = `${d0}T09:00:00Z`;
  const moveTime = (/** @type {MoveDay} */ on) => `${on === 'D0' ? d0 : addDays(d0, 6)}T10:00:00Z`;
  const ids = { org: new Map(), person: new Map(), deal: new Map() };
  const stageId = (/** @type {string} */ name) => STAGES.indexOf(name) + 1;
  const DNC = 101;
  const CUSTOMER = 201;
  const SELLER_ID = Object.fromEntries(SELLERS.map((s, i) => [s, i + 1]));

  const orgs = plan.orgs.map((o, i) => {
    ids.org.set(o.key, i + 1);
    return { id: i + 1, name: o.name, label_ids: o.customer ? [CUSTOMER] : [] };
  });
  const people = plan.people.map((p, i) => {
    ids.person.set(p.key, i + 1);
    return { id: i + 1, name: p.name, org_id: ids.org.get(p.org), emails: [p.email], label_ids: p.dnc ? [DNC] : [] };
  });
  const deals = plan.deals.map((d, i) => {
    const id = i + 1;
    ids.deal.set(d.key, id);
    const moved = d.move ? moveTime(d.move.on) : null;
    return {
      id, title: d.title.replace(/^\[nw:[^\]]+\]\s*/, ''), org_id: ids.org.get(d.org), person_id: ids.person.get(d.person), owner_id: SELLER_ID[d.owner],
      stage_id: stageId(d.move ? d.move.to : d.stage), status: d.status, value: d.value, currency: 'GBP',
      lost_reason: d.lost_reason, lost_time: d.lost_time, won_time: d.won_time,
      stage_change_time: moved ?? seedTime, add_time: seedTime,
      last_incoming_mail_time: null,
      last_outgoing_mail_time: d.email_d_minus_1 ? `${addDays(d0, -1)}T15:00:00Z` : null,
      email_messages_count: d.email_d_minus_1 ? 1 : 0, is_archived: false, is_deleted: false,
      ...(/** @type {any} */ (d).custom_fields ? { custom_fields: /** @type {any} */ (d).custom_fields } : {}),
    };
  });
  const notes = plan.notes.map((n, i) => {
    const d = /** @type {PlanDeal} */ (plan.deals.find((x) => x.key === n.deal));
    const after = d.move ? new Date(Date.parse(moveTime(d.move.on)) + 3_600_000).toISOString() : seedTime;
    return { id: i + 1, deal_id: ids.deal.get(n.deal), person_id: ids.person.get(d.person), org_id: ids.org.get(d.org), content: n.content, add_time: n.add_time === 'after_move' ? after : n.add_time };
  });
  const activities = plan.activities.map((a, i) => ({
    id: i + 1, deal_id: a.deal ? ids.deal.get(a.deal) : null, person_id: a.person ? ids.person.get(a.person) : null, org_id: null,
    subject: a.subject, done: a.done, add_time: `${d0}T11:00:00Z`, marked_as_done_time: a.done ? `${d0}T11:00:00Z` : null, due_date: null, note: null,
  }));
  const stages = STAGES.map((name, i) => ({ id: i + 1, pipeline_id: 1, name, order_nr: i + 1 }));
  const users = SELLERS.map((name, i) => ({ id: i + 1, name, active: true }));
  return {
    crm: { deals, people, orgs, notes, activities },
    stages,
    users,
    dealIds: Object.fromEntries(ids.deal),
    settings: northwindSettings(plan, { proposalStageId: stageId('Proposal sent'), dncLabelId: DNC, customerLabelId: CUSTOMER }),
  };
}

/**
 * Northwind's Stripe as the app would hold it on scan day: Stripe's objects with org keys swapped
 * for the simulated org ids, normalised. For the offline v2 golden scan.
 * @param {Plan} plan @param {ReturnType<typeof simulate>} sim
 */
export function simulateBilling(plan, sim) {
  if (!plan.stripe) throw new Error('Build the plan with v2: true');
  const orgId = new Map(plan.orgs.map((o, i) => [o.key, i + 1]));
  const raw = {
    ...plan.stripe,
    customers: plan.stripe.customers.map((c) => ({ ...c, metadata: c.metadata.pipedrive_org_key ? { pipedrive_org_id: String(orgId.get(c.metadata.pipedrive_org_key)) } : {} })),
  };
  // Round B of the interview maps their billing start field; Northwind's is nw_billing_start.
  const settings = { ...sim.settings, billing: { billing_start_field: 'nw_billing_start' } };
  return { raw, billing: normaliseBilling(raw, settings), orgIds: Object.fromEntries(orgId), settings };
}
