import { test } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/check-site-copy.js', import.meta.url));

test('heyife.io copy in docs/site passes the copy check', () => {
  const run = spawnSync(process.execPath, [script], { encoding: 'utf8' });
  assert.strictEqual(run.status, 0, run.stderr);
});
