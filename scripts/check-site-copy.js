#!/usr/bin/env node
// Checks the heyife.io copy in docs/site/ against the house rules.
// Usage: node scripts/check-site-copy.js [--write-renders DIR]
// Exits 1 on any problem. No network, no dependencies.

import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const siteDir = join(root, 'docs/site');
// The plan lives in the private salvage-internal repo, checked out next to this one.
const sources = [join(root, 'docs/spec.md'), join(root, '../salvage-internal/plan.md')]
  .filter((f) => existsSync(f))
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');
const renderDir = process.argv[2] === '--write-renders' ? process.argv[3] : null;

const files = readdirSync(siteDir).filter((f) => f.endsWith('.md') && f !== 'README.md');
/** @type {string[]} */
const problems = [];

/** Keep one release's text: drop the other's marked blocks, then the markers. */
function render(text, keep) {
  const drop = keep === 'v2' ? 'm1' : 'v2';
  return text
    .replace(new RegExp(`<!-- ${drop} -->[\\s\\S]*?<!-- /${drop} -->`, 'g'), '')
    .replace(/<!-- \/?(v2|m1) -->/g, '')
    .replace(/<!--[\s\S]*?-->/g, '');
}

for (const file of files) {
  const text = readFileSync(join(siteDir, file), 'utf8');
  const where = (i) => `${file}:${i}`;

  for (const tag of ['v2', 'm1']) {
    const open = text.split(`<!-- ${tag} -->`).length - 1;
    const close = text.split(`<!-- /${tag} -->`).length - 1;
    if (open !== close) problems.push(`${file}: ${open} <${tag}> markers but ${close} closing`);
  }
  for (const m of text.matchAll(/<!-- (v2|m1) -->([\s\S]*?)<!-- \/\1 -->/g)) {
    if (/<!-- \/?(v2|m1) -->/.test(m[2])) problems.push(`${file}: nested release markers`);
  }

  text.split('\n').forEach((line, n) => {
    const i = n + 1;
    if (/[–—]/.test(line)) problems.push(`${where(i)} en or em dash`);
    if (/Revenue Leak Scan|\bLeak Scan\b|revenue-leak-scan|leak scan"/i.test(line)) problems.push(`${where(i)} old product name`);
    if (/\$\d|\bUSD\b/.test(line)) problems.push(`${where(i)} dollars`);
    if (/\b(color|organiz|customiz|recogniz|analyz|favorite|center\b)/i.test(line)) problems.push(`${where(i)} US spelling`);
    if (/double-click/i.test(line)) problems.push(`${where(i)} double-click install is unverified`);
    if (/\b(adds?|added|writes?) (a )?(deal )?notes?\b/i.test(line) && !/never/i.test(line)) problems.push(`${where(i)} claims Salvage writes notes`);
    if (/cdn|googleapis|fonts\.google/i.test(line)) problems.push(`${where(i)} external font or CDN`);
  });

  for (const keep of ['m1', 'v2']) {
    const out = render(text, keep);
    for (const n of new Set(out.match(/£[\d,]+/g) ?? [])) {
      if (!sources.includes(n)) problems.push(`${file} (${keep}): ${n} is not in the Spec or Plan`);
    }
    if (keep === 'm1' && /Stripe key|Send follow-ups|Monday reminder|report\.html/.test(out)) {
      problems.push(`${file} (m1): v2-only feature left in the M1 render`);
    }
    if (keep === 'v2' && /only reads with it|never writes to Pipedrive|doesn't write to Pipedrive/.test(out)) {
      problems.push(`${file} (v2): says read-only, but v2 adds tasks`);
    }
    if (renderDir) {
      mkdirSync(renderDir, { recursive: true });
      writeFileSync(join(renderDir, `${basename(file, '.md')}.${keep}.md`), out);
    }
  }
}

if (problems.length) {
  for (const p of problems) process.stderr.write(`${p}\n`);
  process.exit(1);
}
process.stderr.write(`site copy ok: ${files.length} files, M1 and v2 renders\n`);
