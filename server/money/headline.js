// The £ number. Each deal, invoice or org counts once, in the bucket of the highest-ranked rule.
// Amounts are whole pence (integers) so totals are exact to the penny.

export const RULE_ORDER = ['B3', 'B1', 'L2', 'L3', 'L1', 'C1', 'Q1', 'F1'];
/** @type {Record<string, 'leaking' | 'idle' | 'untracked'>} */
export const BUCKET = { B3: 'leaking', B1: 'leaking', L2: 'idle', L3: 'idle', L1: 'idle', C1: 'idle', Q1: 'idle', F1: 'idle', B2: 'untracked' };

/**
 * @typedef {import('../rules/finding.js').Finding} Finding
 * @typedef {object} Item
 * @property {string} entity_key
 * @property {string} rule_id the rule it counts under
 * @property {string[]} also_matched other rules that fired on the same record
 * @property {'leaking' | 'idle' | 'untracked' | 'flagged'} bucket
 * @property {number} value_pence what it adds to the headline (0 when only listed)
 * @property {number} full_value_pence its value before the one-org rule
 * @property {string | null} listed_reason why it is shown at £0
 * @property {Finding} finding
 */

/**
 * @param {Finding[]} findings every finding from every rule
 * @param {import('../settings/schema.js').Settings} settings
 */
export function countMoney(findings, settings) {
  const rank = (/** @type {string} */ r) => {
    const i = RULE_ORDER.indexOf(r);
    return i < 0 ? RULE_ORDER.length : i;
  };
  /** @type {Map<string, Finding[]>} */
  const byKey = new Map();
  for (const f of findings) {
    const list = byKey.get(f.entity_key);
    if (list) list.push(f);
    else byKey.set(f.entity_key, [f]);
  }

  /** @type {Item[]} */
  const items = [];
  /** @type {{ entity_key: string, currency: string }[]} */
  const missingRates = [];
  for (const [key, list] of byKey) {
    list.sort((a, b) => rank(a.rule_id) - rank(b.rule_id));
    const top = list[0];
    const rate = top.currency === settings.base_currency ? 1 : settings.fx_rates[top.currency];
    /** @type {string | null} */
    let listed = null;
    let pence = 0;
    if (rate === undefined) {
      listed = 'no_fx_rate';
      missingRates.push({ entity_key: key, currency: top.currency });
    } else if (!top.amount) {
      listed = 'no_value';
    } else {
      pence = Math.round(top.amount * 100 * rate);
    }
    const bucket = top.inferred ? 'flagged' : BUCKET[top.rule_id] ?? 'flagged';
    items.push({
      entity_key: key,
      rule_id: top.rule_id,
      also_matched: list.slice(1).map((f) => f.rule_id),
      bucket,
      value_pence: bucket === 'flagged' || bucket === 'untracked' ? 0 : pence,
      full_value_pence: pence,
      listed_reason: bucket === 'flagged' ? 'needs_approval' : listed,
      finding: top,
    });
  }

  // One org, one revival: only the largest idle deal on an org counts; the rest are listed.
  /** @type {Map<number, Item[]>} */
  const idleByOrg = new Map();
  for (const it of items) {
    if (it.bucket !== 'idle' || !it.value_pence || it.finding.org_id == null) continue;
    const list = idleByOrg.get(it.finding.org_id);
    if (list) list.push(it);
    else idleByOrg.set(it.finding.org_id, [it]);
  }
  for (const list of idleByOrg.values()) {
    list.sort((a, b) => b.value_pence - a.value_pence || Number(a.finding.deal_id) - Number(b.finding.deal_id));
    for (const it of list.slice(1)) {
      it.value_pence = 0;
      it.listed_reason = 'smaller_deal_on_org';
    }
  }

  items.sort((a, b) => b.value_pence - a.value_pence || a.entity_key.localeCompare(b.entity_key));
  const sum = (/** @type {string} */ bucket) => items.filter((i) => i.bucket === bucket).reduce((s, i) => s + i.value_pence, 0);
  const idle = sum('idle');
  const leaking = sum('leaking');
  const untracked = items.filter((i) => i.bucket === 'untracked').reduce((s, i) => s + i.full_value_pence, 0);
  return {
    items,
    missing_rates: missingRates,
    headline: {
      total_pence: idle + leaking,
      idle_pence: idle,
      leaking_pence: leaking,
      untracked_pence: untracked,
      flagged_count: items.filter((i) => i.bucket === 'flagged').length,
      counted_findings: items.filter((i) => i.value_pence > 0).length,
      expected_pence: Math.round(idle * settings.win_back_rates.idle + leaking * settings.win_back_rates.leaking),
    },
  };
}

/** @param {number} pence */
export function gbp(pence) {
  const pounds = Math.round(pence / 100);
  return `£${pounds.toLocaleString('en-GB')}`;
}
