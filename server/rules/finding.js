// The shape every rule returns. Values here are the deal's own amount and currency;
// server/money converts and counts.

/**
 * @typedef {'High' | 'Medium' | 'Low'} Confidence
 * @typedef {{ type: 'deal' | 'note' | 'activity' | 'person' | 'org' | 'invoice' | 'customer' | 'subscription', id: number | string }} RecordRef
 * @typedef {object} Finding
 * @property {string} rule_id
 * @property {string} entity_key e.g. deal:123, invoice:in_1, customer:cus_1, org:7
 * @property {number | null} deal_id null for B2 and for a B3 on an unmatched customer
 * @property {number | null} org_id
 * @property {number | null} owner_id
 * @property {number} amount the deal value in its own currency
 * @property {string} currency
 * @property {Confidence} confidence
 * @property {string | null} label e.g. "no reply logged in Pipedrive"
 * @property {boolean} inferred
 * @property {RecordRef[]} records
 * @property {Record<string, string | number | null>} numbers what was counted
 * @property {{ source: RecordRef, untrusted_text: string } | null} quote CRM text, never trusted
 *
 * @typedef {{ rule_id: string, deal_id: number, reason: string }} Skip
 * @typedef {{ findings: Finding[], skipped: Skip[] }} RuleResult
 */

/**
 * @param {string} rule
 * @param {import('./context.js').Deal} d
 * @param {import('./context.js').Ctx} ctx
 * @param {Partial<Finding>} rest
 * @returns {Finding}
 */
export function dealFinding(rule, d, ctx, rest) {
  return {
    rule_id: rule,
    entity_key: `deal:${d.id}`,
    deal_id: d.id,
    org_id: d.org_id,
    owner_id: d.owner_id,
    amount: d.value ?? 0,
    currency: d.currency || ctx.settings.base_currency,
    confidence: 'High',
    label: null,
    inferred: false,
    records: [{ type: 'deal', id: d.id }],
    numbers: {},
    quote: null,
    ...rest,
  };
}
