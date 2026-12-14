// Seeds the Northwind plan into a Pipedrive sandbox. Safe to re-run: every record is looked up
// first (orgs by name, people by email, deals by their [nw:key] title, notes and activities by deal
// and text), so a crash before the state file is saved still creates nothing twice.
// Phases follow the Spec timing: create (D-1 or D0), move-d0 (D0, starts the Q1 clock), move-d6.

import { READ_ROUTES } from '../../server/pipedrive/client.js';
import { STAGES, LABELS, SELLERS } from './plan.js';
import { stripHtml } from '../../server/util/text.js';

/** The seed may write; the app never uses these routes in M1. */
export const SEED_ROUTES = [
  ...READ_ROUTES,
  { method: 'POST', path: /^\/api\/v2\/stages$/, cost: 5 },
  { method: 'POST', path: /^\/api\/v2\/organizations$/, cost: 5 },
  { method: 'POST', path: /^\/api\/v2\/persons$/, cost: 5 },
  { method: 'POST', path: /^\/api\/v2\/deals$/, cost: 5 },
  { method: 'PATCH', path: /^\/api\/v2\/deals\/\d+$/, cost: 5 },
  { method: 'POST', path: /^\/api\/v1\/notes$/, cost: 10 },
  { method: 'POST', path: /^\/api\/v2\/activities$/, cost: 5 },
  { method: 'PUT', path: /^\/api\/v1\/(personFields|organizationFields)\/\d+$/, cost: 10 },
];

/**
 * @typedef {{ scan_day: string, d0: string, company?: string, ids: { stages: Record<string, number>, labels: { person_dnc?: number, org_customer?: number }, users: Record<string, number>, orgs: Record<string, number>, people: Record<string, number>, deals: Record<string, number>, notes: Record<string, number>, activities: Record<string, number> }, phases_done: string[], must_find: any[], traps: any[] }} SeedState
 */

/** @param {import('./plan.js').Plan} plan @returns {SeedState} */
export function emptyState(plan) {
  return {
    scan_day: plan.scan_day, d0: plan.d0,
    ids: { stages: {}, labels: {}, users: {}, orgs: {}, people: {}, deals: {}, notes: {}, activities: {} },
    phases_done: [], must_find: plan.planted.must_find, traps: plan.planted.traps,
  };
}

/** v1 notes take "YYYY-MM-DD HH:MM:SS" in UTC. @param {string} iso */
const v1Time = (iso) => iso.replace('T', ' ').replace(/\.\d+Z$|Z$/, '');

/**
 * @param {import('../../server/pipedrive/client.js').PipedriveClient} client
 * @param {import('./plan.js').Plan} plan
 * @param {SeedState} state mutated and saved as it goes
 * @param {'create' | 'move-d0' | 'move-d6'} phase
 * @param {{ save: (s: SeedState) => void, say: (line: string) => void, sleep?: (ms: number) => Promise<void>, sandboxDomain: string }} io
 *   sandboxDomain: the sandbox's company domain. Nothing is written unless the token belongs to it.
 */
export async function seed(client, plan, state, phase, io) {
  if (state.scan_day !== plan.scan_day) throw new Error(`State is for scan day ${state.scan_day}, not ${plan.scan_day}`);
  // Safety: one wrong paste must never write 300 fake deals into a real company's CRM.
  if (!io.sandboxDomain) throw Object.assign(new Error('Refused: say which sandbox this is (PIPEDRIVE_SANDBOX_DOMAIN).'), { code: 'no_sandbox_domain' });
  const meFirst = (await client.get('/api/v1/users/me')).data;
  if (String(meFirst.company_domain ?? '').toLowerCase() !== io.sandboxDomain.toLowerCase()) {
    throw Object.assign(new Error(`Refused: this token belongs to "${meFirst.company_domain}", not the sandbox "${io.sandboxDomain}". Nothing was written.`), { code: 'not_the_sandbox' });
  }
  if (state.company && state.company !== meFirst.company_domain) {
    throw Object.assign(new Error(`Refused: the saved state is for "${state.company}", this token is for "${meFirst.company_domain}".`), { code: 'not_the_sandbox' });
  }
  const ids = state.ids;
  const all = async (/** @type {string} */ path, /** @type {Record<string, any>} */ q = {}) => {
    const out = [];
    for await (const page of client.pagesV2(path, q)) out.push(...page);
    return out;
  };
  // Notes and activities already in the sandbox, so a re-run after a crash (state not saved yet)
  // finds them instead of adding them twice. Keyed by deal and text.
  const existingNotes = async () => {
    const keys = new Map();
    for await (const page of client.pagesV1('/api/v1/notes')) for (const n of page) keys.set(`${n.deal_id}|${stripHtml(n.content)}`, n.id);
    return keys;
  };
  // Activities on a deal match on deal and subject only: Pipedrive may fill in the deal's person.
  const activityKey = (/** @type {number | null | undefined} */ deal, /** @type {number | null | undefined} */ person, /** @type {string} */ subject) => (deal ? `d${deal}|${subject}` : `p${person}|${subject}`);
  const existingActivities = async () => new Map((await all('/api/v2/activities')).map((a) => [activityKey(a.deal_id, a.person_id, a.subject), a.id]));

  if (phase === 'create') {
    const me = meFirst;
    state.company = me.company_domain;
    const users = (await client.get('/api/v1/users')).data;
    for (const s of SELLERS) {
      const u = users.find((/** @type {any} */ x) => x.active_flag && String(x.name).toLowerCase().startsWith(s.toLowerCase()));
      ids.users[s] = u ? u.id : me.id;
      if (!u) io.say(`No sandbox user named ${s}: their deals go to the token's own user.`);
    }

    // Stages: the Northwind ones in the first pipeline, made if missing.
    const pipelines = await all('/api/v2/pipelines');
    if (!pipelines.length) throw new Error('The sandbox has no pipeline. Create one in Pipedrive, then re-run.');
    const pipelineId = pipelines[0].id;
    const stages = await all('/api/v2/stages', { pipeline_id: pipelineId });
    for (const name of STAGES) {
      const s = stages.find((/** @type {any} */ x) => x.name === name);
      ids.stages[name] = s ? s.id : (await client.post('/api/v2/stages', { name, pipeline_id: pipelineId })).data.id;
    }
    io.save(state);

    // Labels: found by name, or added to the label field (PUT keeps every existing option).
    const ensureLabel = async (/** @type {string} */ kind, /** @type {string} */ name) => {
      const field = (await client.get(`/api/v1/${kind}`)).data.find((/** @type {any} */ f) => f.key === 'label_ids' || f.key === 'label');
      if (!field) throw new Error(`The sandbox has no label field on ${kind}. Add the label "${name}" by hand, then re-run.`);
      const found = (field.options ?? []).find((/** @type {any} */ o) => o.label === name);
      if (found) return found.id;
      const options = [...(field.options ?? []).map((/** @type {any} */ o) => ({ id: o.id, label: o.label, color: o.color })), { label: name, color: 'gray' }];
      const updated = (await client.put(`/api/v1/${kind}/${field.id}`, { options })).data;
      const made = (updated?.options ?? []).find((/** @type {any} */ o) => o.label === name);
      if (!made) throw new Error(`Pipedrive didn't add the label "${name}". Add it by hand (Settings, Data fields), then re-run.`);
      io.say(`Added the label "${name}".`);
      return made.id;
    };
    ids.labels.person_dnc = await ensureLabel('personFields', LABELS.person_dnc);
    ids.labels.org_customer = await ensureLabel('organizationFields', LABELS.org_customer);

    const orgsByName = new Map((await all('/api/v2/organizations')).map((o) => [o.name, o.id]));
    for (const o of plan.orgs) {
      ids.orgs[o.key] ??= orgsByName.get(o.name) ?? (await client.post('/api/v2/organizations', { name: o.name, label_ids: o.customer ? [ids.labels.org_customer] : [] })).data.id;
    }
    io.save(state);

    const peopleByEmail = new Map((await all('/api/v2/persons')).flatMap((p) => (p.emails ?? []).map((/** @type {any} */ e) => [String(e.value).toLowerCase(), p.id])));
    for (const p of plan.people) {
      ids.people[p.key] ??= peopleByEmail.get(p.email) ?? (await client.post('/api/v2/persons', {
        name: p.name, org_id: ids.orgs[p.org], emails: [{ value: p.email, primary: true, label: 'work' }], label_ids: p.dnc ? [ids.labels.person_dnc] : [],
      })).data.id;
    }
    io.save(state);

    const dealsByKey = new Map((await all('/api/v2/deals')).map((d) => [/^\[nw:([^\]]+)\]/.exec(d.title)?.[1], d.id]));
    for (const d of plan.deals) {
      if (ids.deals[d.key] ?? dealsByKey.get(d.key)) {
        ids.deals[d.key] ??= /** @type {number} */ (dealsByKey.get(d.key));
        continue;
      }
      /** @type {Record<string, unknown>} */
      const body = {
        title: d.title, value: d.value, currency: 'GBP', owner_id: ids.users[d.owner], org_id: ids.orgs[d.org], person_id: ids.people[d.person],
        pipeline_id: undefined, stage_id: ids.stages[d.stage], status: d.status,
      };
      if (d.status === 'lost') Object.assign(body, { lost_time: d.lost_time, ...(d.lost_reason ? { lost_reason: d.lost_reason } : {}) });
      if (d.status === 'won') body.won_time = d.won_time;
      ids.deals[d.key] = (await client.post('/api/v2/deals', body)).data.id;
      io.save(state);
    }

    const notesThere = await existingNotes();
    for (const n of plan.notes) {
      if (n.add_time === 'after_move' || ids.notes[n.key]) continue;
      const found = notesThere.get(`${ids.deals[n.deal]}|${stripHtml(n.content)}`);
      ids.notes[n.key] = found ?? (await client.post('/api/v1/notes', { content: n.content, deal_id: ids.deals[n.deal], add_time: v1Time(n.add_time) })).data.id;
      io.save(state);
    }
    const activitiesThere = await existingActivities();
    for (const a of plan.activities) {
      if (ids.activities[a.key]) continue;
      const found = activitiesThere.get(activityKey(a.deal ? ids.deals[a.deal] : null, a.person ? ids.people[a.person] : null, a.subject));
      if (found) {
        ids.activities[a.key] = found;
        continue;
      }
      const deal = plan.deals.find((d) => d.key === a.deal);
      ids.activities[a.key] = (await client.post('/api/v2/activities', {
        subject: a.subject, type: 'call', done: a.done, deal_id: a.deal ? ids.deals[a.deal] : undefined,
        person_id: a.person ? ids.people[a.person] : undefined, owner_id: deal ? ids.users[deal.owner] : undefined,
      })).data.id;
      io.save(state);
    }
  }

  if (phase === 'move-d0' || phase === 'move-d6') {
    if (!state.phases_done.includes('create')) throw new Error('Run the create phase first.');
    const on = phase === 'move-d0' ? 'D0' : 'D6';
    for (const d of plan.deals) {
      if (d.move?.on !== on) continue;
      await client.patch(`/api/v2/deals/${ids.deals[d.key]}`, { stage_id: ids.stages[d.move.to] });
    }
    if (on === 'D0') {
      // Pipedrive times have whole seconds. A note in the same second as the stage move would not
      // read as "after" it, so wait before adding the trap notes.
      await (io.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))))(2000);
      const notesThere = await existingNotes();
      for (const n of plan.notes) {
        if (n.add_time !== 'after_move' || ids.notes[n.key]) continue;
        ids.notes[n.key] = notesThere.get(`${ids.deals[n.deal]}|${stripHtml(n.content)}`) ?? (await client.post('/api/v1/notes', { content: n.content, deal_id: ids.deals[n.deal] })).data.id;
        io.save(state);
      }
    }
  }

  if (!state.phases_done.includes(phase)) state.phases_done.push(phase);
  io.save(state);
  return { calls: client.stats.calls, tokens: client.stats.tokens };
}

/**
 * The people Mikes emails the day before D0 (Bcc the sandbox's Smart Bcc address).
 * @param {import('./plan.js').Plan} plan
 */
export function emailList(plan) {
  return plan.deals.filter((d) => d.email_d_minus_1).map((d) => {
    const p = /** @type {import('./plan.js').PlanPersonT} */ (plan.people.find((x) => x.key === d.person));
    return { deal: d.title, name: p.name, email: p.email };
  });
}

/** Six short notes a rep might send the day before a proposal goes out. Plain British English. */
const D1_BODIES = [
  (/** @type {string} */ first, /** @type {string} */ org) => `Hi ${first},\n\nThanks for the time on the phone. I'm putting the proposal for ${org} together now and will send it over tomorrow.\n\nIf anything has changed on your side since we spoke, just reply here.`,
  (first, org) => `Hi ${first},\n\nGood to talk earlier. As promised, a quick note so you have my details. The proposal for ${org} will be with you tomorrow.\n\nAny questions before then, reply to this email.`,
  (first, org) => `Hi ${first},\n\nThanks again for walking me through how ${org} closes the month. I'll send a proposal tomorrow based on what you described.\n\nSpeak soon.`,
  (first, org) => `Hi ${first},\n\nFollowing our call: I've got what I need to write up a proposal for ${org}. Expect it in your inbox tomorrow.\n\nThanks for your time.`,
  (first, org) => `Hi ${first},\n\nThanks for today. I'll pull the numbers together and send the proposal for ${org} tomorrow morning.\n\nLet me know if anyone else should be copied in.`,
  (first, org) => `Hi ${first},\n\nA short note after our chat. The proposal for ${org} is nearly ready and I'll send it tomorrow.\n\nIf the timing has moved, just say.`,
];

/**
 * D-1: the 6 emails Mikes sends from a real mailbox, Bcc each deal's own Smart Bcc address, so the
 * sandbox has email on 6 of 14 proposal deals (43%) and Q1 runs at High. Uses the seed state for
 * deal links when the create phase has run.
 * @param {import('./plan.js').Plan} plan
 * @param {{ company?: string | null, ids?: { deals?: Record<string, number> } } | null} [state]
 */
export function emailDrafts(plan, state = null) {
  return plan.deals.filter((d) => d.email_d_minus_1).map((d, i) => {
    const p = /** @type {import('./plan.js').PlanPersonT} */ (plan.people.find((x) => x.key === d.person));
    const org = /** @type {any} */ (plan.orgs.find((x) => x.key === d.org))?.name ?? 'your team';
    const id = state?.ids?.deals?.[d.key];
    const first = p.name.split(' ')[0];
    return {
      deal: d.title,
      deal_url: id && state?.company ? `https://${state.company}.pipedrive.com/deal/${id}` : null,
      to: `${p.name} <${p.email}>`,
      subject: `Proposal for ${org.replace(/ Ltd$/, '')}`,
      // Signed by the company, not a rep: the sender is whoever's mailbox it goes from.
      body: `${D1_BODIES[i % D1_BODIES.length](first, org)}\n\nBest wishes,\nNorthwind Ledger`,
    };
  });
}

/** The D-1 sheet as Markdown. @param {import('./plan.js').Plan} plan @param {Parameters<typeof emailDrafts>[1]} [state] */
export function emailDraftsMarkdown(plan, state = null) {
  const day = new Date(Date.parse(`${plan.d0}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const out = [
    `# D-1 emails for Northwind Ledger (scan day ${plan.scan_day})`,
    '',
    `Send these on ${day}, the day before D0 (${plan.d0}), after \`--phase create --live\` has made the deals.`,
    '',
    '## Before you send',
    '',
    '1. In the sandbox, set Personal preferences > Email sync > Default email sharing to **Shared**. It only applies to emails received after the change, so do this first.',
    '2. Send from a real mailbox with SPF or DKIM set up (Gmail is fine). Pipedrive drops Smart Bcc mail that fails both.',
    "3. For each email, open the deal in the sandbox and copy its own address from the Smart Bcc side panel. Put that in **Bcc**. Use the deal's address, not the company one, so each email lands on the right deal.",
    "4. The **To** addresses end in `.example`, which never delivers. Expect 6 bounce notices; Pipedrive still gets its Bcc copy.",
    '5. Send nothing else to these deals before the scan. Next day, run `--phase move-d0 --live`.',
    '',
    'Pass on the scan day: email coverage 6 of 14 open proposal deals (43%), so Q1 runs at High.',
    '',
  ];
  emailDrafts(plan, state).forEach((e, i) => {
    out.push(`## ${i + 1}. ${e.deal}`, '');
    if (e.deal_url) out.push(`Deal: ${e.deal_url}`, '');
    out.push(`- **To:** ${e.to}`, "- **Bcc:** this deal's Smart Bcc address (deal side panel)", `- **Subject:** ${e.subject}`, '', '```text', e.body, '```', '');
  });
  return out.join('\n');
}

