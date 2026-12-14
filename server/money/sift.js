// Sift check on every scan: the totals add up and every item ties to records.

/**
 * @param {ReturnType<typeof import('./headline.js').countMoney>} money
 * @param {Set<string>} knownRecords keys like "deal:12", "note:5" that exist in the database
 * @returns {{ passed: boolean, failures: string[] }}
 */
export function siftScan(money, knownRecords) {
  const failures = [];
  const { items, headline } = money;
  const sum = items.reduce((s, i) => s + i.value_pence, 0);
  if (sum !== headline.total_pence) failures.push(`items add up to ${sum}p, headline says ${headline.total_pence}p`);
  if (headline.idle_pence + headline.leaking_pence !== headline.total_pence) failures.push('idle + leaking is not the headline');
  const keys = new Set();
  for (const it of items) {
    if (keys.has(it.entity_key)) failures.push(`${it.entity_key} counted twice`);
    keys.add(it.entity_key);
    if (!it.finding.records.length) failures.push(`${it.entity_key} links to no records`);
    for (const r of it.finding.records) {
      if (!knownRecords.has(`${r.type}:${r.id}`)) failures.push(`${it.entity_key} links to missing ${r.type} ${r.id}`);
    }
    if (!Number.isInteger(it.value_pence) || it.value_pence < 0) failures.push(`${it.entity_key} has a bad value`);
  }
  const buckets = ['idle', 'leaking', 'untracked', 'flagged'];
  const inBuckets = buckets.reduce((n, b) => n + items.filter((i) => i.bucket === b).length, 0);
  if (inBuckets !== items.length) failures.push('some items sit in no bucket');
  return { passed: failures.length === 0, failures };
}
