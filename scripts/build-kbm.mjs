// Compiles the PC keyboard/mouse helper (apps/host/native/couch-kbm.cs) with the C# compiler that ships
// with Windows (.NET Framework 4). Output: apps/host/resources/couch-kbm.exe. Skipped on other systems.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const src = join(root, 'apps', 'host', 'native', 'couch-kbm.cs');
const outDir = join(root, 'apps', 'host', 'resources');
const out = join(outDir, 'couch-kbm.exe');

if (process.platform !== 'win32') {
  console.log('[build-kbm] not Windows, skipping');
  process.exit(0);
}
if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs && !process.argv.includes('--force')) {
  console.log('[build-kbm] up to date');
  process.exit(0);
}
const windir = process.env.WINDIR ?? 'C:\Windows';
const csc = [join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')].find(existsSync);
if (!csc) {
  console.error('[build-kbm] csc.exe (.NET Framework 4) not found');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', `/out:${out}`, src], { stdio: 'inherit' });
console.log(`[build-kbm] built ${out}`);
