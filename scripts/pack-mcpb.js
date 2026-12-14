// Packs dist/salvage.mcpb from a clean copy with production dependencies only.
// Fails if any native module (.node file) would end up in the bundle.
import { cpSync, rmSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const build = join(root, 'build', 'mcpb');
const dist = join(root, 'dist');
rmSync(build, { recursive: true, force: true });
mkdirSync(build, { recursive: true });
mkdirSync(dist, { recursive: true });
for (const p of ['manifest.json', 'package.json', 'package-lock.json', 'server', 'dashboard', 'LICENSE', 'icon.png']) {
  cpSync(join(root, p), join(build, p), { recursive: true });
}
execFileSync('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: build, stdio: 'inherit', shell: process.platform === 'win32' });

/** @param {string} dir @returns {string[]} */
const natives = (dir) => readdirSync(dir).flatMap((f) => {
  const p = join(dir, f);
  return statSync(p).isDirectory() ? natives(p) : f.endsWith('.node') ? [p] : [];
});
const found = natives(join(build, 'node_modules'));
if (found.length) throw new Error(`Native modules in the bundle: ${found.join(', ')}`);

const mcpb = join(root, 'node_modules', '.bin', 'mcpb');
execFileSync(mcpb, ['validate', join(build, 'manifest.json')], { stdio: 'inherit', shell: process.platform === 'win32' });
execFileSync(mcpb, ['pack', build, join(dist, 'salvage.mcpb')], { stdio: 'inherit', shell: process.platform === 'win32' });
