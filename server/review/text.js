// The pipeline review laid out to read as it is in Claude: short lines, small tables, a link to every
// deal. CRM text (deal and owner names) is quoted and escaped so it can't make a link, image or format.

import { moneyUnits } from '../money/format.js';
import { cleanUntrusted } from '../util/untrusted.js';

/** CRM text in a Markdown table: escape everything that could make a link, image, HTML or format. @param {string} t */
export const cell = (t) => t.replace(/[\\`*_[\]()!<>#|~]/g, (c) => `\\${c}`);
/** One line, in quotes, so CRM text can't pass for Salvage's own words. @param {unknown} t */
// Straight quotes inside become curly ones, so CRM text can't close its own quotes and pass for Salvage's words.
export const quoted = (t) => `"${String(t ?? '').replace(/\s+/g, ' ').trim().replace(/"/g, '\u201D')}"`;

/**
 * Break the patterns GFM turns into links on its own (www., scheme://, name@host) with a word joiner,
 * which shows nothing. Backslashes can't do it: the autolink runs after escapes are read.
 * @param {string} t
 */
export const noAutolink = (t) => t.replace(/(www)\./gi, '$1\u2060.').replace(/:\/\//g, ':\u2060//').replace(/@/g, '\u2060@');
/** CRM text anywhere in the Markdown: cleaned, capped, quoted, escaped and never a link. @param {unknown} t */
export const crmText = (t) => noAutolink(cell(quoted(cleanUntrusted(t, 200))));
/** An owner: their name as CRM text, "User 12" when the CRM gave no name, "No owner" when there is none. @param {number | null} id @param {string | null | undefined} name */
export const ownerText = (id, name) => (id == null ? 'No owner' : crmText(name || `User ${id}`));
/** An amount, or why there isn't one: deals in another currency are listed, never added. @param {{ value: number, other_currency?: number }} x @param {(v: number) => string} fmt */
export const amountOr = (x, fmt) => (x.value ? fmt(x.value) : x.other_currency ? 'in another currency' : fmt(0));

const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** "1 Dec 2026" from 2026-12-01. @param {string | null | undefined} d */
export const niceDay = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? dayFmt.format(new Date(`${d}T12:00:00Z`)) : '');
/** @param {number} n @param {string} one @param {string} many */
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/** @param {number} share 0..1 */
const pct = (share) => `${Math.round(share * 100)}%`;

/** Why a deal is on the stalled list, in words. @param {{ rule: string, numbers: Record<string, any> }} r @param {string | null} stage */
export function reasonWords(r, stage) {
  const n = r.numbers;
  switch (r.rule) {
    case 'close_date_passed': return `close date passed ${plural(n.days_overdue, 'day', 'days')} ago (${niceDay(n.close_date)})`;
    case 'no_activity': return n.last_touch ? `nothing logged for ${n.days} days` : `nothing logged since it was created ${n.days} days ago`;
    case 'long_in_stage': return `${stage ? `in ${crmText(stage)}` : 'in its stage'} for ${n.days} days (limit ${n.limit})`;
    case 'no_next_step': return 'no upcoming next step booked';
    default: return r.rule;
  }
}

/** Plain names for the CRM check rows. */
export const CHECK_WORDS = /** @type {Record<string, string>} */ ({
  no_close_date: 'Open deals with no close date',
  close_date_passed: 'Open deals with a close date already passed',
  no_value: 'Open deals with no value',
  no_owner: 'Open deals with no owner',
  no_activity: 'Open deals with nothing logged lately',
  no_next_step: 'Open deals with no upcoming next step booked',
  lost_reason_blank: 'Lost deals (last 12 months) with no reason',
  lost_reason_vague: 'Lost deals (last 12 months) with a vague reason',
});

/**
 * @typedef {object} TextCtx
 * @property {string} crm CRM name for labels
 * @property {string} currency
 * @property {boolean} [demo]
 * @property {boolean} [quick] quick mode: no copies, so slips can't be seen
 * @property {(id: number) => string | null} url
 * @property {(id: number | null) => string | null} owner owner name (CRM text)
 * @property {Map<number, string>} [stageNames]
 */

/** A deal's name as a table cell, linked when the CRM gave a safe link. @param {{ deal_id: number, title: string | null }} d @param {TextCtx} c */
function dealCell(d, c) {
  const name = crmText(d.title ?? `Deal ${d.deal_id}`);
  const u = c.url(d.deal_id);
  // A link only when it can't break out of its angle brackets.
  return u && /^https:\/\/[^\s<>]+$/.test(u) ? `[${name}](<${u}>)` : name;
}
/** @param {{ value: number | null, counted: boolean, currency: string | null }} d @param {TextCtx} c */
const valueCell = (d, c) => (d.value == null ? '' : `${moneyUnits(d.value, d.counted ? c.currency : d.currency ?? c.currency)}${d.counted ? '' : ' (not counted)'}`);
/** @param {number} v @param {TextCtx} c */
const m = (v, c) => moneyUnits(v, c.currency);

/** The note for deals in another currency, when there are any. @param {number} n */
const otherNote = (n) => (n ? `${plural(n, 'deal is', 'deals are')} in another currency: listed, not added up.` : null);

/** @param {ReturnType<typeof import('./review.js').stalledDeals>} s @param {TextCtx} c @param {number} [rows] */
export function stalledText(s, c, rows = 10) {
  if (!s.count) return [`**Nothing looks stalled** in ${s.open.count} open ${s.open.count === 1 ? 'deal' : 'deals'}.`];
  const out = [
    `**${m(s.value, c)} of ${m(s.open.value, c)} open pipeline looks stalled**: ${plural(s.count, 'deal', 'deals')} of ${s.open.count}.`,
    '',
    '| Deal | Owner | Why | Value |',
    '| --- | --- | --- | --- |',
    ...s.rows.slice(0, rows).map((r) => `| ${dealCell(r, c)} | ${ownerText(r.owner_id, c.owner(r.owner_id))} | ${r.reasons.map((x) => reasonWords(x, r.stage)).join('; ')} | ${valueCell(r, c)} |`),
  ];
  if (s.rows.length > rows) out.push('', `And ${s.rows.length - rows} more.`);
  out.push('', `By owner: ${s.owners.slice(0, 8).map((o) => `${ownerText(o.owner_id, o.owner)} ${o.count} (${amountOr(o, (v) => m(v, c))})`).join(' · ')}.`);
  const oc = otherNote(s.other_currency);
  if (oc) out.push(oc);
  out.push(`Rules: nothing logged for ${s.rules.no_activity_days}+ days · close date passed · in one stage ${s.rules.stage_limit_days}+ days (${s.rules.stage_limit_from})${s.rules.next_step_known ? '' : ' · next steps not checked: no open tasks came through'}.${s.rules.next_step_known ? ' A missing next step is noted on a listed deal, never lists one alone.' : ''}`);
  return out;
}

/** @param {ReturnType<typeof import('./review.js').changesSince>} ch @param {TextCtx} c */
export function changesText(ch, c) {
  const part = (/** @type {{ count: number, value: number }} */ x, /** @type {string} */ one, /** @type {string} */ many) => (x.count ? `${plural(x.count, one, many)} (${m(x.value, c)})` : null);
  const parts = [
    part(ch.new_deals, 'new deal', 'new deals'), part(ch.won, 'won', 'won'), part(ch.lost, 'lost', 'lost'),
    // With a copy to compare, stage moves come from it below, forward and back; without, from the records.
    !ch.from_copy && ch.stage_changed.count ? plural(ch.stage_changed.count, 'deal changed stage', 'deals changed stage') : null,
    ch.close_date_passed.count ? plural(ch.close_date_passed.count, 'close date passed', 'close dates passed') : null,
  ].filter(Boolean);
  const out = [`**Since ${niceDay(ch.since)}:** ${parts.length ? parts.join(' · ') : ch.from_copy ? 'no deals new, won or lost' : 'nothing new, won, lost or moved'}.`];
  const oc = otherNote(ch.new_deals.other_currency + ch.won.other_currency + ch.lost.other_currency);
  if (oc) out.push(oc);
  const k = ch.from_copy;
  if (k) {
    const lines = [];
    if (k.slipped.length) {
      lines.push('', `**${plural(k.slipped.length, 'close date slipped', 'close dates slipped')}** (compared with Salvage’s copy from ${niceDay(k.baseline)}):`, '', '| Deal | Was | Now | Times slipped | Value |', '| --- | --- | --- | --- | --- |');
      for (const x of k.slipped.slice(0, 10)) lines.push(`| ${dealCell(x, c)} | ${niceDay(x.from)} | ${niceDay(x.to)} | ${x.slips} | ${valueCell(x, c)} |`);
      if (k.slipped.length > 10) lines.push('', `And ${k.slipped.length - 10} more.`);
    }
    const extra = [
      k.pulled_in.length ? plural(k.pulled_in.length, 'close date pulled in', 'close dates pulled in') : null,
      k.stage_forward.length ? plural(k.stage_forward.length, 'deal moved forward', 'deals moved forward') : null,
      k.stage_backward.length ? plural(k.stage_backward.length, 'deal moved back a stage', 'deals moved back a stage') : null,
      k.stage_moved.length ? plural(k.stage_moved.length, 'deal changed stage or pipeline', 'deals changed stage or pipeline') : null,
      k.value_up.deals.length ? `${plural(k.value_up.deals.length, 'value went up', 'values went up')} (${m(k.value_up.change, c)} more)` : null,
      k.value_down.deals.length ? `${plural(k.value_down.deals.length, 'value went down', 'values went down')} (${m(-k.value_down.change, c)} less)` : null,
      k.owner_changed.length ? plural(k.owner_changed.length, 'deal changed owner', 'deals changed owner') : null,
    ].filter(Boolean);
    if (extra.length) lines.push('', `Also: ${extra.join(' · ')}.`);
    if (!k.has_close_dates) lines.push(`Salvage’s copy from ${niceDay(k.baseline)} was taken before it kept close dates, so slipped close dates show from the next scan on.`);
    else if (!k.slipped.length && !extra.length) lines.push(`No close date, stage or value changed since Salvage’s copy from ${niceDay(k.baseline)}.`);
    out.push(...lines);
  } else if (c.quick) {
    out.push('Slipped close dates need full mode: Salvage keeps a copy of each deal every scan, so it can tell when a date moves.');
  } else {
    out.push(ch.first_copy
      ? (ch.copies_from && ch.copies_from <= ch.as_of
        ? `Slipped close dates show for a start day from ${niceDay(ch.copies_from)} on: Salvage’s first copy is from ${niceDay(ch.first_copy)}, and it needs a copy from before the start day.`
        : 'Slipped close dates show from the next scan: Salvage needs a copy from before the start day.')
      : 'Slipped close dates show from the next scan: this is Salvage’s first copy of your deals.');
  }
  return out;
}

/** @param {ReturnType<typeof import('./review.js').crmCheck>} k @param {TextCtx} c */
export function checkText(k, c) {
  const rows = k.checks.filter((x) => x.of > 0);
  const out = [
    `**CRM check:** how much of ${c.crm} can be trusted.`,
    '',
    '| Check | Deals | Share | Value |',
    '| --- | --- | --- | --- |',
    ...rows.map((x) => `| ${CHECK_WORDS[x.key] ?? x.key}${x.key === 'no_activity' ? ` (${k.no_activity_days}+ days)` : ''} | ${x.count} of ${x.of} | ${pct(x.share)} | ${x.key.startsWith('lost_') || x.key === 'no_value' || !x.count ? '' : x.value ? m(x.value, c) : x.other_currency ? 'in another currency' : ''} |`),
  ];
  const gappy = k.owners.filter((o) => Object.keys(o.gaps).length).slice(0, 6);
  if (gappy.length) out.push('', `Most gaps by owner: ${gappy.map((o) => `${ownerText(o.owner_id, o.owner)} ${Object.values(o.gaps).reduce((s, n) => s + n, 0)} across ${o.open} open`).join(' · ')}.`);
  const oc = otherNote(k.checks.filter((x) => !x.key.startsWith('lost_')).reduce((n, x) => Math.max(n, x.other_currency), 0));
  if (oc) out.push(oc);
  if (!k.next_step_known) out.push('Next steps not checked: no open tasks came through from the CRM.');
  return out;
}

/** @param {ReturnType<typeof import('./review.js').lostReasons>} l @param {TextCtx} c */
export function lostText(l, c) {
  if (!l.count) return [`**No lost deals** in the last ${l.months} months.`];
  const out = [
    `**${plural(l.count, 'lost deal', 'lost deals')} in the last ${l.months} months** (${m(l.value, c)}), by reason:`,
    '',
    '| Reason | Deals | Value | Typically lost |',
    '| --- | --- | --- | --- |',
    ...l.rows.slice(0, 12).map((r) => `| ${r.blank ? 'No reason given' : `${crmText(r.reason)}${r.vague ? ' (vague)' : ''}`} | ${r.count} | ${m(r.value, c)} | ${r.median_months_ago == null ? '' : r.median_months_ago === 0 ? 'this month' : `${plural(r.median_months_ago, 'month', 'months')} ago`} |`),
  ];
  if (l.rows.length > 12) out.push('', `And ${l.rows.length - 12} more reasons.`);
  const oc = otherNote(l.other_currency);
  if (oc) out.push('', oc);
  out.push('', 'To try one again, open a new deal. Reopening the old one takes its lost reason out of your reports.');
  return out;
}

/** @param {ReturnType<typeof import('./review.js').boardNumbers>} b @param {TextCtx} c */
export function boardText(b, c) {
  const show = (/** @type {any} */ x) => {
    if (x.value == null) return 'n/a';
    if (x.key === 'win_rate' || x.key === 'win_rate_by_value') return pct(x.value);
    if (x.key === 'sales_cycle') return `${x.value} days`;
    if (x.key === 'coverage') return `${x.value}x`;
    return m(x.value, c);
  };
  const out = [
    `**Board numbers, ${niceDay(b.from)} to ${niceDay(b.to)}** (${c.currency}). Counted from ${c.crm} by Salvage; not a forecast.`,
    '',
    '| Number | Value | Deals | How it’s counted |',
    '| --- | --- | --- | --- |',
    ...b.metrics.map((x) => `| ${x.label} | ${show(x)} | ${x.count} | ${cell(x.definition)} |`),
  ];
  if (b.lost_reasons.length) out.push('', `Top lost reasons: ${b.lost_reasons.slice(0, 5).map((r) => `${r.reason == null ? 'No reason given' : crmText(r.reason)} ${r.count}`).join(' · ')}.`);
  if (b.win_rate_by_owner.length > 1) out.push(`Win rate by owner: ${b.win_rate_by_owner.slice(0, 8).map((o) => `${ownerText(o.owner_id, o.owner)} ${pct(o.rate)} (${o.won} of ${o.won + o.lost})`).join(' · ')}.`);
  if (b.other_currency) out.push(`${plural(b.other_currency, 'deal is', 'deals are')} in another currency: counted in the deal numbers, not in the money.`);
  return out;
}

/** @param {Awaited<ReturnType<typeof import('./clients.js').clientsOverview>>} o */
export function clientsText(o) {
  if (!o.clients.length) return [`No client folders with Salvage data in ${o.dir}. Each client needs its own folder in there, used as that client's Salvage data folder.`];
  const ok = o.clients.filter((c) => c.state === 'ok');
  const out = [
    `**${plural(o.clients.length, 'client', 'clients')}**, biggest share of stalled pipeline first. Each in its own currency; nothing is added across clients.`,
    '',
    '| Client | CRM | Stalled | Open | Last 7 days | No close date | No next step | Last scan |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...o.clients.map((c) => {
      const name = crmText(c.client);
      if (c.state !== 'ok') return `| ${name} | | ${c.state === 'no_scan' ? 'No scan yet' : c.state === 'needs_update' ? 'Open Salvage on this folder once to update it' : 'Couldn’t read this folder'} | | | | | |`;
      const cur = /** @type {string} */ (c.currency);
      const s = /** @type {NonNullable<typeof c.stalled>} */ (c.stalled);
      const op = /** @type {NonNullable<typeof c.open>} */ (c.open);
      const w = /** @type {NonNullable<typeof c.week>} */ (c.week);
      const k = /** @type {NonNullable<typeof c.check>} */ (c.check);
      const week = [`${w.new_deals} new`, `${w.won} won`, `${w.lost} lost`, w.slipped == null ? null : `${w.slipped} slipped`].filter(Boolean).join(', ');
      return `| ${name}${c.demo ? ' (demo company, made up)' : ''} | ${c.crm} | ${moneyUnits(s.value, cur)} (${pct(s.share)}), ${plural(s.count, 'deal', 'deals')} | ${moneyUnits(op.value, cur)}, ${op.count} | ${week} | ${pct(k.no_close_date)} | ${k.no_next_step == null ? 'not known' : pct(k.no_next_step)} | ${niceDay(c.as_of)}${c.days_since_scan != null && c.days_since_scan > 7 ? ` (${c.days_since_scan} days ago)` : ''} |`;
    }),
  ];
  if (o.more) out.push('', `And ${o.more} more folders, not read: Salvage reads the first 50.`);
  if (ok.some((c) => (c.days_since_scan ?? 0) > 7)) out.push('', 'Some scans are over a week old: run Salvage for those clients to bring them up to date.');
  out.push('', 'Each row counts that client’s last scan, read only. For one client’s detail, open Salvage on that client’s folder.');
  return out;
}
