// One HTTP client for the read-only CRM connectors (HubSpot, Attio, Close). Pipedrive keeps its
// own client in server/pipedrive/client.js. Same rules: one call at a time, an allowlist of
// method and path, never follow a redirect (it would carry the key to another host), and the
// failure modes told apart. Every route here reads: a POST is allowed only when it is listed,
// for APIs whose list queries are POSTs (Attio records query, HubSpot search).

import { log } from '../log.js';

export class CrmError extends Error {
  /** @param {string} code @param {string} message @param {{ status?: number }} [extra] */
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.status = extra.status;
  }
}

/**
 * @typedef {{ method: 'GET' | 'POST', path: RegExp }} Route
 * @typedef {object} HttpOptions
 * @property {string} crm short name for logs, e.g. 'hubspot'
 * @property {string} base e.g. https://api.hubapi.com
 * @property {Route[]} routes the allowlist; anything else is refused before any network call
 * @property {Record<string, string>} headers auth and accept headers
 * @property {typeof fetch} [fetch] injectable for tests
 * @property {(ms: number) => Promise<void>} [sleep] injectable for tests
 * @property {number} [gapMs] pause between calls
 * @property {number} [maxRetries] 429 retries on one call before stopping (default 3)
 */

/** @param {HttpOptions} o */
export function createHttpClient(o) {
  const doFetch = o.fetch ?? fetch;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const gapMs = o.gapMs ?? 0;
  const maxRetries = o.maxRetries ?? 3;
  const base = new URL(o.base);
  const stats = { calls: 0 };
  let chain = Promise.resolve();

  /**
   * @param {'GET' | 'POST'} method @param {string} path
   * @param {{ query?: Record<string, string | number | boolean | undefined | null>, body?: unknown }} [opt]
   */
  async function call(method, path, opt = {}) {
    const route = o.routes.find((r) => r.method === method && r.path.test(path));
    if (!route) throw new CrmError('not_allowed', `Refused: ${method} ${path} is not on the ${o.crm} allowlist`);
    const url = new URL(path, base);
    // The path must stay on the CRM's own host: no "//evil.example/..." tricks.
    if (url.origin !== base.origin) throw new CrmError('not_allowed', `Refused: ${method} leaves ${base.host}`);
    for (const [k, v] of Object.entries(opt.query ?? {})) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    for (let attempt = 0; ; attempt++) {
      const started = Date.now();
      /** @type {Response} */
      let res;
      try {
        res = await doFetch(url, {
          method,
          headers: { accept: 'application/json', ...o.headers, ...(opt.body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body: opt.body !== undefined ? JSON.stringify(opt.body) : undefined,
          redirect: 'error',
        });
      } catch {
        throw new CrmError('network', `Network error on ${method} to ${o.crm}`);
      }
      stats.calls += 1;
      log('crm.call', { crm: o.crm, method, route: route.path.source.slice(1, 48), status: res.status, ms: Date.now() - started });
      if (res.status === 429) {
        if (attempt >= maxRetries) throw new CrmError('rate_limited', `${o.crm} kept saying slow down`, { status: 429 });
        // Retry-After is seconds (HubSpot, Close) or an HTTP date (Attio).
        const ra = res.headers.get('retry-after');
        const secs = ra == null ? NaN : /^\d+(\.\d+)?$/.test(ra.trim()) ? Number(ra) : (Date.parse(ra) - Date.now()) / 1000;
        await sleep(Number.isFinite(secs) && secs > 0 ? Math.min(secs, 60) * 1000 : 2000 * (attempt + 1));
        continue;
      }
      if (res.status === 401) throw new CrmError('bad_token', `${o.crm} did not accept the key`, { status: 401 });
      if (res.status === 403) throw new CrmError('forbidden', `${o.crm} said no (permissions or scopes)`, { status: 403 });
      const type = res.headers.get('content-type') ?? '';
      /** @type {any} */
      let json = null;
      try {
        json = type.includes('json') ? await res.json() : null;
      } catch {
        json = null;
      }
      if (!res.ok || json == null) throw new CrmError('api_error', `${o.crm} ${res.status} on ${method}`, { status: res.status });
      return json;
    }
  }

  /** Calls run one at a time, in order. @type {typeof call} */
  const queued = (method, path, opt) => {
    const p = chain.then(() => call(method, path, opt));
    chain = p.then(() => (gapMs ? sleep(gapMs) : undefined), () => undefined);
    return p;
  };

  return {
    crm: o.crm,
    stats,
    /** @param {string} path @param {Record<string, string | number | boolean | undefined | null>} [query] */
    get: (path, query = {}) => queued('GET', path, { query }),
    /** A read sent as a POST (records query, search). Must be on the allowlist. @param {string} path @param {unknown} body @param {Record<string, string | number | boolean | undefined | null>} [query] */
    query: (path, body, query = {}) => queued('POST', path, { body, query }),
  };
}

/** @typedef {ReturnType<typeof createHttpClient>} HttpClient */
