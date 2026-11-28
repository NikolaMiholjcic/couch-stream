import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { parseHostMsg, type HostMsg } from '@couch/shared';
import { PairingStore } from '../src/main/pairing';
import { loadOrCreateCert, type HostCert } from '../src/main/tls';
import { startSignaling, type Session, type SignalingOptions, type SignalingServer } from '../src/main/signaling';

let certDir: string;
let cert: HostCert;
let dir: string;
let pairing: PairingStore;
let server: SignalingServer | undefined;

beforeAll(async () => {
  certDir = mkdtempSync(join(tmpdir(), 'couch-sigcert-'));
  cert = await loadOrCreateCert(certDir);
}, 30_000);
afterAll(() => rmSync(certDir, { recursive: true, force: true }));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'couch-sig-'));
  pairing = new PairingStore(join(dir, 'devices.json'));
});
afterEach(async () => {
  await server?.close();
  server = undefined;
  rmSync(dir, { recursive: true, force: true });
});

async function start(over: Partial<SignalingOptions> = {}) {
  server = await startSignaling({
    port: 0,
    host: '127.0.0.1',
    tls: cert,
    pairing,
    onSession: () => ({ slot: 1 }),
    ...over,
  });
  return server;
}

interface Client {
  ws: WebSocket;
  msgs: HostMsg[];
  closed: Promise<void>;
  next(): Promise<HostMsg>;
  send(o: unknown): void;
}

function connect(port: number): Promise<Client> {
  const ws = new WebSocket(`wss://127.0.0.1:${port}`, { rejectUnauthorized: false });
  const msgs: HostMsg[] = [];
  const waiters: ((m: HostMsg) => void)[] = [];
  ws.on('message', (d) => {
    const m = parseHostMsg(d.toString());
    if (!m) throw new Error('bad host msg ' + d.toString());
    const w = waiters.shift();
    if (w) w(m);
    else msgs.push(m);
  });
  const closed = new Promise<void>((r) => ws.on('close', () => r()));
  const client: Client = {
    ws,
    msgs,
    closed,
    next: () => {
      const m = msgs.shift();
      if (m) return Promise.resolve(m);
      return new Promise<HostMsg>((r) => waiters.push(r));
    },
    send: (o) => ws.send(typeof o === 'string' ? o : JSON.stringify(o)),
  };
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve(client));
    ws.once('error', reject);
    ws.once('close', () => resolve(client));
  });
}

async function pairDevice(port: number) {
  const c = await connect(port);
  c.send({ t: 'pair', pin: pairing.currentPin(), name: 'Laptop' });
  const paired = await c.next();
  if (paired.t !== 'paired') throw new Error('expected paired');
  return { c, deviceId: paired.deviceId, token: paired.token };
}

test('pair with right PIN → paired then authed{slot}', async () => {
  const sessions: Session[] = [];
  const s = await start({ onSession: (sess) => (sessions.push(sess), { slot: 2 }) });
  const { c, token } = await pairDevice(s.port);
  expect(token).toHaveLength(43);
  expect(await c.next()).toEqual({ t: 'authed', slot: 2 });
  expect(sessions[0]?.name).toBe('Laptop');
  c.ws.close();
});

test('pair with wrong PIN → denied bad-pin, socket closed', async () => {
  const s = await start();
  const c = await connect(s.port);
  const pin = pairing.currentPin();
  c.send({ t: 'pair', pin: pin === '000000' ? '111111' : '000000', name: 'X' });
  expect(await c.next()).toEqual({ t: 'denied', reason: 'bad-pin' });
  await c.closed;
});

test('auth with issued token → authed; with wrong token → denied unknown-device', async () => {
  const s = await start();
  const { c, deviceId, token } = await pairDevice(s.port);
  await c.next();
  c.ws.close();
  await c.closed;

  const ok = await connect(s.port);
  ok.send({ t: 'auth', deviceId, token });
  expect(await ok.next()).toEqual({ t: 'authed', slot: 1 });
  ok.ws.close();

  const bad = await connect(s.port);
  bad.send({ t: 'auth', deviceId, token: 'x'.repeat(43) });
  expect(await bad.next()).toEqual({ t: 'denied', reason: 'unknown-device' });
  await bad.closed;
});

test('no hello within helloTimeoutMs=100 → closed', async () => {
  const s = await start({ helloTimeoutMs: 100 });
  const c = await connect(s.port);
  await c.closed;
  expect(c.msgs).toEqual([]);
});

test('first message garbage → closed', async () => {
  const s = await start();
  const c = await connect(s.port);
  c.send('not json');
  await c.closed;
  expect(c.msgs).toEqual([]);
});

test('first message a valid non-hello (answer) → closed', async () => {
  const s = await start();
  const c = await connect(s.port);
  c.send({ t: 'answer', sdp: 'v=0' });
  await c.closed;
});

test('isAllowed=()=>false → closed before any message', async () => {
  const s = await start({ isAllowed: () => false });
  const ws = new WebSocket(`wss://127.0.0.1:${s.port}`, { rejectUnauthorized: false });
  const outcome = await new Promise<string>((r) => {
    ws.once('open', () => r('open'));
    ws.once('error', () => r('error'));
    ws.once('close', () => r('close'));
  });
  expect(outcome).not.toBe('open');
});

test('setPaused(true) → denied paused', async () => {
  const s = await start();
  s.setPaused(true);
  const c = await connect(s.port);
  c.send({ t: 'pair', pin: pairing.currentPin(), name: 'X' });
  expect(await c.next()).toEqual({ t: 'denied', reason: 'paused' });
  await c.closed;
  expect(pairing.list()).toEqual([]);
});

test('onSession deny full → denied full', async () => {
  const s = await start({ onSession: () => ({ deny: 'full' }) });
  const { c } = await pairDevice(s.port);
  expect(await c.next()).toEqual({ t: 'denied', reason: 'full' });
  await c.closed;
});

test('messages after hello reach the session; garbage is ignored', async () => {
  const got: unknown[] = [];
  const s = await start({ onSession: (sess) => (sess.onMessage((m) => got.push(m)), { slot: 1 }) });
  const { c } = await pairDevice(s.port);
  await c.next();
  c.send('garbage');
  c.send({ t: 'pair', pin: '123456', name: 'again' });
  c.send({ t: 'answer', sdp: 'v=0' });
  c.send({ t: 'leave' });
  await vi.waitFor(() => expect(got).toEqual([{ t: 'answer', sdp: 'v=0' }, { t: 'leave' }]));
  c.ws.close();
});

test('same deviceId reconnect closes previous socket without firing its onClose', async () => {
  const closes: string[] = [];
  let n = 0;
  const s = await start({
    onSession: (sess) => {
      const id = `s${++n}`;
      sess.onClose(() => closes.push(id));
      return { slot: 1 };
    },
  });
  const { c: first, deviceId, token } = await pairDevice(s.port);
  await first.next();
  const second = await connect(s.port);
  second.send({ t: 'auth', deviceId, token });
  expect(await second.next()).toEqual({ t: 'authed', slot: 1 });
  await first.closed;
  expect(closes).toEqual([]);
  second.ws.close();
  await vi.waitFor(() => expect(closes).toEqual(['s2']));
});

test('closeAll closes every session', async () => {
  const s = await start();
  const { c } = await pairDevice(s.port);
  await c.next();
  s.closeAll();
  await c.closed;
});
