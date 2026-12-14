// Rule fixtures: each fixture's expected-findings file must match exactly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFixture } from './helpers.js';
import { buildContext } from '../server/rules/context.js';
import { q1 } from '../server/rules/q1.js';
import { l1 } from '../server/rules/l1.js';
import { l2 } from '../server/rules/l2.js';
import { l3 } from '../server/rules/l3.js';

const CASES = [['q1', q1], ['q1-fallback', q1], ['l1', l1], ['l2', l2], ['l3', l3]];

for (const [name, rule] of CASES) {
  test(`fixture ${name}`, () => {
    const fx = loadFixture(/** @type {string} */ (name));
    const ctx = buildContext(fx.crm, fx.settings, fx.as_of);
    const got = /** @type {any} */ (rule)(ctx);
    assert.deepEqual(got.findings.map((/** @type {any} */ f) => f.deal_id), fx.expected.findings.map((/** @type {any} */ f) => f.deal_id), 'which deals fire');
    for (const want of fx.expected.findings) {
      const f = got.findings.find((/** @type {any} */ x) => x.deal_id === want.deal_id);
      assert.equal(f.rule_id, want.rule_id);
      for (const [k, v] of Object.entries(want)) {
        if (k === 'deal_id' || k === 'rule_id') continue;
        const actual = k === 'confidence' || k === 'label' ? f[k] : k === 'quote' ? f.quote?.untrusted_text : f.numbers[k];
        assert.equal(actual, v, `deal ${want.deal_id} ${k}`);
      }
    }
    assert.deepEqual(got.skipped, fx.expected.skipped);
  });
}

test('app marker: only the exact rls tag is the app\'s own, not a subject that looks like ours', async () => {
  const { buildContext } = await import('../server/rules/context.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const { deal, activity } = await import('./helpers.js');
  const settings = { ...defaultSettings(), stages: { proposal: [4] } };
  const base = { stage_id: 4, stage_change_time: '2026-11-01T10:00:00Z' };
  const crm = {
    deals: [1, 2, 3, 4].map((id) => deal({ id, ...base })),
    activities: [
      activity({ id: 1, deal_id: 1, subject: 'Salvage options review', marked_as_done_time: '2026-11-05T10:00:00Z' }),
      activity({ id: 2, deal_id: 2, subject: 'Call', note: 'see urls: abc', marked_as_done_time: '2026-11-05T10:00:00Z' }),
      activity({ id: 3, deal_id: 3, subject: 'Salvage: follow up', marked_as_done_time: '2026-11-05T10:00:00Z' }),
      activity({ id: 4, deal_id: 4, subject: 'Follow up', note: 'Why now... rls:a12', marked_as_done_time: '2026-11-05T10:00:00Z' }),
    ],
    notes: [], people: [], orgs: [],
  };
  const fired = q1(buildContext(crm, settings, '2026-12-14')).findings.map((f) => f.deal_id);
  assert.deepEqual(fired, [4], 'real touches stop Q1, even one typed as "Salvage: ..."; the app\'s tagged tasks do not');
});

test('an archived open deal is not live: no Q1 and no skip for its org', async () => {
  const { deal } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const settings = { ...defaultSettings(), stages: { proposal: [4] }, lost_reasons: { map: { Timing: 'timing' } } };
  const crm = {
    deals: [
      deal({ id: 1, org_id: 50, stage_id: 4, stage_change_time: '2026-11-01T10:00:00Z', is_archived: true }),
      deal({ id: 2, org_id: 50, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z', is_archived: true }),
    ],
    activities: [], notes: [], people: [], orgs: [],
  };
  const ctx = buildContext(crm, settings, '2026-12-14');
  assert.deepEqual(q1(ctx).findings, []);
  assert.deepEqual(l1(ctx).findings.map((f) => f.deal_id), [2]);
});

test('an opt-out on a person holds all their deals; unsubscribed people are do-not-contact', async () => {
  const { deal, note } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const settings = { ...defaultSettings(), lost_reasons: { map: { Timing: 'timing', 'No SSO': 'feature' } }, features: [{ name: 'SSO', aliases: ['sso'], shipped_on: '2026-06-10' }] };
  const lost = { status: 'lost', lost_time: '2026-06-01T10:00:00Z' };
  const crm = {
    deals: [
      deal({ id: 1, person_id: 50, org_id: 1, lost_reason: 'Timing', ...lost }),
      deal({ id: 2, person_id: 50, org_id: 2, lost_reason: 'No SSO', ...lost, lost_time: '2026-03-01T10:00:00Z' }),
      deal({ id: 3, person_id: 60, org_id: 3, lost_reason: 'Timing', ...lost }),
      deal({ id: 4, person_id: 70, org_id: 4, lost_reason: 'Timing', ...lost }),
    ],
    notes: [note({ id: 1, deal_id: 1, person_id: 50, content: 'Please remove me from your list.', add_time: '2026-06-02T10:00:00Z' }),
      note({ id: 2, deal_id: null, person_id: 60, content: 'Asked us to stop emailing.', add_time: '2026-06-02T10:00:00Z' })],
    activities: [],
    people: [{ id: 50, org_id: 1, emails: [], label_ids: [] }, { id: 60, org_id: 3, emails: [], label_ids: [] }, { id: 70, org_id: 4, emails: [], label_ids: [], marketing_status: 'unsubscribed' }],
    orgs: [1, 2, 3, 4].map((id) => ({ id, label_ids: [] })),
  };
  const ctx = buildContext(crm, settings, '2026-12-14');
  assert.deepEqual(l1(ctx).skipped, [{ rule_id: 'L1', deal_id: 1, reason: 'opt_out_hold' }, { rule_id: 'L1', deal_id: 3, reason: 'opt_out_hold' }, { rule_id: 'L1', deal_id: 4, reason: 'do_not_contact' }]);
  assert.deepEqual(l2(ctx).skipped, [{ rule_id: 'L2', deal_id: 2, reason: 'opt_out_hold' }]);
});

test('opt-out written with HTML entities is still caught', async () => {
  const { stripHtml } = await import('../server/util/text.js');
  assert.equal(stripHtml('<p>Please don&rsquo;t contact us &#8211; ever</p>'), "Please don't contact us – ever");
  assert.equal(stripHtml('don&#x2019;t contact'), "don't contact");
  const { deal, note } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const crm = {
    deals: [deal({ id: 1, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z' })],
    notes: [note({ id: 1, deal_id: 1, content: '<p>Please don&rsquo;t contact us again</p>', add_time: '2026-06-02T10:00:00Z' })],
    activities: [], people: [], orgs: [],
  };
  const ctx = buildContext(crm, { ...defaultSettings(), lost_reasons: { map: { Timing: 'timing' } } }, '2026-12-14');
  assert.deepEqual(l1(ctx).skipped, [{ rule_id: 'L1', deal_id: 1, reason: 'opt_out_hold' }]);
});

test('a lost deal with no org is skipped when its email domain has an open deal', async () => {
  const { deal } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const crm = {
    deals: [
      deal({ id: 1, org_id: null, person_id: 10, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z' }),
      deal({ id: 2, org_id: 5, person_id: 11, status: 'open', stage_id: 1 }),
      deal({ id: 3, org_id: null, person_id: 12, status: 'lost', lost_reason: 'Timing', lost_time: '2026-06-01T10:00:00Z' }),
    ],
    people: [
      { id: 10, org_id: null, emails: ['bob@acme.example'], label_ids: [] },
      { id: 11, org_id: 5, emails: ['alice@acme.example'], label_ids: [] },
      { id: 12, org_id: null, emails: ['carol@gmail.com'], label_ids: [] },
    ],
    orgs: [{ id: 5, label_ids: [] }], notes: [], activities: [],
  };
  const ctx = buildContext(crm, { ...defaultSettings(), lost_reasons: { map: { Timing: 'timing' } } }, '2026-12-14');
  const r = l1(ctx);
  assert.deepEqual(r.skipped, [{ rule_id: 'L1', deal_id: 1, reason: 'deal_open_on_domain' }]);
  assert.deepEqual(r.findings.map((f) => f.deal_id), [3], 'free email domains never match');
});

test('L3: a note or an email after the revisit date is a touch', async () => {
  const { deal, note } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const lost = { status: 'lost', lost_reason: 'Went quiet', lost_time: '2026-05-01T10:00:00Z' };
  const crm = {
    deals: [deal({ id: 1, ...lost }), deal({ id: 2, ...lost }), deal({ id: 3, ...lost, last_outgoing_mail_time: '2026-10-10T10:00:00Z' })],
    notes: [
      note({ id: 1, deal_id: 1, content: 'Come back in October.', add_time: '2026-05-20T10:00:00Z' }),
      note({ id: 2, deal_id: 2, content: 'Come back in October.', add_time: '2026-05-20T10:00:00Z' }),
      note({ id: 3, deal_id: 2, content: 'Spoke to them, not ready.', add_time: '2026-11-03T10:00:00Z' }),
      note({ id: 4, deal_id: 3, content: 'Come back in October.', add_time: '2026-05-20T10:00:00Z' }),
    ],
    activities: [], people: [], orgs: [],
  };
  const ctx = buildContext(crm, { ...defaultSettings(), lost_reasons: { map: { 'Went quiet': 'no_decision' } } }, '2026-12-14');
  assert.deepEqual(l3(ctx).findings.map((f) => f.deal_id), [1]);
});

test('opt-out phrases catch common forms', async () => {
  const { OPT_OUT_PHRASES } = await import('../server/rules/context.js');
  const { tokens, containsPhrase } = await import('../server/util/text.js');
  const hit = (/** @type {string} */ t) => OPT_OUT_PHRASES.some((p) => containsPhrase(tokens(t), tokens(p)));
  for (const t of ['Contact unsubscribed from our emails', 'Asked to be removed from the list', 'Please stop email', 'They opted out', 'Take us off your list']) assert.ok(hit(t), t);
  for (const t of ['Removed the old pricing', 'Stop by the office', 'Contact them in May']) assert.ok(!hit(t), t);
});

test('a feature whose every alias is one generic word gets a setup warning', async () => {
  const { featureWarnings } = await import('../server/changelog/match.js');
  const w = featureWarnings([
    { name: 'API', aliases: ['integration'], shipped_on: '2026-06-01' },
    { name: 'Salesforce sync', aliases: ['sync'], shipped_on: '2026-06-01' },
    { name: 'SSO', aliases: [], shipped_on: '2026-06-01' },
  ]);
  assert.deepEqual(w, [{ feature: 'API', code: 'generic_aliases_only', words: ['api', 'integration'] }]);
});

test('L3: a later note that pushes the date out replaces the earlier one', async () => {
  const { deal, note } = await import('./helpers.js');
  const { defaultSettings } = await import('../server/settings/schema.js');
  const settings = { ...defaultSettings(), lost_reasons: { map: { Timing: 'timing' } } };
  const lost = { status: 'lost', lost_reason: 'Timing', lost_time: '2026-01-10T10:00:00Z' };
  const crm = {
    deals: [deal({ id: 1, org_id: 1, ...lost }), deal({ id: 2, org_id: 2, ...lost })],
    notes: [
      note({ id: 1, deal_id: 1, content: 'Come back in March 2026.', add_time: '2026-01-10T10:00:00Z' }),
      note({ id: 2, deal_id: 1, content: 'They want us to come back in September 2027 instead.', add_time: '2026-01-20T10:00:00Z' }),
      note({ id: 3, deal_id: 2, content: 'Come back in March 2026.', add_time: '2026-01-10T10:00:00Z' }),
    ],
    activities: [], people: [], orgs: [],
  };
  assert.deepEqual(l3(buildContext(crm, settings, '2026-12-14')).findings.map((f) => f.deal_id), [2]);
});

test('emailDomain reads "Name <a@b.com>" forms', async () => {
  const { emailDomain } = await import('../server/util/text.js');
  assert.equal(emailDomain('Ann Lee <ann@Acme.co.uk>'), 'acme.co.uk');
  assert.equal(emailDomain('ann@acme.co.uk'), 'acme.co.uk');
  assert.equal(emailDomain('not an email'), '');
});
