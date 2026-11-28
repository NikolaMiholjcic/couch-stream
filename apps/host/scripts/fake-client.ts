// Manual check for the host: pairs (or re-auths) over WSS and prints what the host sends.
// Usage: node apps/host/scripts/fake-client.ts <host> <pin> [seconds]
// Run with Node >= 22.18 (built-in TypeScript type stripping). Accepts any cert: this is a dev tool only.
import { WebSocket } from 'ws';

const [host = '127.0.0.1', pin = '', seconds = '5'] = process.argv.slice(2);
const ws = new WebSocket(`wss://${host}:47800`, { rejectUnauthorized: false });

ws.on('open', () => ws.send(JSON.stringify({ t: 'pair', pin, name: 'fake-client' })));
ws.on('message', (raw) => {
  const m = JSON.parse(raw.toString()) as { t: string; [k: string]: unknown };
  if (m.t === 'paired') console.log('paired', m.deviceId);
  else if (m.t === 'authed') console.log('authed slot', m.slot);
  else if (m.t === 'offer') {
    const sdp = String(m.sdp);
    console.log('offer', sdp.length, 'chars; video codecs:', [...sdp.matchAll(/a=rtpmap:\d+ (\w+)\/90000/g)].map((x) => x[1]).slice(0, 4).join(','), '; audio:', /opus/i.test(sdp));
  } else if (m.t === 'ice') console.log('ice', String((m.candidate as { candidate: string }).candidate).split(' ').slice(4, 8).join(' '));
  else console.log(m);
});
ws.on('close', (code) => {
  console.log('closed', code);
  process.exit(0);
});
ws.on('error', (e) => console.error('error', e.message));
setTimeout(() => ws.close(), Number(seconds) * 1000);
