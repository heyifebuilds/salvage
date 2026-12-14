// Compares a scan with planted.json. Pass = every must-find row with its rule and £, every trap
// with its expected result, nothing extra, Sift passed.

/**
 * @param {ReturnType<typeof import('../server/scan.js').runScan>} scan
 * @param {{ must_find: import('./northwind/plan.js').MustFind[], traps: import('./northwind/plan.js').Trap[] }} planted
 * @param {Record<string, number>} dealIds seed key to deal id
 * @param {{ total_gbp: number, findings: number, leaking_gbp?: number, untracked_gbp?: number, flagged?: number }} golden
 * @param {Record<string, number>} [orgIds] v2: org key to org id, for C1's org:<id> keys
 */
export function checkScan(scan, planted, dealIds, golden, orgIds = {}) {
  const errors = [];
  const keyOf = new Map([
    ...Object.entries(dealIds).map(([k, id]) => /** @type {[string, string]} */ ([`deal:${id}`, k])),
    ...Object.entries(orgIds).map(([k, id]) => /** @type {[string, string]} */ ([`org:${id}`, k])),
  ]);
  // Stripe keys (invoice:in_…, customer:cus_…) are planted under their Stripe id.
  const plain = (/** @type {string} */ key) => keyOf.get(key) ?? (/^(invoice|customer):/.test(key) ? key.slice(key.indexOf(':') + 1) : key);
  const items = new Map(scan.items.map((i) => [plain(i.entity_key), i]));
  const skipped = new Map(scan.skipped.map((s) => [`${keyOf.get(`deal:${s.deal_id}`) ?? s.deal_id}|${s.rule_id}`, s.reason]));
  const accounted = new Set();

  for (const m of planted.must_find) {
    const it = items.get(m.key);
    if (!it) errors.push(`missing: ${m.key} (${m.rule}, £${m.value_gbp})`);
    else {
      if (it.rule_id !== m.rule) errors.push(`${m.key}: counted under ${it.rule_id}, planted as ${m.rule}`);
      // Untracked (B2) sits beside the headline: its £ is the full value, never in the total.
      const got = m.bucket === 'untracked' ? it.full_value_pence : it.value_pence;
      if (got !== m.value_gbp * 100) errors.push(`${m.key}: £${got / 100}, planted £${m.value_gbp}`);
      if (it.bucket !== m.bucket) errors.push(`${m.key}: bucket ${it.bucket}, planted ${m.bucket}`);
    }
    accounted.add(m.key);
  }
  for (const t of planted.traps) {
    const it = items.get(t.key);
    if (t.expect === 'none') {
      if (it) errors.push(`trap fired: ${t.key} (${t.trap}) as ${it.rule_id}`);
      if (skipped.has(`${t.key}|${t.rule}`)) errors.push(`trap ${t.key} skipped, expected no finding at all`);
    } else if (t.expect === 'flagged') {
      if (!it) errors.push(`trap ${t.key}: expected Flagged, not found`);
      else if (it.bucket !== 'flagged' || it.value_pence !== 0 || it.rule_id !== t.rule) errors.push(`trap ${t.key}: expected Flagged ${t.rule} at £0, got ${it.bucket} ${it.rule_id} £${it.value_pence / 100}`);
    } else if (t.expect === 'listed_zero') {
      if (!it) errors.push(`trap ${t.key}: expected listed at £0, not found`);
      else if (it.value_pence !== 0) errors.push(`trap ${t.key}: counted £${it.value_pence / 100}, expected £0`);
    } else if (t.expect === 'counted_under_L2') {
      if (!it || it.rule_id !== 'L2' || !it.also_matched.includes(t.rule)) errors.push(`trap ${t.key}: expected counted once under L2 with ${t.rule} also matched`);
    } else if (t.expect.startsWith('skipped:')) {
      const want = t.expect.slice('skipped:'.length);
      const got = skipped.get(`${t.key}|${t.rule}`);
      if (got !== want) errors.push(`trap ${t.key}: expected skipped as ${want}, got ${got ?? (it ? `finding ${it.rule_id}` : 'nothing')}`);
      if (it) errors.push(`trap ${t.key}: skipped trap also has a finding`);
    }
    accounted.add(t.key);
  }
  for (const [key, it] of items) {
    if (!accounted.has(key)) errors.push(`extra finding: ${key} ${it.rule_id} £${it.value_pence / 100}`);
  }
  for (const [k] of skipped) {
    const key = k.split('|')[0];
    if (!accounted.has(key)) errors.push(`extra skip: ${k}`);
  }
  if (scan.headline.total_pence !== golden.total_gbp * 100) errors.push(`headline £${scan.headline.total_pence / 100}, golden £${golden.total_gbp}`);
  if (scan.headline.counted_findings !== golden.findings) errors.push(`${scan.headline.counted_findings} findings with a £, golden ${golden.findings}`);
  if (golden.leaking_gbp != null && scan.headline.leaking_pence !== golden.leaking_gbp * 100) errors.push(`leaking £${scan.headline.leaking_pence / 100}, golden £${golden.leaking_gbp}`);
  if (golden.untracked_gbp != null && scan.headline.untracked_pence !== golden.untracked_gbp * 100) errors.push(`untracked £${scan.headline.untracked_pence / 100}, golden £${golden.untracked_gbp}`);
  if (golden.flagged != null && scan.headline.flagged_count !== golden.flagged) errors.push(`${scan.headline.flagged_count} flagged, golden ${golden.flagged}`);
  if (!scan.sift.passed) errors.push(`Sift failed: ${scan.sift.failures.join('; ')}`);
  return { passed: errors.length === 0, errors };
}

export const M1_GOLDEN = { total_gbp: 154_500, findings: 42 };
/** v2 without F1 (F1 is the cut line, Spec: Demo data). Flagged here is B1's 5; L1 and L2's inferred items come with Claude's proposals. */
export const V2_NO_F1_GOLDEN = { total_gbp: 205_400, findings: 55, leaking_gbp: 38_900, untracked_gbp: 10_800, flagged: 5 };
