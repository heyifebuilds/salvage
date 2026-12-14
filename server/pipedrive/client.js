// The only Pipedrive network code. One call at a time, an allowlist of routes, token costs counted,
// and the failure modes from Spec (bad token, budget 429, burst 429, Cloudflare 403) told apart.
// v1 deal, activity, person, organization, pipeline and stage routes went out of support on
// 1 Aug 2026 and are refused here whatever the allowlist says.

import { log } from '../log.js';

const BASE = 'https://api.pipedrive.com';

/** Routes the app reads (M1 is read-only). Cost = Pipedrive API tokens per call. */
export const READ_ROUTES = [
  { method: 'GET', path: /^\/api\/v2\/deals$/, cost: 10 },
  { method: 'GET', path: /^\/api\/v2\/deals\/archived$/, cost: 10 },
  { method: 'GET', path: /^\/api\/v2\/activities$/, cost: 10 },
  { method: 'GET', path: /^\/api\/v2\/persons$/, cost: 10 },
  { method: 'GET', path: /^\/api\/v2\/organizations$/, cost: 10 },
  { method: 'GET', path: /^\/api\/v2\/stages$/, cost: 5 },
  { method: 'GET', path: /^\/api\/v2\/pipelines$/, cost: 5 },
  { method: 'GET', path: /^\/api\/v1\/notes$/, cost: 20 },
  { method: 'GET', path: /^\/api\/v1\/leads$/, cost: 20 },
  { method: 'GET', path: /^\/api\/v1\/leads\/archived$/, cost: 2 },
  { method: 'GET', path: /^\/api\/v1\/(dealFields|personFields|organizationFields)$/, cost: 20 },
  { method: 'GET', path: /^\/api\/v1\/users(\/me)?$/, cost: 20 },
  { method: 'GET', path: /^\/api\/v1\/activityTypes$/, cost: 20 },
];

/**
 * v1 routes that are gone. Never called, even by the seed script. This includes
 * /v1/deals/{id}/mailMessages: the Spec's Q1 email check names it, but CLAUDE.md bans every v1
 * deal route, so Q1 relies on the v2 include_fields mail times until that is settled.
 */
const RETIRED_V1 = /^\/api\/v1\/(deals|activities|persons|organizations|pipelines|stages)(\/|$)/;

export class PipedriveError extends Error {
  /** @param {string} code @param {string} message @param {{ status?: number }} [extra] */
  constructor(code, message, extra = {}) {
    super(message);
    this.code = code;
    this.status = extra.status;
  }
}

/**
 * @typedef {{ method: string, path: RegExp, cost: number }} Route
 * @typedef {object} ClientOptions
 * @property {string} token
 * @property {Route[]} [routes] defaults to READ_ROUTES
 * @property {typeof fetch} [fetch] injectable for tests
 * @property {number} [stopBelow] stop when x-daily-requests-left drops under this (writes)
 * @property {number} [gapMs] pause between calls
 * @property {number} [timeoutMs] give up waiting after this (writes: then look for the rls tag, never re-send blind)
 */

/** @param {ClientOptions} opts */
export function createClient(opts) {
  if (!opts.token) throw new PipedriveError('no_token', 'No Pipedrive token');
  const routes = opts.routes ?? READ_ROUTES;
  const doFetch = opts.fetch ?? fetch;
  const gapMs = opts.gapMs ?? 0;
  let chain = Promise.resolve();
  const stats = { calls: 0, tokens: 0, daily_left: /** @type {number | null} */ (null) };

  /**
   * @param {string} method
   * @param {string} path e.g. /api/v2/deals
   * @param {{ query?: Record<string, string | number | boolean | undefined>, body?: unknown }} [o]
   */
  async function call(method, path, o = {}) {
    if (RETIRED_V1.test(path)) throw new PipedriveError('retired_route', `Refused: ${method} ${path} is a retired v1 route`);
    const route = routes.find((r) => r.method === method && r.path.test(path));
    if (!route) throw new PipedriveError('not_allowed', `Refused: ${method} ${path} is not on the allowlist`);
    // Check the floor before sending, so a write Pipedrive accepts is never reported as failed.
    if (opts.stopBelow != null && stats.daily_left != null && stats.daily_left < opts.stopBelow) {
      throw new PipedriveError('budget_floor', `Stopped: under ${opts.stopBelow} daily requests left`);
    }
    const url = new URL(path, BASE);
    for (const [k, v] of Object.entries(o.query ?? {})) if (v !== undefined) url.searchParams.set(k, String(v));
    const started = Date.now();
    /** @type {Response} */
    let res;
    try {
      res = await doFetch(url, {
        method,
        headers: { 'x-api-token': opts.token, accept: 'application/json', ...(o.body ? { 'content-type': 'application/json' } : {}) },
        body: o.body ? JSON.stringify(o.body) : undefined,
        // Never follow a redirect: fetch would carry x-api-token to whatever host it names
        // (Security pass, 14 Dec). Pipedrive's API answers in place.
        redirect: 'error',
        ...(opts.timeoutMs ? { signal: AbortSignal.timeout(opts.timeoutMs) } : {}),
      });
    } catch (e) {
      const name = /** @type {any} */ (e)?.name;
      // Sent or not, we can't tell: the caller decides how to find out.
      if (name === 'TimeoutError' || name === 'AbortError') throw new PipedriveError('timeout', `No answer on ${method} in time`);
      throw new PipedriveError('network', `Network error on ${method}`);
    }
    stats.calls += 1;
    stats.tokens += route.cost;
    const left = res.headers.get('x-daily-requests-left');
    // A value we can't read counts as none left: the write floor fails closed, never open.
    if (left != null) stats.daily_left = /^\d+$/.test(left.trim()) ? Number(left) : 0;
    log('pipedrive.call', { method, route: route.path.source.slice(1, 40), status: res.status, ms: Date.now() - started });

    const type = res.headers.get('content-type') ?? '';
    if (res.status === 403 && !type.includes('json')) throw new PipedriveError('cloudflare_403', 'Pipedrive blocked the request (Cloudflare). Wait 24 hours.', { status: 403 });
    if (res.status === 401) throw new PipedriveError('bad_token', 'Pipedrive did not accept the token', { status: 401 });
    if (res.status === 429) {
      const burst = res.headers.get('x-ratelimit-remaining') === '0';
      throw new PipedriveError(burst ? 'burst_429' : 'budget_429', burst ? 'Too many calls in a burst' : 'Daily API budget spent: stop until tomorrow', { status: 429 });
    }
    /** @type {any} */
    let json = null;
    try {
      json = type.includes('json') ? await res.json() : null;
    } catch (e) {
      // The headers came but the body didn't in time: sent or not, we can't tell.
      const name = /** @type {any} */ (e)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new PipedriveError('timeout', `No answer on ${method} in time`);
      json = null;
    }
    if (res.status === 403) throw new PipedriveError('forbidden', 'Pipedrive said no (permissions)', { status: 403 });
    if (!res.ok || !json || json.success === false) throw new PipedriveError('api_error', `Pipedrive ${res.status} on ${method} ${route.path.source.slice(1, 40)}`, { status: res.status });
    return json;
  }

  /** Calls run one at a time, in order. @type {typeof call} */
  const queued = (method, path, o) => {
    const p = chain.then(() => call(method, path, o));
    chain = p.then(() => (gapMs ? new Promise((r) => setTimeout(r, gapMs)) : undefined), () => undefined);
    return p;
  };

  return {
    stats,
    get: (/** @type {string} */ path, /** @type {Record<string, any>} */ query = {}) => queued('GET', path, { query }),
    post: (/** @type {string} */ path, /** @type {unknown} */ body) => queued('POST', path, { body }),
    patch: (/** @type {string} */ path, /** @type {unknown} */ body) => queued('PATCH', path, { body }),
    put: (/** @type {string} */ path, /** @type {unknown} */ body) => queued('PUT', path, { body }),
    del: (/** @type {string} */ path) => queued('DELETE', path, {}),
    /**
     * Every page of a v2 cursor list.
     * @param {string} path @param {Record<string, any>} [query]
     * @returns {AsyncGenerator<any[]>}
     */
    async *pagesV2(path, query = {}) {
      let cursor;
      do {
        const json = await queued('GET', path, { query: { limit: 500, ...query, cursor } });
        yield json.data ?? [];
        cursor = json.additional_data?.next_cursor ?? undefined;
      } while (cursor);
    },
    /**
     * Every page of a v1 offset list.
     * @param {string} path @param {Record<string, any>} [query]
     * @returns {AsyncGenerator<any[]>}
     */
    async *pagesV1(path, query = {}) {
      let start = 0;
      for (;;) {
        const json = await queued('GET', path, { query: { limit: 500, ...query, start } });
        yield json.data ?? [];
        const p = json.additional_data?.pagination;
        if (!p?.more_items_in_collection) break;
        start = p.next_start;
      }
    },
  };
}

/** @typedef {ReturnType<typeof createClient>} PipedriveClient */
