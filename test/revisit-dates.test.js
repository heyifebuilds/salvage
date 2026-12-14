// L3 fixtures: 20 date phrases. "after Easter" and numeric dates fail safe as no date.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findRevisits } from '../server/rules/revisit-dates.js';

const ANCHOR = '2026-05-20';

/** [text, expected date or null, kind] */
const CASES = [
  ['They asked us to come back in March 2027.', '2027-03-01', 'explicit'],
  ['Come back on 4 March 2027 please.', '2027-03-04', 'explicit'],
  ['Revisit on March 4, 2027.', '2027-03-04', 'explicit'],
  ['They asked us to come back in March 2026.', null, 'explicit'],
  ['Come back on 4 March 2026 please.', null, 'explicit'],
  ['Revisit mid-March 2027.', '2027-03-15', 'explicit'],
  ['Circle back end-of-June.', '2026-06-30', 'explicit'],
  ['Check back late-October.', '2026-10-20', 'explicit'],
  ['Follow up 4th of March 2027.', '2027-03-04', 'explicit'],
  ['Come back in October.', '2026-10-01', 'explicit'],
  ['Come back in May.', '2027-05-01', 'explicit'],
  ['Circle back early September.', '2026-09-01', 'explicit'],
  ['Check back mid July.', '2026-07-15', 'explicit'],
  ['Get back to them end of June 2026.', '2026-06-30', 'explicit'],
  ['Revisit 2026-11-02.', '2026-11-02', 'explicit'],
  ['Asked us to come back next quarter.', '2026-07-01', 'relative'],
  ['Come back next month.', '2026-06-01', 'relative'],
  ['Try again next year.', '2027-01-01', 'relative'],
  ['Reach out in 3 months.', '2026-08-20', 'relative'],
  ['Come back in six weeks.', '2026-07-01', 'relative'],
  ['Revisit in Q4.', '2026-10-01', 'relative'],
  ['Come back after Easter.', null],
  ['Come back on 03/04/2026.', null],
  ['Come back in a few months.', null],
  ['They may come back to us at some point.', null],
  ['Come back on 31 April 2026.', null],
  ['Revisit on February 30, 2027.', null],
  ['Come back 31 April.', null],
  ['Revisit after March.', '2027-04-01', 'explicit'],
  ['Revisit after December.', '2026-01-01'.replace('2026', '2027'), 'explicit'],
];

for (const [text, want, kind] of CASES) {
  test(`revisit: ${text}`, () => {
    const got = findRevisits(/** @type {string} */ (text), ANCHOR);
    if (want === null) assert.deepEqual(got, []);
    else {
      assert.equal(got.length, 1);
      assert.equal(got[0].date, want);
      assert.equal(got[0].kind, kind);
      assert.equal(got[0].quote, text);
    }
  });
}

test('a date with no revisit cue is not a revisit', () => {
  assert.deepEqual(findRevisits('Budget approved in March 2026.', ANCHOR), []);
});

test('only the sentence with the cue counts', () => {
  const got = findRevisits('Lost to timing. Come back in October. Thanks.', ANCHOR);
  assert.deepEqual(got.map((r) => r.date), ['2026-10-01']);
});

test('"after March 2027" means from 1 April, like "after March"', () => {
  assert.equal(findRevisits('Come back after March 2027.', ANCHOR)[0].date, '2027-04-01');
});

test('a part of the anchor\'s own month still ahead stays in this year', () => {
  assert.equal(findRevisits('Come back at the end of March.', '2026-03-05')[0].date, '2026-03-31');
  assert.equal(findRevisits('Revisit late March.', '2026-03-05')[0].date, '2026-03-20');
  assert.equal(findRevisits('Revisit early March.', '2026-03-05')[0].date, '2027-03-01');
  assert.equal(findRevisits('Come back in March.', '2026-03-05')[0].date, '2027-03-01');
});
