// Follow-up tasks, from proposal to Pipedrive and back (Spec: Approval and write-back, Queue states).
// v2, behind SALVAGE_V2_WRITES. Tasks only, never notes (14 Dec). Only a human click with the item's
// nonce approves; what is sent is rebuilt from the database and must hash to what was previewed.
// One at a time. The ledger is append-only.

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { loadCrm } from '../db/store.js';
import { buildContext, APP_SUBJECT_PREFIX } from '../rules/context.js';
import { currentSettings } from '../app/scanner.js';
import { latestScanId, findingsOf, shortDate } from '../view/report.js';
import { money as fmtMoney, CURRENCY_SIGN } from '../money/format.js';
import { localDate, addDays, daysBetween } from '../util/dates.js';
import { noteHtml, clean, redFlags, moneyIn, LIMITS } from './text.js';
import { draftFooter, mentionsUs, contactCountry, countryWarning, soleTraderReason, customerAge, RECONTACT_COPY } from './recontact.js';
import { defaultRecontact } from '../settings/schema.js';
import { log } from '../log.js';
import { PipedriveError } from '../pipedrive/client.js';

/** @typedef {import('../db/engine.js').Db} Db */
/** @typedef {import('./writeclient.js').WriteClient} WriteClient */

export const CAPS = { per_click: 1, due_per_rep_day: 3, open_per_rep: 15, writes_per_day: 60, ready_days: 14 };
const RULES = new Set(['Q1', 'L1', 'L2', 'L3']);

/** Fixed words the founder sees (Spec: Approval moment, v2 failure modes). */
export const COPY = {
  header: (/** @type {number} */ n) => `${n} waiting. Nothing goes to Pipedrive until you say yes.`,
  undo403: "Your Pipedrive user can't delete tasks. Tick it done instead, or ask an admin.",
  changed: (/** @type {string} */ rep) => `${rep} changed this task in Pipedrive since. Remove it anyway?`,
  owner_inactive: (/** @type {string} */ rep) => `${rep} isn't an active Pipedrive user any more.`,
  paused: 'Writes are paused.',
  floor: "Today's Pipedrive API allowance is nearly used up. Try again tomorrow.",
  rate: 'Pipedrive asked us to slow down. Try again later.',
  forbidden: "Your Pipedrive user can't add tasks. Ask an admin.",
  timeout: "Pipedrive didn't answer, and the task isn't there. Try again.",
  unsure: "Pipedrive gave an error, and the task isn't there. Try again.",
  newDay: 'A new day started, so the date in the note changed.',
  stale: 'This deal changed in Pipedrive since this was made.',
  repsNote: (/** @type {number} */ n) => `Heads up: I've added ${n} follow-up ${n === 1 ? 'task' : 'tasks'} in Pipedrive from our leak scan. Each says why. Some have a draft email in the note: change it, send it from your own inbox, or skip it. Tick the task done either way, and add a line if it's not right. If anyone replies no, log it on their record in Pipedrive within 10 working days, or tell me and I'll mark them as said no.`,
};

const sha = (/** @type {string} */ s) => createHash('sha256').update(s).digest('hex');
const newId = () => `a_${randomBytes(5).toString('hex')}`;
const one = (/** @type {Db} */ db, /** @type {string} */ sql, /** @type {unknown[]} */ p = []) => db.all(sql, p)[0];

/** @param {Db} db @param {string} key */
const meta = (db, key) => {
  const r = one(db, 'SELECT value FROM meta WHERE key = ?', [key]);
  return r ? String(r.value) : null;
};

/** Pause all writes (Settings kill switch). @param {Db} db @param {boolean} on */
export function setPaused(db, on) {
  db.run("INSERT OR REPLACE INTO meta (key, value) VALUES ('writes_paused', ?)", [on ? '1' : '0']);
}
/** @param {Db} db */
export const isPaused = (db) => meta(db, 'writes_paused') === '1';

/**
 * Add a follow-up for a finding. Founder-added items get a why-now built from the evidence and no
 * draft; Claude's carry its own why-now and draft and are checked like everything else.
 * @param {Db} db
 * @param {{ finding_id: number, source: 'founder' | 'claude', why_now?: string, draft?: string | null, now: string }} o
 */
export function propose(db, o) {
  const scanId = latestScanId(db);
  const f = scanId == null ? null : findingsOf(db, scanId).find((x) => x.id === o.finding_id);
  if (!f || f.dismissed_reason || f.deal_id == null) throw Object.assign(new Error('No open finding with that id in the latest scan'), { code: 'no_finding', status: 404 });
  // Ex-customers past the founder's own limit are not proposed (Spec: Ex-customer age). C1 is not
  // in the queue yet; this runs first so the limit holds the day it is.
  if (f.rule_id === 'C1') {
    const s0 = /** @type {import('../settings/schema.js').Settings} */ (currentSettings(db));
    const age = c1Age(f, s0, localDate(o.now, s0.time_zone));
    if (age.tooOld) throw Object.assign(new Error(String(age.line)), { code: 'too_old', status: 409 });
  }
  if (!RULES.has(f.rule_id)) throw Object.assign(new Error('Only Q1, L1, L2 and L3 findings get tasks'), { code: 'bad_rule', status: 400 });
  const settings = /** @type {import('../settings/schema.js').Settings} */ (currentSettings(db));
  const today = localDate(o.now, settings.time_zone);
  const live = one(db, "SELECT id FROM actions WHERE deal_id = ? AND state IN ('proposed', 'blocked', 'ready', 'stale', 'approved', 'failed')", [f.deal_id]);
  if (live) throw Object.assign(new Error('This deal already has a follow-up waiting'), { code: 'already_queued', status: 409, action_id: live.id });
  // Cooldown: a deal that got a task, or was said no to, isn't offered again for a while.
  const recent = one(db, "SELECT id, state, updated_at FROM actions WHERE deal_id = ? AND state IN ('done', 'rejected') ORDER BY updated_at DESC LIMIT 1", [f.deal_id]);
  if (recent && daysBetween(localDate(String(recent.updated_at), settings.time_zone), today) < settings.skips.cooldown_days) {
    throw Object.assign(new Error(`This deal had a follow-up in the last ${settings.skips.cooldown_days} days`), { code: 'cooldown', status: 409 });
  }
  const id = newId();
  const deal = one(db, 'SELECT person_id FROM deals WHERE id = ?', [f.deal_id]);
  const whyNow = o.source === 'founder' ? codeWhyNow(f) : clean(o.why_now);
  db.run(`INSERT INTO actions (id, scan_id, finding_id, entity_key, rule_id, deal_id, owner_id, person_id, value_pence, kind, source, why_now, draft, state, created_at, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, [id, scanId, f.id, f.entity_key, f.rule_id, f.deal_id, f.owner_id, deal?.person_id ?? null, f.value_pence, 'task', o.source, whyNow, o.draft ? clean(o.draft) : null, 'proposed', o.now, o.now]);
  log('action.proposed', { source: o.source, rule: f.rule_id });
  return refresh(db, id, o.now);
}

/**
 * The why-now from the finding's own numbers (no AI): 280 characters at most.
 * @param {ReturnType<typeof findingsOf>[number]} f
 */
export function codeWhyNow(f) {
  const n = f.numbers;
  const money = fmtMoney(f.value_pence, f.currency);
  const words = {
    Q1: `Proposal stage since ${shortDate(String(n.in_stage_since))}. No reply, call or note for ${n.days_quiet} days. ${money}.`,
    L1: `Lost to ${n.reason_group} on ${shortDate(String(n.lost_on))}. Long enough ago to ask again. ${money}.`,
    L2: `Lost on ${shortDate(String(n.lost_on))} for ${n.feature}. ${n.feature} shipped on ${shortDate(String(n.shipped_on))}. ${money}.`,
    L3: `They asked to hear back from ${shortDate(String(n.revisit_on))}. Nothing logged since. ${money}.`,
  };
  return clean(words[/** @type {keyof typeof words} */ (f.rule_id)]).slice(0, LIMITS.why_now);
}

/** Subjects by rule (Spec: What lands in Pipedrive). @param {ReturnType<typeof findingsOf>[number]} f @param {string | null} org */
function subject(f, org) {
  const n = f.numbers;
  const month = (/** @type {unknown} */ d) => shortDate(String(d)).slice(String(d).slice(8, 10).startsWith('0') ? 2 : 3);
  const s = {
    Q1: `Follow up: proposal stalled ${n.days_quiet} days`,
    L1: `Win-back: lost on ${n.reason_group} in ${month(n.lost_on)}`,
    L2: `${n.feature} shipped: back to ${org ?? 'them'}`,
    L3: `They said come back ${shortDate(String(n.revisit_on))}`,
  };
  return APP_SUBJECT_PREFIX + clean(s[/** @type {keyof typeof s} */ (f.rule_id)]).slice(0, 120);
}

/**
 * Run the checks and build the dry run: the exact request, its hash and a fresh nonce.
 * Moves the item to ready, blocked or expired.
 * @param {Db} db @param {string} id @param {string} now
 */
export function refresh(db, id, now, cache = {}) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  if (!a) throw Object.assign(new Error('No such item'), { code: 'not_found', status: 404 });
  if (!['proposed', 'blocked', 'stale', 'failed', 'ready'].includes(a.state) && !stuck(a, now)) return view(db, id);
  const built = buildRequest(db, a, now, cache);
  if (built.expired && unsettled(db, id)) return setState(db, id, 'failed', COPY.unsure, now);
  if (built.expired) return setState(db, id, 'expired', built.expired, now);
  const json = JSON.stringify(built.request);
  const state = built.blocked.length ? 'blocked' : 'ready';
  // Nothing changed on a ready item: keep its nonce and preview day, so an open preview stays
  // valid and the 14-day clock keeps running.
  if (a.state === 'ready' && state === 'ready' && sha(json) === a.request_hash && built.basis === a.deal_basis) return view(db, id);
  // The owner is the deal's owner now: the preview, the caps and the request all name the same rep.
  db.run('UPDATE actions SET state = ?, reason = ?, owner_id = ?, flags_json = ?, request_json = ?, request_hash = ?, nonce = ?, preview_day = ?, due_date = ?, deal_basis = ?, updated_at = ? WHERE id = ?', [
    state, built.blocked.join(' ') || null, built.request.owner_id, JSON.stringify({ flags: built.flags, warnings: built.warnings ?? [] }), json, sha(json), randomBytes(16).toString('base64url'), a.state === 'ready' && a.preview_day ? a.preview_day : built.day, built.request.due_date, built.basis ?? null, now, id,
  ]);
  return view(db, id);
}

/** A yes that never finished (crash, or an error after the call): "Check again" settles it. @param {any} a @param {string} now */
const stuck = (a, now) => a.state === 'approved' && Date.parse(now) - Date.parse(String(a.updated_at)) > 120_000;

/**
 * Build the request from what the database holds now. Same inputs, same bytes: so approve can
 * rebuild it and compare hashes.
 * @param {Db} db @param {any} a the actions row @param {string} now
 */
function buildRequest(db, a, now, cache = /** @type {{ ctx?: any, settings?: any }} */ ({})) {
  const settings = /** @type {import('../settings/schema.js').Settings} */ (cache.settings ??= currentSettings(db));
  const day = localDate(now, settings.time_zone);
  /** @type {string[]} */
  const blocked = [];
  /** @type {string[]} */
  const flags = [];
  const scanId = latestScanId(db);
  const f = scanId == null ? null : findingsOf(db, scanId).find((x) => x.entity_key === a.entity_key && !x.dismissed_reason);
  if (!f) return { expired: 'The finding is gone in the latest scan.', blocked, flags, day, request: /** @type {any} */ ({}) };
  if (a.state === 'ready' && a.preview_day && daysBetween(String(a.preview_day), day) >= CAPS.ready_days) return { expired: 'Waited 14 days.', blocked, flags, day, request: /** @type {any} */ ({}) };
  const deal = /** @type {any} */ (one(db, 'SELECT * FROM deals WHERE id = ?', [a.deal_id]));
  if (!deal || deal.is_deleted) return { expired: 'The deal is gone from Pipedrive.', blocked, flags, day, request: /** @type {any} */ ({}) };
  // The deal as it is now must still fit the rule: a Q1 deal still open, a lost-deal rule's deal
  // still lost. And approve compares the deal's status and update_time with the preview's, so a deal
  // that changed while the founder was looking is never written to (Security pass, 14 Dec).
  const basis = `${String(deal.status)}|${String(deal.update_time ?? '')}`;
  const wantStatus = a.rule_id === 'Q1' ? 'open' : 'lost';
  if (String(deal.status) !== wantStatus) blocked.push(`${COPY.stale} It is ${String(deal.status)} now. Run the scan again.`);
  const owner = /** @type {any} */ (one(db, 'SELECT id, name, active FROM users WHERE id = ?', [deal.owner_id]));
  const rep = owner?.name == null ? `User ${deal.owner_id}` : String(owner.name);
  if (!owner || !owner.active) blocked.push(COPY.owner_inactive(rep));

  // Suppression, opt-out holds and the revival skips: the same code the rules use, on the CRM as it is now.
  // Loaded once per screen load, not once per item.
  const ctx = (cache.ctx ??= buildContext(loadCrm(db), settings, day));
  const crmDeal = ctx.deals.find((/** @type {import('../crm/model.js').Deal} */ d) => d.id === a.deal_id);
  const skip = crmDeal ? ctx.skipFor(a.rule_id, crmDeal) : 'deleted';
  if (skip) blocked.push(`Held: ${skip.replace(/_/g, ' ')}.`);

  // Why-now: length, and any money figure must be the finding's own value. Claude's must name an evidence id.
  const why = clean(a.why_now);
  if (!why) blocked.push('The why-now is empty.');
  if (why.length > LIMITS.why_now) blocked.push(`The why-now is over ${LIMITS.why_now} characters.`);
  const ok = new Set([f.value_pence, Math.round(f.value_pence / 100) * 100, Math.round(f.value_pence / 100_000) * 100_000]);
  for (const p of moneyIn(why)) if (!ok.has(p)) blocked.push(`The why-now says ${fmtMoney(p, f.currency)}, but this finding is ${fmtMoney(f.value_pence, f.currency)}.`);
  if (a.source === 'claude' && !f.records.some((r) => new RegExp(`\\b${r.type}[ :#]?${r.id}\\b`, 'i').test(why))) blocked.push('The why-now names no evidence from the finding.');
  const person = a.person_id == null ? null : /** @type {any} */ (one(db, 'SELECT emails, raw_json FROM people WHERE id = ?', [a.person_id]));
  const raw = person?.raw_json ? JSON.parse(String(person.raw_json)) : null;
  const known = {
    emails: person ? JSON.parse(String(person.emails ?? '[]')) : [],
    phones: Array.isArray(raw?.phones) ? raw.phones.map((/** @type {any} */ x) => String(x?.value ?? x ?? '')) : [],
  };
  flags.push(...redFlags(why, known));

  // Draft (Claude's only): plain, under 1,200 with the footer, no money, footer added by code.
  // Re-contact guards apply to drafts (Spec: Drafted follow-ups, step 5): footer by rule, US lines,
  // no Salvage or heyife, sole-trader hold, country warning. All on synced fields, no network.
  /** @type {string[]} */
  const warnings = [];
  let footer = null;
  if (a.draft) {
    const draft = clean(a.draft);
    const rc = { ...defaultRecontact(), ...(settings.recontact ?? {}) };
    const org = deal.org_id == null ? null : /** @type {any} */ (one(db, 'SELECT name, country FROM orgs WHERE id = ?', [deal.org_id]));
    const pc = a.person_id == null ? null : /** @type {any} */ (one(db, 'SELECT country FROM people WHERE id = ?', [a.person_id]));
    const country = contactCountry({ person: pc?.country ?? null, org: org?.country ?? null, emails: known.emails });
    const fb = draftFooter({ rule: a.rule_id, rep: rep.split(' ')[0], company: rc.company_name, footer: rc.footer, us: country?.code === 'US', postal: rc.postal_address });
    footer = fb.footer;
    blocked.push(...fb.blocked);
    if ((draft + '\n\n' + (footer ?? '')).length > LIMITS.draft) blocked.push(`The draft is over ${LIMITS.draft} characters.`);
    if (CURRENCY_SIGN.test(draft) || moneyIn(draft).length || /\bprice\b|\bdiscount\b/i.test(draft)) blocked.push('The draft mentions money, a price or a discount.');
    if (mentionsUs(draft)) blocked.push(RECONTACT_COPY.mentionsUs);
    const sole = soleTraderReason({ orgName: org?.name ?? null, emails: known.emails, freeDomains: settings.free_email_domains });
    if (sole && !companyConfirmed(db, deal.org_id, a.person_id)) blocked.push(RECONTACT_COPY.soleTrader);
    const cw = countryWarning(country?.code);
    if (cw) warnings.push(cw.text);
    if (a.rule_id === 'C1') {
      const age = c1Age(f, settings, day);
      if (age.tooOld) blocked.push(String(age.line));
      else if (age.line) warnings.push(age.line);
    }
    flags.push(...redFlags(draft, known));
  }
  if (flags.length) blocked.push('Check these before you say yes.');

  // Due: next working day with room for this rep (3 a day), biggest £ first. 15 open at most.
  const taken = (/** @type {string} */ d) => Number(one(db, "SELECT count(*) AS n FROM actions WHERE owner_id = ? AND due_date = ? AND id <> ? AND state IN ('ready', 'approved', 'done')", [deal.owner_id, d, a.id]).n);
  let due = nextWorkingDay(day);
  for (let i = 0; i < 60 && taken(due) >= CAPS.due_per_rep_day; i++) due = nextWorkingDay(due);
  // Open: sent, not seen ticked done by the last sync, and due in the last 30 days. A task a rep
  // deleted in Pipedrive never shows as done, so the window lets it go after 30 days.
  const open = Number(one(db, "SELECT count(*) AS n FROM actions x WHERE x.owner_id = ? AND x.state = 'done' AND x.due_date >= ? AND NOT EXISTS (SELECT 1 FROM activities t WHERE t.id = x.pipedrive_id AND t.done = 1)", [deal.owner_id, addDays(day, -30)]).n);
  if (open >= CAPS.open_per_rep) blocked.push(`${rep} already has ${CAPS.open_per_rep} open Salvage tasks. This waits until some are done.`);

  const saidYes = meta(db, 'me_name') ?? 'you';
  const org = deal.org_id == null ? null : /** @type {any} */ (one(db, 'SELECT name FROM orgs WHERE id = ?', [deal.org_id]))?.name ?? null;
  const endLine = `Added by Salvage after ${saidYes} said yes on ${shortDate(day)}. Not right? Tick it done and say why. [${settings.app_marker}${a.id}]`;
  const note = noteHtml({ whyNow: why, draft: a.draft, footer, endLine });
  if (note.length > LIMITS.note) blocked.push(`The note is over ${LIMITS.note} characters.`);
  /** The request, in a fixed key order. */
  const request = {
    subject: subject(f, org == null ? null : clean(org)),
    type: 'task',
    owner_id: Number(deal.owner_id),
    deal_id: Number(deal.id),
    ...(a.person_id != null ? { participants: [{ person_id: Number(a.person_id), primary: true }] } : {}),
    due_date: due,
    done: false,
    note,
  };
  return { expired: null, blocked, flags, warnings, day, request, rep, basis };
}

/** Monday to Friday, the day after `d`. @param {string} d */
function nextWorkingDay(d) {
  let x = addDays(d, 1);
  while ([0, 6].includes(new Date(`${x}T12:00:00Z`).getUTCDay())) x = addDays(x, 1);
  return x;
}

/** @param {Db} db @param {string} id @param {string} state @param {string | null} reason @param {string} now */
function setState(db, id, state, reason, now) {
  db.run('UPDATE actions SET state = ?, reason = ?, updated_at = ? WHERE id = ?', [state, reason, now, id]);
  log('action.state', { state });
  return view(db, id);
}

/** Append one ledger row. There is no other way to write the ledger. @param {Db} db @param {Record<string, unknown>} r */
function ledger(db, r) {
  db.run('INSERT INTO ledger (action_id, call, request_json, response_json, undo_json, said_yes, at) VALUES (?,?,?,?,?,?,?)', [
    r.action_id, r.call, r.request == null ? null : JSON.stringify(r.request), r.response == null ? null : JSON.stringify(r.response), r.undo == null ? null : JSON.stringify(r.undo), r.said_yes ?? null, r.at,
  ]);
}

/**
 * A human yes on one item. Needs the item's nonce and the hash of the preview it saw.
 * @param {Db} db @param {WriteClient} wc
 * @param {string} id @param {{ nonce: string, hash: string, now: string }} o
 */
export async function approve(db, wc, id, o) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  if (!a) throw Object.assign(new Error('No such item'), { code: 'not_found', status: 404 });
  if (a.state === 'done' || a.state === 'approved') throw Object.assign(new Error('Already sent'), { code: 'already_done', status: 409 });
  if (a.state !== 'ready') throw Object.assign(new Error(`Not ready (${a.state})`), { code: 'not_ready', status: 409 });
  if (!safeEq(String(o.nonce ?? ''), String(a.nonce ?? ''))) throw Object.assign(new Error('Bad nonce'), { code: 'bad_nonce', status: 403 });
  if (o.hash !== a.request_hash || sha(String(a.request_json)) !== a.request_hash) {
    setState(db, id, 'proposed', 'The preview and the stored request differ.', o.now);
    throw Object.assign(new Error('Payload changed after preview'), { code: 'hash_mismatch', status: 409 });
  }
  if (isPaused(db)) throw Object.assign(new Error(COPY.paused), { code: 'paused', status: 409 });
  // Rebuild from the database as it is now: any change since the preview means a new preview.
  const built = buildRequest(db, a, o.now);
  if (built.expired) {
    setState(db, id, 'expired', built.expired, o.now);
    throw Object.assign(new Error(built.expired), { code: 'expired', status: 409 });
  }
  if (built.blocked.length) {
    refresh(db, id, o.now);
    throw Object.assign(new Error(built.blocked.join(' ')), { code: 'blocked', status: 409 });
  }
  if (built.basis !== a.deal_basis) {
    // The deal changed in Pipedrive (a sync ran) while the founder was looking: write nothing.
    refresh(db, id, o.now);
    db.run("UPDATE actions SET state = 'stale', reason = ? WHERE id = ?", [COPY.stale, id]);
    throw Object.assign(new Error(COPY.stale), { code: 'stale', status: 409 });
  }
  if (sha(JSON.stringify(built.request)) !== a.request_hash) {
    // Only the date in the end line moved (a preview left open over midnight)? Say that, not "changed".
    const old = JSON.parse(String(a.request_json));
    const onlyDate = JSON.stringify({ ...old, note: '', due_date: '' }) === JSON.stringify({ ...built.request, note: '', due_date: '' })
      && String(old.note).replace(/said yes on [^.]+\./, '') === String(built.request.note).replace(/said yes on [^.]+\./, '');
    const copy = onlyDate ? COPY.newDay : COPY.stale;
    refresh(db, id, o.now);
    db.run("UPDATE actions SET state = 'stale', reason = ? WHERE id = ?", [copy, id]);
    throw Object.assign(new Error(copy), { code: 'stale', status: 409 });
  }
  const today = String(built.day);
  const tz = /** @type {any} */ (currentSettings(db)).time_zone;
  const since = new Date(Date.parse(o.now) - 2 * 86_400_000).toISOString();
  const writesToday = db.all("SELECT at FROM ledger WHERE call = 'create' AND at >= ?", [since]).filter((r) => localDate(String(r.at), tz) === today).length;
  if (writesToday >= CAPS.writes_per_day) throw Object.assign(new Error(`${CAPS.writes_per_day} writes today already. The rest wait until tomorrow.`), { code: 'day_cap', status: 409 });

  const request = JSON.parse(String(a.request_json));
  const saidYes = meta(db, 'me_name') ?? 'you';
  // An earlier yes that never reached 'create' (timeout, error, crash) may still have made the task.
  const tried = Boolean(one(db, "SELECT id FROM ledger WHERE action_id = ? AND call = 'approve'", [id]));
  setState(db, id, 'approved', null, o.now);
  ledger(db, { action_id: id, call: 'approve', request, said_yes: saidYes, at: o.now });

  /** @type {any} */
  let res;
  try {
    // Look for our tag before sending again.
    const found = tried ? await findByTag(wc, a, o.now) : null;
    res = found ? { data: found, found_by_tag: true } : await wc.createTask(request);
    if (!(Number(res?.data?.id) > 0)) throw Object.assign(new Error('no id in the answer'), { code: 'no_id' });
  } catch (e) {
    const err = /** @type {any} */ (e);
    // Sent or not, we can't tell: look for the tag, never re-send blind.
    if (unsure(err)) {
      const found = await findByTag(wc, a, o.now).catch(() => null);
      if (found) res = { data: found, found_by_tag: true };
      else {
        const copy = err.code === 'timeout' ? COPY.timeout : COPY.unsure;
        ledger(db, { action_id: id, call: 'create_timeout', request, response: { code: err.code ?? 'error', status: err.status ?? null }, at: o.now });
        setState(db, id, 'failed', copy, o.now);
        throw Object.assign(new Error(copy), { code: err.code === 'timeout' ? 'timeout' : 'unsure', status: 502 });
      }
    } else {
      const copy = err.code === 'budget_floor' ? COPY.floor : err.code === 'burst_429' || err.code === 'budget_429' || err.code === 'cloudflare_403' ? COPY.rate : err.code === 'forbidden' ? COPY.forbidden : `Pipedrive gave an error (${err.code ?? 'error'}). Nothing was written.`;
      ledger(db, { action_id: id, call: 'create_failed', request, response: { code: err.code ?? 'error', status: err.status ?? null }, at: o.now });
      setState(db, id, 'failed', copy, o.now);
      throw Object.assign(new Error(copy), { code: err.code ?? 'error', status: 502 });
    }
  }
  const task = res.data;
  ledger(db, { action_id: id, call: 'create', request, response: task, undo: { call: 'DELETE', path: `/api/v2/activities/${task.id}` }, said_yes: saidYes, at: o.now });
  db.run("UPDATE actions SET state = 'done', reason = NULL, pipedrive_id = ?, pipedrive_update_time = ?, updated_at = ? WHERE id = ?", [task.id, task.update_time ?? task.add_time ?? null, o.now, id]);
  log('action.done', { rule: a.rule_id, found_by_tag: Boolean(res.found_by_tag), day: today });
  return view(db, id);
}

/** Sent or not, we can't tell: a timeout, a network drop, a 5xx, a 2xx we couldn't read, or not a Pipedrive error at all. @param {any} err */
const unsure = (err) => !(err instanceof PipedriveError) || err.code === 'timeout' || err.code === 'network'
  || (err.code === 'api_error' && (err.status == null || err.status >= 500 || (err.status >= 200 && err.status < 300)));

/**
 * An earlier yes that never reached 'create' may have made the task. Look for its tag; if it's there,
 * record it as sent (with undo). Runs before "Check again" and "Not now", so a task in Pipedrive
 * never loses its ledger row.
 * @param {Db} db @param {WriteClient | null} wc @param {string} id @param {string} now
 * @returns {Promise<boolean>} true when the task was found and recorded
 */
export async function settle(db, wc, id, now) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  if (!a || !unsettled(db, id)) return false;
  if (!wc) throw Object.assign(new Error('Connect Pipedrive first, to check whether the last try reached it.'), { code: 'no_token', status: 409 });
  const found = await findByTag(wc, a, now);
  if (!found) {
    // Looked, and it isn't there: the last try made nothing.
    ledger(db, { action_id: id, call: 'looked_none', at: now });
    return false;
  }
  const request = a.request_json ? JSON.parse(String(a.request_json)) : null;
  ledger(db, { action_id: id, call: 'create', request, response: found, undo: { call: 'DELETE', path: `/api/v2/activities/${found.id}` }, said_yes: meta(db, 'me_name') ?? 'you', at: now });
  db.run("UPDATE actions SET state = 'done', reason = NULL, pipedrive_id = ?, pipedrive_update_time = ?, updated_at = ? WHERE id = ?", [found.id, found.update_time ?? found.add_time ?? null, now, id]);
  log('action.settled', { rule: a.rule_id });
  return true;
}

/** The last ledger row is a yes or a timeout: Pipedrive may have the task, we don't know yet. @param {Db} db @param {string} id */
export const unsettled = (db, id) => ['approve', 'create_timeout'].includes(String(one(db, 'SELECT call FROM ledger WHERE action_id = ? ORDER BY id DESC LIMIT 1', [id])?.call ?? ''));

/** After a timeout: our task, if Pipedrive made it, carries the rls tag. @param {WriteClient} wc @param {any} a @param {string} now */
async function findByTag(wc, a, now) {
  const since = new Date(Date.parse(a.created_at ?? now) - 60_000).toISOString().replace(/\.\d+Z$/, 'Z');
  /** @type {string | undefined} */
  let cursor;
  for (let page = 0; page < 20; page++) {
    const res = await wc.tasksOnDeal(a.deal_id, since, cursor);
    // Our task, not one that only quotes the tag: the note ends with the tag, and the deal, owner,
    // subject and type are the ones we sent. Only then may undo delete it (Security pass, 14 Dec).
    const sent = a.request_json ? JSON.parse(String(a.request_json)) : null;
    const hit = (res.data ?? []).find((/** @type {any} */ t) => String(t.note ?? '').trimEnd().endsWith(`${a.id}]</p>`)
      && Number(t.deal_id) === Number(a.deal_id)
      && (!sent || (Number(t.owner_id) === Number(sent.owner_id) && String(t.subject) === String(sent.subject) && String(t.type) === String(sent.type))));
    if (hit) return hit;
    cursor = res.additional_data?.next_cursor ?? undefined;
    if (!cursor) return null;
  }
  return null;
}

/** Founder said no. @param {Db} db @param {string} id @param {string} now */
export function reject(db, id, now) {
  const a = /** @type {any} */ (one(db, 'SELECT state FROM actions WHERE id = ?', [id]));
  if (!a) throw Object.assign(new Error('No such item'), { code: 'not_found', status: 404 });
  if (!['proposed', 'blocked', 'ready', 'stale', 'failed'].includes(a.state)) throw Object.assign(new Error('Can only say no to a waiting item'), { code: 'not_waiting', status: 409 });
  if (unsettled(db, id)) throw Object.assign(new Error('The last try may have reached Pipedrive. Check again first.'), { code: 'unsettled', status: 409 });
  return setState(db, id, 'rejected', null, now);
}

/**
 * Undo a sent task: read it first; if a rep changed or ticked it, ask again with their name.
 * @param {Db} db @param {WriteClient} wc @param {string} id @param {{ confirm?: boolean, now: string }} o
 */
export async function undo(db, wc, id, o) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  if (!a) throw Object.assign(new Error('No such item'), { code: 'not_found', status: 404 });
  if (a.state !== 'done' || a.pipedrive_id == null) throw Object.assign(new Error('Only a sent task can be undone'), { code: 'not_done', status: 409 });
  /** @type {any} */
  let task;
  try {
    task = (await wc.getTask(a.pipedrive_id)).data;
  } catch (e) {
    if (/** @type {any} */ (e).status === 404) task = null;
    else throw e;
  }
  if (!task || task.is_deleted) {
    // Rep deleted it: say so, never re-create it.
    ledger(db, { action_id: id, call: 'gone', response: task, at: o.now });
    return setState(db, id, 'gone', 'Removed in Pipedrive.', o.now);
  }
  const rep = String(/** @type {any} */ (one(db, 'SELECT name FROM users WHERE id = ?', [a.owner_id]))?.name ?? 'Someone');
  if (!o.confirm && (task.done || String(task.update_time ?? '') !== String(a.pipedrive_update_time ?? ''))) {
    return { ...view(db, id), needs_confirm: COPY.changed(rep) };
  }
  try {
    const res = await wc.deleteTask(a.pipedrive_id);
    ledger(db, { action_id: id, call: 'undo', request: { call: 'DELETE', id: a.pipedrive_id }, response: res, at: o.now });
  } catch (e) {
    const err = /** @type {any} */ (e);
    if (err.code === 'forbidden') throw Object.assign(new Error(COPY.undo403), { code: 'undo_403', status: 403 });
    if (err.code === 'not_ours') throw Object.assign(new Error("Salvage didn't make this task, so it won't remove it."), { code: 'not_ours', status: 409 });
    throw err;
  }
  return setState(db, id, 'undone', null, o.now);
}

/**
 * "Plan follow-ups for these 10": the 10 biggest counted Q1/L1/L2/L3 findings not already queued.
 * @param {Db} db @param {string} now
 */
export function planTop10(db, now) {
  const scanId = latestScanId(db);
  if (scanId == null) return [];
  const out = [];
  for (const f of findingsOf(db, scanId).filter((x) => !x.dismissed_reason && x.value_pence > 0 && RULES.has(x.rule_id))) {
    if (out.length >= 10) break;
    try {
      out.push(propose(db, { finding_id: f.id, source: 'founder', now }));
    } catch (e) {
      if (!['already_queued', 'cooldown'].includes(/** @type {any} */ (e).code)) throw e;
    }
  }
  return out;
}

/** One item as the queue screen and the tools show it. @param {Db} db @param {string} id */
export function view(db, id) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  const deal = /** @type {any} */ (one(db, 'SELECT title FROM deals WHERE id = ?', [a.deal_id]));
  const rep = /** @type {any} */ (one(db, 'SELECT name FROM users WHERE id = ?', [a.owner_id]));
  const req = a.request_json ? JSON.parse(String(a.request_json)) : null;
  const repName = rep?.name == null ? `User ${a.owner_id}` : String(rep.name);
  const dealName = deal?.title == null ? `Deal ${a.deal_id}` : String(deal.title);
  return {
    id: String(a.id), state: String(a.state), reason: a.reason == null ? null : String(a.reason), rule_id: String(a.rule_id), source: String(a.source),
    deal_id: Number(a.deal_id), deal: { untrusted_text: dealName, source: { type: 'deal', id: Number(a.deal_id) } },
    rep: { untrusted_text: repName, source: { type: 'user', id: Number(a.owner_id) } }, owner_id: a.owner_id == null ? null : Number(a.owner_id),
    value_pence: Number(a.value_pence), money: fmtMoney(Number(a.value_pence), String(currentSettings(db)?.base_currency ?? 'GBP')),
    why_now: { untrusted_text: String(a.why_now), source: { type: a.source === 'claude' ? 'claude' : 'code', id: 0 } },
    ...flagsOf(a.flags_json),
    due_date: a.due_date == null ? null : String(a.due_date),
    due_words: a.due_date == null ? null : dueWords(String(a.due_date)),
    // The confirm line is ours; the deal and rep names inside it are CRM text, so the page sets it as text.
    confirm: a.state === 'ready' && req ? `This adds 1 task in Pipedrive on "${dealName}" for ${repName}, due ${dueWords(String(a.due_date))}. Nothing is emailed. You can undo it.` : null,
    preview: req ? { request: req, hash: String(a.request_hash), nonce: a.state === 'ready' ? String(a.nonce) : null } : null,
    pipedrive_id: a.pipedrive_id == null ? null : Number(a.pipedrive_id),
    updated_at: String(a.updated_at),
  };
}

/** Red flags block approve; warnings (the country line) only show. Old rows hold a bare array. @param {unknown} json */
function flagsOf(json) {
  const v = json ? JSON.parse(String(json)) : [];
  return Array.isArray(v) ? { flags: v, warnings: [] } : { flags: v.flags ?? [], warnings: v.warnings ?? [] };
}

/**
 * The founder's "This is a company, or we offered an opt-out when we got their details." Kept per
 * org (or per person when there is no org), so it is asked once.
 * @param {number | null} orgId @param {number | null} personId
 */
const companyKey = (orgId, personId) => (orgId != null ? `company_ok:org:${orgId}` : `company_ok:person:${personId}`);
/** @param {Db} db @param {number | null} orgId @param {number | null} personId */
function companyConfirmed(db, orgId, personId) {
  return meta(db, companyKey(orgId, personId)) === '1';
}

/**
 * When a C1 ex-customer last paid, against recontact.max_customer_age_months.
 * @param {ReturnType<typeof findingsOf>[number]} f @param {import('../settings/schema.js').Settings} settings @param {string} day
 */
function c1Age(f, settings, day) {
  const ended = String(f.numbers?.ended_on ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ended)) return { tooOld: false, line: null };
  return customerAge({ endedOn: ended, asOf: day, maxMonths: settings.recontact?.max_customer_age_months ?? null, when: shortDate(ended) });
}

/** Record the founder's sole-trader confirmation for an item's org or person, then check it again. @param {Db} db @param {string} id @param {string} now */
export function confirmCompany(db, id, now) {
  const a = /** @type {any} */ (one(db, 'SELECT * FROM actions WHERE id = ?', [id]));
  if (!a) throw Object.assign(new Error('No such item'), { code: 'not_found', status: 404 });
  const deal = /** @type {any} */ (one(db, 'SELECT org_id FROM deals WHERE id = ?', [a.deal_id]));
  if (deal?.org_id == null && a.person_id == null) throw Object.assign(new Error('Nothing to confirm'), { code: 'nothing', status: 400 });
  db.run('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)', [companyKey(deal?.org_id ?? null, a.person_id ?? null), '1']);
  log('action.company_confirmed', {});
  return refresh(db, id, now);
}

/** "Tue 16 Dec" @param {string} d */
function dueWords(d) {
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(`${d}T12:00:00Z`).getUTCDay()];
  return `${day} ${shortDate(d).slice(0, -5)}`;
}

/** The queue screen: waiting items by rep, and what was done this week. @param {Db} db @param {string} now */
export function queue(db, now) {
  // Expire what no longer has a finding, or waited too long.
  // A ready item is checked again (it keeps its nonce if nothing changed). Others keep their state and
  // reason until the founder clicks "Check again", so a failure stays on screen.
  /** @type {{ ctx?: any, settings?: any }} */
  const cache = {};
  for (const r of db.all("SELECT * FROM actions WHERE state IN ('proposed', 'blocked', 'ready', 'stale', 'failed')")) {
    if (r.state === 'ready') refresh(db, String(r.id), now, cache);
    else if (!unsettled(db, String(r.id))) {
      const built = buildRequest(db, r, now, cache);
      if (built.expired) setState(db, String(r.id), 'expired', built.expired, now);
    }
  }
  const waiting = db.all("SELECT * FROM actions WHERE state IN ('proposed', 'blocked', 'ready', 'stale', 'failed', 'approved') ORDER BY value_pence DESC, id")
    .filter((r) => r.state !== 'approved' || stuck(r, now))
    .map((r) => view(db, String(r.id)));
  const weekAgo = new Date(Date.parse(now) - 7 * 86_400_000).toISOString();
  const done = db.all("SELECT id FROM actions WHERE state IN ('done', 'undone', 'gone') AND updated_at >= ? ORDER BY updated_at DESC", [weekAgo]).map((r) => view(db, String(r.id)));
  return {
    header: COPY.header(waiting.length),
    paused: isPaused(db),
    waiting,
    done,
    reps_note: COPY.repsNote(done.filter((d) => d.state === 'done').length),
  };
}

/** @param {string} a @param {string} b */
function safeEq(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length > 0 && x.length === y.length && timingSafeEqual(x, y);
}

/** For tests and the ledger CSV. @param {Db} db */
export function ledgerRows(db) {
  return db.all('SELECT * FROM ledger ORDER BY id');
}
