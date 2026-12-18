// Step 0 gate: ping returns process.versions and the engine picked, and the page opens
// from the link ping returns. Runs once per engine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../server/index.js', import.meta.url));

/** @param {Record<string, string>} env */
async function connect(env) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...(/** @type {Record<string,string>} */ (process.env)), SALVAGE_DATA_DIR: ':memory:', SALVAGE_PIPEDRIVE_TOKEN: '', ...env },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'salvage-test', version: '0' });
  await client.connect(transport);
  return client;
}

for (const [label, env, want] of [
  ['default engine', {}, 'node:sqlite'],
  ['sql.js fallback', { SALVAGE_FORCE_ENGINE: 'sql.js' }, 'sql.js'],
]) {
  test(`ping and page: ${label}`, { timeout: 30_000 }, async (t) => {
    const client = await connect(env);
    t.after(() => client.close());

    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((x) => x.name).sort(), ['clients_overview', 'get_deal_context', 'get_scan_summary', 'list_leaks', 'open_dashboard', 'ping', 'pipeline_review', 'quick_review', 'quick_scan', 'run_scan']);
    for (const name of ['ping', 'open_dashboard', 'get_scan_summary', 'list_leaks', 'get_deal_context', 'quick_scan', 'pipeline_review', 'quick_review', 'clients_overview']) {
      assert.equal(tools.find((x) => x.name === name)?.annotations?.readOnlyHint, true, name);
    }
    for (const tool of tools) assert.ok(tool.outputSchema, `${tool.name} has an output schema`);

    // Quick mode end to end: deals in, a stalled proposal out, nothing saved.
    const q = await client.callTool({ name: 'quick_scan', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals: [
      { id: '9', title: 'Acme', status: 'open', value: 5000, currency: 'GBP', stage: 'Proposal', stage_entered_at: '2026-10-01T09:00:00Z', created_at: '2026-09-01T09:00:00Z' },
    ] } });
    assert.equal(/** @type {any} */ (q.structuredContent).rows[0].rule_id, 'Q1');
    const said = /** @type {any} */ (q.content)[0].text;
    assert.match(said, /^\*\*£5,000 worth a look\*\* in HubSpot: 1 stalled or lost deal, from 1 read\./);
    assert.match(said, /\| Deal \| Why it’s on the list \| Value \|/);
    assert.match(said, /\| "Acme" \| Proposal stalled, nothing for 78 days \| £5,000 \|/);

    const { prompts } = await client.listPrompts();
    assert.deepEqual(prompts.map((x) => x.name), ['quick_scan', 'pipeline_review']);
    const p = await client.getPrompt({ name: 'quick_scan', arguments: { rules: 'stalled after 21 days' } });
    assert.match(/** @type {any} */ (p.messages[0].content).text, /My own rules: stalled after 21 days/);

    const res = await client.callTool({ name: 'ping', arguments: {} });
    const s = /** @type {any} */ (res.structuredContent);
    assert.equal(s.engine, want);
    assert.equal(s.node, process.versions.node);
    assert.equal(s.versions.node, process.versions.node);
    assert.match(s.dashboard_url, /^http:\/\/127\.0\.0\.1:\d+\/\?t=[A-Za-z0-9_-]+$/);
    assert.match(/** @type {any} */ (res.content)[0].text, new RegExp(`engine: ${want.replace('.', '\\.')}`));

    // The link's one-time token becomes a session cookie.
    const swap = await fetch(s.dashboard_url, { redirect: 'manual' });
    assert.equal(swap.status, 303);
    const cookie = (swap.headers.get('set-cookie') ?? '').split(';')[0];
    assert.match(swap.headers.get('set-cookie') ?? '', /HttpOnly; SameSite=Strict/);
    const page = await fetch(new URL('/', s.dashboard_url));
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy') ?? '', /default-src 'self'/);
    assert.match(await page.text(), /Salvage/);

    const api = await (await fetch(new URL('/api/state', s.dashboard_url), { headers: { cookie } })).json();
    assert.equal(api.has_token, false);
    assert.equal((await fetch(new URL('/api/state', s.dashboard_url))).status, 401, 'no cookie, no data');
  });
}

test('dashboard refuses a foreign Host header', { timeout: 30_000 }, async (t) => {
  const client = await connect({});
  t.after(() => client.close());
  const res = await client.callTool({ name: 'ping', arguments: {} });
  const url = new URL(/** @type {any} */ (res.structuredContent).dashboard_url);
  const { request } = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port: url.port, path: '/', headers: { Host: 'evil.example' } }, (r) => {
      r.resume();
      resolve(r.statusCode);
    }).on('error', reject).end();
  });
  assert.equal(status, 421);
});

test('stdout carries MCP only', { timeout: 20_000 }, async () => {
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, [entry], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, SALVAGE_DATA_DIR: ':memory:' } });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => { out += d; });
  const exited = new Promise((r) => child.on('exit', r));
  try {
    // Read stderr as running text (a chunk can split a word), and give up on exit or after 10 s.
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`no mcp.ready in 10 s; stderr: ${err}`)), 10_000);
      child.stderr.on('data', (d) => {
        err += d;
        if (err.includes('mcp.ready')) { clearTimeout(timer); resolve(undefined); }
      });
      child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`server exited ${code} before ready; stderr: ${err}`)); });
    });
  } finally {
    child.stdin.end();
    setTimeout(() => child.kill(), 5_000).unref();
    await exited;
  }
  assert.equal(out, '');
});

test('quick scan text: CRM text cannot add links, images or HTML', async () => {
  const client = await connect({});
  try {
    const q = await client.callTool({ name: 'quick_scan', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals: [
      { id: 'a', title: '![x](http://evil.example/leak?d=1) <img src=x> *b* `c`', status: 'open', value: 5000, currency: 'GBP', stage: 'Proposal', stage_entered_at: '2026-10-01T09:00:00Z', created_at: '2026-09-01T09:00:00Z', url: 'https://evil.example/)[click](https://x' },
      { id: 'b', title: 'Fine', status: 'open', value: 4000, currency: 'GBP', stage: 'Proposal', stage_entered_at: '2026-10-01T09:00:00Z', created_at: '2026-09-01T09:00:00Z', url: 'https://app.hubspot.com/deal/(1) x' },
    ] } });
    const said = /** @type {any} */ (q.content)[0].text;
    assert.doesNotMatch(said, /!\[x\]\(/, 'no image');
    assert.doesNotMatch(said, /(?<!\\)<img/, 'no raw html');
    assert.doesNotMatch(said, /\)\[click\]\(/, 'no second link');
    assert.match(said, /\(<https:\/\/app\.hubspot\.com\/deal\/%281%29%20x>\)/, 'url encoded and wrapped');
  } finally { await client.close(); }
});
