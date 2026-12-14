// L2 changelog matching, M1: exact match only, on the lost reason.
// Close match (notes, fuzzy) and Claude's messy-text proposals are v2.

import { tokens, containsPhrase } from '../util/text.js';

/**
 * One-word aliases too generic to match on their own ("Needs API" is not a lost-for-a-feature reason
 * unless the feature's longer name appears). The feature still matches on its multi-word aliases.
 */
export const GENERIC_WORDS = new Set(['api', 'integration', 'report', 'reporting', 'export', 'import', 'mobile', 'app', 'security', 'support', 'feature', 'dashboard', 'sync', 'automation', 'analytic', 'admin', 'tool', 'access']);

/**
 * @typedef {import('../settings/schema.js').Feature} Feature
 * @typedef {{ feature: Feature, alias: string, quote: string, confidence: 'High' }} FeatureMatch
 */

/**
 * Match a lost reason to a feature shipped after the loss.
 * @param {string | null | undefined} reason the lost reason text, as stored
 * @param {string} lostDate YYYY-MM-DD in the founder's time zone
 * @param {string} asOf
 * @param {Feature[]} features
 * @returns {FeatureMatch | null}
 */
export function matchLostReason(reason, lostDate, asOf, features) {
  if (!reason) return null;
  const hay = tokens(reason);
  /** @type {FeatureMatch | null} */
  let best = null;
  for (const feature of features) {
    // Date gate: shipped after the loss (the next day matches, the same day doesn't) and by scan day.
    if (!(feature.shipped_on > lostDate && feature.shipped_on <= asOf)) continue;
    for (const alias of [feature.name, ...feature.aliases]) {
      const needle = tokens(alias);
      if (needle.length === 1 && GENERIC_WORDS.has(needle[0])) continue;
      if (containsPhrase(hay, needle)) {
        // Prefer the longest alias, then the earliest-listed feature.
        if (!best || needle.length > tokens(best.alias).length) best = { feature, alias, quote: reason, confidence: 'High' };
      }
    }
  }
  return best;
}

/**
 * Features that can never match: every name and alias is one generic word, so L2 skips them all.
 * Shown in setup so the founder adds a longer alias ("Salesforce sync", not "sync").
 * @param {Feature[]} features
 * @returns {{ feature: string, code: 'generic_aliases_only', words: string[] }[]}
 */
export function featureWarnings(features) {
  const out = [];
  for (const f of features) {
    const all = [f.name, ...f.aliases].map(tokens);
    if (all.every((t) => t.length === 1 && GENERIC_WORDS.has(t[0]))) out.push({ feature: f.name, code: /** @type {const} */ ('generic_aliases_only'), words: all.map((t) => t[0]) });
  }
  return out;
}
