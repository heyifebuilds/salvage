// L3 · "Come back later" (M1). A lost deal whose lost reason, notes or activity subjects name a
// revisit date that has passed (within 18 months), with no activity on the deal or person since.

import { addMonths } from '../util/dates.js';
import { findRevisits } from './revisit-dates.js';
import { dealFinding } from './finding.js';

/**
 * @param {import('./context.js').Ctx} ctx
 * @returns {import('./finding.js').RuleResult}
 */
export function l3(ctx) {
  const from = addMonths(ctx.asOf, -ctx.settings.thresholds.revisit_lookback_months);
  /** @type {import('./finding.js').RuleResult} */
  const out = { findings: [], skipped: [] };
  for (const d of ctx.deals) {
    if (d.status !== 'lost') continue;
    /** @type {{ date: string, kind: string, quote: string, written: string, source: import('./finding.js').RecordRef }[]} */
    const hits = [];
    if (d.lost_reason && d.lost_time) {
      const w = ctx.day(d.lost_time);
      for (const r of findRevisits(d.lost_reason, w)) hits.push({ ...r, written: w, source: { type: 'deal', id: d.id } });
    }
    for (const n of ctx.notesByDeal.get(d.id) ?? []) {
      const w = ctx.day(n.add_time);
      for (const r of findRevisits(n.text, w)) hits.push({ ...r, written: w, source: { type: 'note', id: n.id } });
    }
    for (const a of ctx.activitiesByDeal.get(d.id) ?? []) {
      const w = ctx.day(a.add_time);
      if (a.subject) for (const r of findRevisits(a.subject, w)) hits.push({ ...r, written: w, source: { type: 'activity', id: a.id } });
    }
    if (!hits.length) continue;
    // The most recently written date wins: "push to September" written after "come back in March"
    // replaces it. Same day: the later date. It must have passed and be inside the look-back.
    hits.sort((a, b) => (a.written !== b.written ? (a.written < b.written ? 1 : -1) : a.date < b.date ? 1 : -1));
    const hit = hits[0];
    if (!(hit.date < ctx.asOf && hit.date >= from)) continue;

    // Any touch on or after the revisit date: an activity on the deal or person, a note on the deal
    // or person (other than the one that set the date), or an email either way.
    const onOrAfter = (/** @type {string | null | undefined} */ iso) => Boolean(iso && ctx.day(iso) >= hit.date);
    const touched = [...(ctx.activitiesByDeal.get(d.id) ?? []), ...(d.person_id != null ? ctx.activitiesByPerson.get(d.person_id) ?? [] : [])]
      .some((a) => onOrAfter(a.marked_as_done_time) || onOrAfter(a.add_time))
      || [...(ctx.notesByDeal.get(d.id) ?? []), ...(d.person_id != null ? ctx.notesByPerson.get(d.person_id) ?? [] : [])]
        .some((n) => !(hit.source.type === 'note' && n.id === hit.source.id) && onOrAfter(n.add_time))
      || onOrAfter(d.last_incoming_mail_time) || onOrAfter(d.last_outgoing_mail_time);
    if (touched) continue;

    const skip = ctx.skipFor('L3', d);
    if (skip) {
      out.skipped.push({ rule_id: 'L3', deal_id: d.id, reason: skip });
      continue;
    }
    out.findings.push(dealFinding('L3', d, ctx, {
      confidence: hit.kind === 'explicit' ? 'High' : 'Medium',
      records: [{ type: 'deal', id: d.id }, ...(hit.source.type === 'deal' ? [] : [hit.source])],
      numbers: { revisit_on: hit.date, date_kind: hit.kind },
      quote: { source: hit.source, untrusted_text: hit.quote },
    }));
  }
  return out;
}
