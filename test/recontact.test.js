// Re-contact guards (v2, Spec: How the app enforces it; Drafts: footer by rule; legal research, 14 Dec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftFooter, mentionsUs, contactCountry, countryWarning, soleTraderReason, customerAge, OPT_OUT } from '../server/queue/recontact.js';
import { defaultSettings, checkSettings, FREE_EMAIL_DOMAINS } from '../server/settings/schema.js';

test('footer by rule: Q1 and F1 get the live line, the rest the founder\'s footer; every line covers all marketing', () => {
  for (const rule of ['Q1', 'F1']) assert.equal(draftFooter({ rule, rep: 'Sam', company: 'Acme', footer: 'custom', us: false }).footer, `Sam, Acme\n${OPT_OUT.live}`);
  assert.equal(OPT_OUT.live, "If the timing's not right, just say and I won't email you about this again or anything else.");
  for (const rule of ['L1', 'L2', 'L3', 'C1']) assert.equal(draftFooter({ rule, rep: 'Sam', company: 'Acme', footer: '', us: false }).footer, `Sam, Acme\n${OPT_OUT.revival}`);
  assert.equal(draftFooter({ rule: 'L1', rep: 'Sam', company: 'Acme', footer: 'Reply stop.', us: false }).footer, 'Sam, Acme\nReply stop.');
  const us = draftFooter({ rule: 'L2', rep: 'Sam', company: 'Acme', footer: null, us: true, postal: '1 High St' });
  assert.deepEqual(us.blocked, []);
  assert.equal(us.footer, `Sam, Acme\n${OPT_OUT.revival}\n1 High St\nThis is a sales email from Acme.`);
  assert.match(draftFooter({ rule: 'Q1', rep: 'Sam', company: 'Acme', us: true, postal: '' }).blocked.join(' '), /Add your postal address in Settings to send this to a US contact\./);
  assert.match(draftFooter({ rule: 'Q1', rep: 'Sam', company: ' ', us: false }).blocked.join(' '), /company name/);
});

test('drafts never mention Salvage or heyife', () => {
  for (const t of ['Found by Salvage', 'see heyife.io', 'HEYIFE', 'salvaged']) assert.equal(mentionsUs(t), true, t);
  assert.equal(mentionsUs('Hi Jo, checking in.'), false);
});

test('country: person field first, then org, then the email domain; amber for DE, AT, PL, HU, CH, grey for the rest of the EU', () => {
  assert.deepEqual(contactCountry({ person: 'Germany', org: 'United States', emails: ['a@b.fr'] }), { code: 'DE', from: 'person' });
  assert.deepEqual(contactCountry({ person: null, org: 'Österreich', emails: ['a@b.fr'] }), { code: 'AT', from: 'org' });
  assert.deepEqual(contactCountry({ emails: ['a@firma.pl'] }), { code: 'PL', from: 'domain' });
  assert.equal(contactCountry({ emails: ['a@b.com'] }), null);
  assert.equal(contactCountry({ person: 'United Kingdom', emails: ['a@b.de'] })?.code, 'GB', 'a .de domain is only a fallback');
  for (const c of ['DE', 'AT', 'PL', 'HU', 'CH']) assert.equal(countryWarning(c)?.level, 'amber', c);
  assert.equal(countryWarning('CH')?.text, 'Consent rules are stricter in this country. Check before sending.');
  for (const c of ['IT', 'DK', 'FR', 'IE']) assert.deepEqual(countryWarning(c), { level: 'grey', text: 'Check local rules for email to this country.' }, c);
  for (const c of ['GB', 'US', null]) assert.equal(countryWarning(c), null);
});

test('sole traders: no company word in the org name, no org, or a webmail address is held', () => {
  const free = FREE_EMAIL_DOMAINS;
  for (const n of ['Acme Ltd', 'Acme Limited', 'Smith & Jones LLP', 'Big Co PLC', 'Acme Inc.', 'Muster GmbH', 'Acme Holdings']) assert.equal(soleTraderReason({ orgName: n, emails: ['a@acme.com'], freeDomains: free }), null, n);
  assert.equal(soleTraderReason({ orgName: 'Jo Bloggs Design', emails: ['jo@bloggs.design'], freeDomains: free }), 'no_company_word');
  assert.equal(soleTraderReason({ orgName: null, emails: ['jo@bloggs.design'], freeDomains: free }), 'no_org');
  assert.equal(soleTraderReason({ orgName: 'Acme Ltd', emails: ['jo@gmail.com'], freeDomains: free }), 'webmail');
  assert.equal(soleTraderReason({ orgName: 'Ltdesign', emails: [], freeDomains: free }), 'no_company_word', 'a word, not a substring');
});

test('ex-customer age: blank by default, shows when they last paid; set, older ones are not proposed', () => {
  assert.equal(defaultSettings().recontact?.max_customer_age_months, null);
  assert.deepEqual(customerAge({ endedOn: '2025-01-10', asOf: '2026-12-14', maxMonths: null, when: '10 Jan 2025' }), { tooOld: false, line: 'Last paid 10 Jan 2025. You can set how long ago is too long in Settings.' });
  assert.equal(customerAge({ endedOn: '2025-01-10', asOf: '2026-12-14', maxMonths: 18, when: 'x' }).tooOld, true);
  assert.equal(customerAge({ endedOn: '2025-12-20', asOf: '2026-12-14', maxMonths: 12, when: 'x' }).tooOld, false);
  const s = defaultSettings();
  assert.deepEqual(checkSettings({ ...s, recontact: { ...s.recontact, max_customer_age_months: 24 } }), []);
  assert.match(checkSettings({ ...s, recontact: { ...s.recontact, max_customer_age_months: 0 } }).join(), /max_customer_age_months/);
  assert.match(checkSettings({ ...s, recontact: { ...s.recontact, footer: ' ' } }).join(), /recontact.footer/);
});
