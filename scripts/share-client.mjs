// Sends the newest client installer to a laptop over Tailscale (Taildrop). Nothing is uploaded anywhere else.
// Usage: npm run share:client -- <tailscale-device-name>
// The laptop then finds it in Downloads (Windows) or accepts it from the Tailscale menu (macOS).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const target = process.argv[2];
if (!target) {
  console.error('Usage: npm run share:client -- <tailscale-device-name>\nDevices on your tailnet:');
  try {
    console.error(execFileSync(tailscale(), ['status'], { encoding: 'utf8' }));
  } catch {
    console.error('  (tailscale is not running or not logged in)');
  }
  process.exit(1);
}

const dist = join(import.meta.dirname, '..', 'apps', 'client', 'dist');
const installers = existsSync(dist)
  ? readdirSync(dist)
      .filter((f) => /^Couch-Stream-.*\.(exe|dmg)$/.test(f) && !f.includes('Host'))
      .map((f) => join(dist, f))
      .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  : [];
if (installers.length === 0) {
  console.error('No client installer found. Build one first: npm run dist:client:win (or dist:client:mac on a Mac).');
  process.exit(1);
}

const wantMac = process.argv.includes('--mac');
const file = installers.find((f) => (wantMac ? f.endsWith('.dmg') : f.endsWith('.exe'))) ?? installers[0];
console.log(`Sending ${file} to ${target} over Taildrop…`);
execFileSync(tailscale(), ['file', 'cp', file, `${target}:`], { stdio: 'inherit' });
console.log('Sent. On the laptop: Windows → Downloads folder; macOS → Tailscale menu → accept the file.');

function tailscale() {
  const win = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe');
  return process.platform === 'win32' && existsSync(win) ? win : 'tailscale';
}
