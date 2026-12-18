// Test helpers for the HubSpot, Attio and Close connectors: a fake fetch that answers from
// fixture files, and a fresh in-memory database. No test ever reaches a real CRM.
import { readFileSync } from 'node:fs';
import { openDb } from '../server/db/engine.js';
import { migrate } from '../server/db/store.js';

/** @param {string} crm @param {string} file */
export const fixture = (crm, file) => JSON.parse(readFileSync(new URL(`../fixtures/${crm}/${file}`, import.meta.url), 'utf8'));

/**
 * A fetch that answers by "METHOD /path" (query string ignored unless a key with "?" matches
 * first). Each value is a JSON body, an array of bodies served in turn (for paging), or a
 * function (url, init) => { status, body, headers }. Unknown routes fail the test loudly.
 * @param {Record<string, any>} routes
 */
export function fakeFetch(routes) {
  /** @type {{ method: string, url: URL, body: any, headers: Record<string, string> }[]} */
  const calls = [];
  /** @type {Map<string, number>} */
  const served = new Map();
  const f = /** @type {typeof fetch} */ (async (input, init = {}) => {
    const url = new URL(String(input));
    const method = String(init.method ?? 'GET');
    const headers = /** @type {Record<string, string>} */ (init.headers ?? {});
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method, url, body, headers });
    const full = `${method} ${url.pathname}${url.search}`;
    const key = Object.hasOwn(routes, full) ? full : `${method} ${url.pathname}`;
    if (!Object.hasOwn(routes, key)) throw new Error(`fakeFetch: no route for ${full}`);
    let v = routes[key];
    if (Array.isArray(v)) {
      const i = served.get(key) ?? 0;
      served.set(key, i + 1);
      v = v[Math.min(i, v.length - 1)];
    }
    const r = typeof v === 'function' ? v(url, init, body) : { status: 200, body: v };
    return new Response(r.body == null ? null : JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json', ...(r.headers ?? {}) } });
  });
  return { fetch: f, calls };
}

/** A fresh, migrated in-memory database. */
export async function memoryDb() {
  const db = await openDb(':memory:');
  migrate(db);
  return db;
}
