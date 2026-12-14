import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultSettings, checkSettings } from '../server/settings/schema.js';

test('defaults pass Sift', () => assert.deepEqual(checkSettings(defaultSettings()), []));

test('quiet_days 2 or 91 is refused with the reason', () => {
  for (const q of [2, 91]) {
    const s = defaultSettings();
    s.thresholds.quiet_days = q;
    assert.match(checkSettings(s)[0], /quiet_days must be a whole number from 3 to 90/);
  }
});

test('a stage id not in the CRM is refused', () => {
  const s = defaultSettings();
  s.stages.proposal = [99];
  assert.deepEqual(checkSettings(s, { stageIds: [1, 2, 3] }), ['stage 99 is not in the CRM']);
});

test('an unknown lost-reason group is refused', () => {
  const s = defaultSettings();
  s.lost_reasons.map = { Timing: 'later' };
  assert.match(checkSettings(s)[0], /unknown group/);
});
