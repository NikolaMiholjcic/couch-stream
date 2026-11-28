// [Windows] Plugs two virtual X360 pads, holds A on pad 1 for a few seconds, then unplugs both.
const { execSync } = require('node:child_process');
const ViGEmClient = require('vigemclient');
const client = new ViGEmClient();
const err = client.connect();
if (err) { console.error('ViGEmBus connect failed:', err.message); process.exit(1); }
const pads = [client.createX360Controller(), client.createX360Controller()];
for (const p of pads) { const e = p.connect(); if (e) { console.error('plug failed', e.message); process.exit(1); } }
pads[0].button.A.setValue(true);
const count = () => execSync('powershell -NoProfile -Command "(Get-PnpDevice -PresentOnly | Where-Object { $_.FriendlyName -like \'*Xbox 360*\' }).Count"').toString().trim();
setTimeout(() => {
  console.log('userIndex pad1', pads[0].userIndex, 'pad2', pads[1].userIndex);
  console.log('Xbox 360 devices present while plugged:', count());
  for (const p of pads) p.disconnect();
  setTimeout(() => { console.log('after unplug:', count()); process.exit(0); }, 1500);
}, Number(process.env.HOLD_MS || 2500));
