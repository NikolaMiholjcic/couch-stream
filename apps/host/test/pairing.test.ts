import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PairingStore } from '../src/main/pairing';

let dir: string;
let file: string;
let t: number;
const now = () => t;

// Deterministic "random": a counter-seeded sha256 stream.
function makeRandom() {
  let i = 0;
  return (n: number): Buffer => {
    const out = Buffer.alloc(n);
    for (let off = 0; off < n; off += 32) {
      createHash('sha256').update(String(i++)).digest().copy(out, off);
    }
    return out;
  };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'couch-pair-'));
  file = join(dir, 'devices.json');
  t = 1_000_000;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const wrongPin = (pin: string) => (pin === '000000' ? '000001' : '000000');

test('PIN is 6 digits', () => {
  expect(new PairingStore(file, now, makeRandom()).currentPin()).toMatch(/^\d{6}$/);
});

test('correct PIN pairs, returns 43-char token, rotates PIN', () => {
  const store = new PairingStore(file, now, makeRandom());
  const pin1 = store.currentPin();
  const r = store.pair(pin1, 'A');
  if ('error' in r) throw new Error(r.error);
  expect(r.token).toHaveLength(43);
  expect(store.currentPin()).not.toBe(pin1);
});

test('wrong PIN → bad-pin', () => {
  const store = new PairingStore(file, now, makeRandom());
  expect(store.pair(wrongPin(store.currentPin()), 'A')).toEqual({ error: 'bad-pin' });
});

test('5 wrong PINs lock for 60 s even with right PIN, then unlock', () => {
  const store = new PairingStore(file, now, makeRandom());
  const pin = store.currentPin();
  for (let i = 0; i < 5; i++) expect(store.pair(wrongPin(pin), 'A')).toEqual({ error: 'bad-pin' });
  expect(store.pair(pin, 'A')).toEqual({ error: 'locked' });
  t += 59_999;
  expect(store.pair(pin, 'A')).toEqual({ error: 'locked' });
  t += 1;
  expect('token' in store.pair(pin, 'A')).toBe(true);
});

test('verify true for issued token, null for wrong token / unknown id / revoked', () => {
  const store = new PairingStore(file, now, makeRandom());
  const r = store.pair(store.currentPin(), 'Laptop');
  if ('error' in r) throw new Error(r.error);
  expect(store.verify(r.deviceId, r.token)).toEqual({ name: 'Laptop' });
  expect(store.verify(r.deviceId, r.token.slice(0, -1) + (r.token.endsWith('A') ? 'B' : 'A'))).toBeNull();
  expect(store.verify('nope', r.token)).toBeNull();
  store.revoke(r.deviceId);
  expect(store.verify(r.deviceId, r.token)).toBeNull();
  expect(store.list()).toEqual([]);
});

test('persists across instances and never writes token in plaintext', () => {
  const store = new PairingStore(file, now, makeRandom());
  const r = store.pair(store.currentPin(), 'A');
  if ('error' in r) throw new Error(r.error);
  const again = new PairingStore(file, now, makeRandom());
  expect(again.verify(r.deviceId, r.token)).toEqual({ name: 'A' });
  expect(again.list()).toEqual([{ deviceId: r.deviceId, name: 'A', pairedAt: 1_000_000 }]);
  expect(readFileSync(file, 'utf8')).not.toContain(r.token);
});
