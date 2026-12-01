// Compiles the host's small Windows helpers (apps/host/native/*.cs) with the C# compiler that ships with
// Windows (.NET Framework 4). Output: apps/host/resources/<name>.exe. Skipped on other systems.
//   couch-kbm.exe     this PC's keyboard and mouse as a controller
//   couch-helper.exe  display modes, the virtual display driver, finding and closing games
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const outDir = join(root, 'apps', 'host', 'resources');
const HELPERS = ['couch-kbm', 'couch-helper'];

if (process.platform !== 'win32') {
  console.log('[build-helpers] not Windows, skipping');
  process.exit(0);
}
const windir = process.env.WINDIR ?? 'C:\\Windows';
const csc = [join(windir, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), join(windir, 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe')].find(existsSync);
if (!csc) {
  console.error('[build-helpers] csc.exe (.NET Framework 4) not found');
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
for (const name of HELPERS) {
  const src = join(root, 'apps', 'host', 'native', `${name}.cs`);
  const out = join(outDir, `${name}.exe`);
  if (existsSync(out) && statSync(out).mtimeMs >= statSync(src).mtimeMs && !process.argv.includes('--force')) {
    console.log(`[build-helpers] ${name} up to date`);
    continue;
  }
  execFileSync(csc, ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', `/out:${out}`, src], { stdio: 'inherit' });
  console.log(`[build-helpers] built ${out}`);
}
