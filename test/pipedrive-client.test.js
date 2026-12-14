// The Pipedrive client: allowlist, retired routes, failure codes, one call at a time, paging.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '../server/pipedrive/client.js';

/** @param {(url: URL, init: any) => Response} handler */
const client = (handler, extra = {}) => createClient({ token: 't', fetch: /** @type {any} */ (async (u, i) => handler(new URL(String(u)), i)), ...extra });
const json = (/** @type {any} */ b, status = 200, headers = {}) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json', ...headers } });

test('refuses routes off the allowlist and retired v1 routes', async () => {
  const c = client(() => json({ success: true, data: [] }));
  await assert.rejects(c.post('/api/v2/deals', {}), { code: 'not_allowed' });
  await assert.rejects(c.get('/api/v1/deals'), { code: 'retired_route' });
  await assert.rejects(c.get('/api/v1/persons'), { code: 'retired_route' });
  await assert.rejects(c.get('/api/v1/deals/12/mailMessages'), { code: 'retired_route' });
});

test('sends the token in a header, never the URL', async () => {
  /** @type {any} */ let seen;
  const c = client((u, i) => { seen = { u, i }; return json({ success: true, data: [] }); });
  await c.get('/api/v2/deals');
  assert.equal(seen.i.headers['x-api-token'], 't');
  assert.equal(seen.u.searchParams.has('api_token'), false);
});

test('tells the failures apart', async () => {
  const cases = [
    [new Response('<html>blocked</html>', { status: 403, headers: { 'content-type': 'text/html' } }), 'cloudflare_403'],
    [json({ success: false }, 403), 'forbidden'],
    [json({ success: false }, 401), 'bad_token'],
    [json({ success: false }, 429, { 'x-ratelimit-remaining': '0' }), 'burst_429'],
    [json({ success: false }, 429), 'budget_429'],
    [json({ success: false }, 500), 'api_error'],
  ];
  for (const [res, code] of cases) {
    await assert.rejects(client(() => /** @type {Response} */ (res)).get('/api/v2/deals'), { code });
  }
});

test('under the daily floor: the call that crossed it returns, the next one is never sent', async () => {
  let sent = 0;
  const c = client(() => { sent++; return json({ success: true, data: [1] }, 200, { 'x-daily-requests-left': '40' }); }, { stopBelow: 50 });
  assert.deepEqual((await c.get('/api/v2/deals')).data, [1]);
  await assert.rejects(c.get('/api/v2/deals'), { code: 'budget_floor' });
  assert.equal(sent, 1);
});

test('one call at a time, and v2 cursor paging follows next_cursor', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const c = client((u) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const cursor = u.searchParams.get('cursor');
    const res = json({ success: true, data: [cursor ?? 'first'], additional_data: { next_cursor: cursor === null ? 'p2' : cursor === 'p2' ? 'p3' : null } });
    return new Promise((r) => setTimeout(() => { inFlight--; r(res); }, 5));
  });
  const pages = [];
  for await (const p of c.pagesV2('/api/v2/deals')) pages.push(...p);
  await Promise.all([c.get('/api/v2/persons'), c.get('/api/v2/organizations'), c.get('/api/v2/stages')]);
  assert.deepEqual(pages, ['first', 'p2', 'p3']);
  assert.equal(maxInFlight, 1);
  assert.equal(c.stats.tokens, 30 + 10 + 10 + 5);
});
