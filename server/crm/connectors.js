// The read-only connectors beside Pipedrive. Each lives in server/<kind>/connector.js and maps its
// CRM into the neutral model (server/crm/model.js); rules, money and the report never see the
// difference. Built from each vendor's public API docs, not yet checked against a real account.

/** Kinds Salvage can read, in the order a key is looked for when several are set. */
export const CRM_KINDS = /** @type {const} */ (['pipedrive', 'hubspot', 'attio', 'close']);

/** The environment variable that holds each CRM's key. Keys never go in files or the database. */
export const KEY_ENV = { pipedrive: 'SALVAGE_PIPEDRIVE_TOKEN', hubspot: 'SALVAGE_HUBSPOT_TOKEN', attio: 'SALVAGE_ATTIO_TOKEN', close: 'SALVAGE_CLOSE_API_KEY' };

/**
 * The connector for a kind other than Pipedrive.
 * @param {string} kind
 * @returns {Promise<import('./sync.js').Connector>}
 */
export async function loadConnector(kind) {
  if (kind === 'hubspot') return (await import('../hubspot/connector.js')).connector;
  if (kind === 'attio') return (await import('../attio/connector.js')).connector;
  if (kind === 'close') return (await import('../close/connector.js')).connector;
  throw Object.assign(new Error(`No connector for ${kind}`), { code: 'no_connector' });
}

/**
 * Pick the CRM from the keys that are set: the first in CRM_KINDS order.
 * @param {(name: string) => string | null} env
 * @returns {{ kind: string, token: string | null, also: string[] }} also: other kinds with a key set (ignored)
 */
export function pickCrm(env) {
  const set = CRM_KINDS.filter((k) => env(KEY_ENV[k]));
  const kind = set[0] ?? 'pipedrive';
  return { kind, token: set.length ? env(KEY_ENV[kind]) : null, also: set.slice(1) };
}
