// The write client. It knows 4 calls and nothing else (Spec: Write-back safety, 14 Dec: tasks only,
// never notes): create a task, read one task, list a deal's tasks to look for our tag after a
// timeout, and delete a task the ledger shows we made. Anything else throws before the network.
// One call at a time, at least 250 ms apart; stops when x-daily-requests-left reads under 50.

import { createClient, PipedriveError } from '../pipedrive/client.js';

export const WRITE_ROUTES = [
  { method: 'POST', path: /^\/api\/v2\/activities$/, cost: 5 },
  { method: 'GET', path: /^\/api\/v2\/activities\/\d+$/, cost: 1 },
  { method: 'GET', path: /^\/api\/v2\/activities$/, cost: 10 },
  { method: 'DELETE', path: /^\/api\/v2\/activities\/\d+$/, cost: 3 },
];

/**
 * @param {{ token: string, fetch?: typeof fetch, gapMs?: number, timeoutMs?: number, dailyLeft?: number | null, today?: () => string, madeByUs: (activityId: number) => boolean }} o
 */
export function createWriteClient(o) {
  const client = createClient({ token: o.token, fetch: o.fetch, routes: WRITE_ROUTES, gapMs: o.gapMs ?? 250, stopBelow: 50, timeoutMs: o.timeoutMs ?? 20_000 });
  // The floor is per UTC day: a low count from yesterday must not block today.
  let leftDay = o.dailyLeft != null ? (o.today ?? (() => new Date().toISOString()))().slice(0, 10) : null;
  if (o.dailyLeft != null) client.stats.daily_left = o.dailyLeft;
  const today = () => (o.today ?? (() => new Date().toISOString()))().slice(0, 10);
  /** @template T @param {() => Promise<T>} fn */
  const fresh = async (fn) => {
    if (leftDay !== today()) client.stats.daily_left = null;
    try {
      return await fn();
    } finally {
      if (client.stats.daily_left != null) leftDay = today();
    }
  };
  return {
    stats: client.stats,
    /** @param {Record<string, unknown>} body */
    createTask: (body) => fresh(() => client.post('/api/v2/activities', body)),
    /** @param {number} id */
    getTask: (id) => fresh(() => client.get(`/api/v2/activities/${Number(id)}`)),
    /** Tasks on a deal changed since a time: to find our tag after a timeout. @param {number} dealId @param {string} since */
    /** @param {number} dealId @param {string} since @param {string} [cursor] */
    tasksOnDeal: (dealId, since, cursor) => fresh(() => client.get('/api/v2/activities', { deal_id: Number(dealId), updated_since: since, limit: 100, cursor })),
    /** @param {number} id */
    deleteTask: (id) => {
      if (!o.madeByUs(Number(id))) return Promise.reject(new PipedriveError('not_ours', 'Refused: the ledger has no record of Salvage making this task'));
      return fresh(() => client.del(`/api/v2/activities/${Number(id)}`));
    },
  };
}

/** @typedef {ReturnType<typeof createWriteClient>} WriteClient */
