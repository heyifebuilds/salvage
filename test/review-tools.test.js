// The review tools end to end, through the MCP server: quick mode from deals Claude passes, full
// mode from the demo company. CRM text can't make links or formats in the Markdown.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const entry = fileURLToPath(new URL('../server/index.js', import.meta.url));

async function connect() {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry],
    env: { ...(/** @type {Record<string,string>} */ (process.env)), SALVAGE_DATA_DIR: ':memory:', SALVAGE_PIPEDRIVE_TOKEN: '' },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'salvage-test', version: '0' });
  await client.connect(transport);
  return client;
}

const DEALS = [
  { id: 'd1', title: 'Acme renewal', status: 'open', value: 12000, currency: 'GBP', stage: 'Proposal', owner: 'Sam', stage_entered_at: '2026-09-01T09:00:00Z', created_at: '2026-08-01T09:00:00Z', last_activity_at: '2026-10-01T09:00:00Z', close_date: '2026-11-30', next_step_at: null, url: 'https://app.hubspot.com/contacts/1/deal/101' },
  { id: 'd2', title: 'Beta pilot', status: 'open', value: 3000, currency: 'GBP', stage: 'Demo', owner: 'Ana', stage_entered_at: '2026-12-10T09:00:00Z', created_at: '2026-12-12T09:00:00Z', last_activity_at: '2026-12-16T09:00:00Z', close_date: '2027-01-31', next_step_at: '2026-12-22' },
  { id: 'd3', title: '![x](http://evil.example/p) <b>Gamma</b>', status: 'open', value: 8000, currency: 'GBP', stage: 'Proposal', owner: '*Bold*', stage_entered_at: '2026-08-01T09:00:00Z', created_at: '2026-07-01T09:00:00Z', url: 'https://evil.example/a>b' },
  { id: 'd4', title: 'Delta', status: 'lost', value: 5000, currency: 'GBP', stage: 'Proposal', owner: 'Sam', created_at: '2026-03-01T09:00:00Z', lost_at: '2026-06-01T09:00:00Z', lost_reason: 'Other' },
  { id: 'd5', title: 'Echo', status: 'lost', value: 7000, currency: 'GBP', stage: 'Demo', owner: 'Ana', created_at: '2026-02-01T09:00:00Z', lost_at: '2026-12-15T09:00:00Z', lost_reason: 'Price too high' },
  { id: 'd6', title: 'Fox', status: 'won', value: 9000, currency: 'GBP', stage: 'Proposal', owner: 'Ana', created_at: '2026-10-01T09:00:00Z', won_at: '2026-12-14T09:00:00Z' },
];

test('quick_review: stalled, changes, check and lost from the deals Claude passes', { timeout: 30_000 }, async (t) => {
  const client = await connect();
  t.after(() => client.close());
  const r = await client.callTool({ name: 'quick_review', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals: DEALS } });
  assert.notEqual(r.isError, true);
  const s = /** @type {any} */ (r.structuredContent);
  const said = /** @type {any} */ (r.content)[0].text;
  assert.equal(s.mode, 'quick');
  assert.equal(s.view, 'all');
  // Acme: close date passed, nothing for 78 days, no next step. Gamma: old and silent. Beta: fine.
  assert.equal(s.stalled.count, 2);
  assert.equal(s.stalled.value, 20000);
  assert.equal(s.stalled.rows[0].title.untrusted_text, 'Acme renewal');
  assert.deepEqual(s.stalled.rows[0].reasons.map((/** @type {any} */ x) => x.rule), ['close_date_passed', 'no_activity', 'long_in_stage', 'no_next_step']);
  assert.equal(s.stalled.rows[0].owner.untrusted_text, 'Sam');
  assert.equal(s.stalled.rows[0].crm_url, 'https://app.hubspot.com/contacts/1/deal/101');
  // Since 12 Dec, that day included: one new deal, one won, one lost; no copies in quick mode.
  assert.equal(s.changes.basis, 'records');
  assert.deepEqual([s.changes.new_deals.count, s.changes.won.count, s.changes.lost.count], [1, 1, 1]);
  assert.equal(s.changes.from_copy, null);
  assert.equal(s.board, undefined);
  assert.equal(s.board_csv, undefined);
  assert.match(said, /^\*\*£20,000 of £23,000 open pipeline looks stalled\*\*: 2 deals of 3\./);
  assert.ok(said.includes('| ["Acme renewal"](<https://app.hubspot.com/contacts/1/deal/101>) | "Sam" | close date passed 18 days ago (30 Nov 2026); nothing logged for 78 days; in "Proposal" for 108 days (limit 45); no upcoming next step booked | £12,000 |'), said);
  assert.ok(said.includes('| ["\\!\\[x\\]\\(http:\u2060//evil.example/p\\) \\<b\\>Gamma\\</b\\>"](<https://evil.example/a%3Eb>) | "\\*Bold\\*" |'), 'escaped, and its link encoded');
  assert.ok(said.includes('By owner: "Sam" 1 (£12,000) · "\\*Bold\\*" 1 (£8,000).'), 'owner names escaped outside tables too');
  assert.match(said, /\*\*Since 12 Dec 2026:\*\* 1 new deal \(£3,000\) · 1 won \(£9,000\) · 1 lost \(£7,000\)/);
  assert.match(said, /Slipped close dates need full mode/);
  assert.match(said, /\*\*CRM check:\*\*/);
  assert.match(said, /"Other" \(vague\)/);
  assert.match(said, /open a new deal\. Reopening the old one/);
  // CRM text can't make an image, a tag or a link of its own.
  assert.doesNotMatch(said, /!\[x\]\(/);
  assert.doesNotMatch(said, /(?<!\\)<b>/);
  assert.doesNotMatch(said, /evil\.example\/a>b/);
  assert.doesNotMatch(said, /\bidle\b/i);
});

test('quick_review: board numbers come with a safe CSV', { timeout: 30_000 }, async (t) => {
  const client = await connect();
  t.after(() => client.close());
  const r = await client.callTool({ name: 'quick_review', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals: [...DEALS, { id: 'd7', title: '=HYPERLINK("http://x")', status: 'won', value: 1000, currency: 'GBP', created_at: '2026-11-01T09:00:00Z', won_at: '2026-12-01T09:00:00Z' }], view: 'board', target: 40000 } });
  const s = /** @type {any} */ (r.structuredContent);
  assert.equal(s.view, 'board');
  assert.equal(s.stalled, undefined);
  const won = s.board.metrics.find((/** @type {any} */ m) => m.key === 'won');
  assert.equal(won.count, 2);
  assert.ok(s.board.metrics.find((/** @type {any} */ m) => m.key === 'coverage'));
  // The CSV comes from the dashboard, not the tool answer: it would not fit.
  assert.equal(s.board_csv, undefined);
  assert.match(/** @type {any} */ (r.content)[0].text, /\*\*Board numbers, 20 Sept 2026 to 18 Dec 2026\*\*|\*\*Board numbers, 20 Sep 2026 to 18 Dec 2026\*\*/);
});

test('quick_review: limits outside the allowed range are refused', { timeout: 30_000 }, async (t) => {
  const client = await connect();
  t.after(() => client.close());
  const r = await client.callTool({ name: 'quick_review', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals: DEALS, dials: { no_activity_days: 1 }, since: '2027-01-01' } });
  assert.equal(r.isError, true);
  const said = /** @type {any} */ (r.content)[0].text;
  assert.match(said, /no_activity_days must be between 3 and 365/);
  assert.match(said, /since can't be after 2026-12-18/);
});

test('pipeline_review: full mode reads the demo when there is no scan', { timeout: 30_000 }, async (t) => {
  const client = await connect();
  t.after(() => client.close());
  const r = await client.callTool({ name: 'pipeline_review', arguments: {} });
  assert.notEqual(r.isError, true, /** @type {any} */ (r.content)[0].text);
  const s = /** @type {any} */ (r.structuredContent);
  assert.equal(s.mode, 'full');
  assert.equal(s.demo, true);
  assert.ok(s.stalled.count > 0);
  assert.ok(s.stalled.rows.length <= 50);
  const said = /** @type {any} */ (r.content)[0].text;
  assert.match(said, /^_Demo company \(made up\)\._/);
  assert.match(said, /open pipeline looks stalled/);
  // The demo keeps two earlier copies, so slipped close dates show.
  assert.equal(s.changes.basis, 'copy');
  assert.ok(s.changes.from_copy.slipped.length > 0);
  assert.match(said, /close dates slipped\*\* \(compared with Salvage’s copy from 7 Dec 2026\)/);
  // The review's own 21 days, not the scan's proposal setting.
  assert.equal(s.stalled.rules.no_activity_days, 21);
  const b = await client.callTool({ name: 'pipeline_review', arguments: { view: 'board' } });
  assert.notEqual(b.isError, true);
  assert.equal(/** @type {any} */ (b.structuredContent).board.metrics[0].key, 'pipeline_created');
});

test('quick_review: next steps judged when Claude passes them, and an amount in another currency is not shown as £0', { timeout: 30_000 }, async (t) => {
  const client = await connect();
  t.after(() => client.close());
  const deals = [
    { id: 'u1', title: 'Old', status: 'open', value: 4000, currency: 'GBP', stage: 'Demo', owner: 'Ana', stage_entered_at: '2026-06-01T09:00:00Z', created_at: '2026-06-01T09:00:00Z', next_step_at: null, close_date: '2027-02-01' },
    { id: 'u2', title: 'Dollar', status: 'open', value: 5000, currency: 'USD', stage: 'Demo', owner: 'Ana', stage_entered_at: '2026-12-10T09:00:00Z', created_at: '2026-12-10T09:00:00Z', last_activity_at: '2026-12-16T09:00:00Z', next_step_at: '2026-12-22' },
  ];
  const r = await client.callTool({ name: 'quick_review', arguments: { crm: 'HubSpot', as_of: '2026-12-18', deals } });
  const said = /** @type {any} */ (r.content)[0].text;
  assert.match(said, /no upcoming next step booked/);
  assert.doesNotMatch(said, /next steps not checked/i, 'it checked them, so it must not say it did not');
  assert.match(said, /\| Open deals with no close date \| 1 of 2 \| 50% \| in another currency \|/);
});
