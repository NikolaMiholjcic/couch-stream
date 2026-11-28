import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientStore, type Cipher } from '../src/main/store';
import { authority, parseAddress, type HostRecord } from '../src/common/ipc';

const xor: Cipher = {
  encrypt: (s) => Buffer.from(Buffer.from(s, 'utf8').map((b) => b ^ 0x5a)),
  decrypt: (b) => Buffer.from(b.map((x) => x ^ 0x5a)).toString('utf8'),
};

const rec: HostRecord = {
  address: '100.101.1.1',
  certSha256Hex: 'ab'.repeat(32),
  deviceId: 'dev123',
  token: 'super-secret-token-value-xyz',
  name: 'Laptop',
  viewMode: 'left',
  fit: 'contain',
};

let dir: string;
beforeEach(() => (dir = mkdtempSync(join(tmpdir(), 'couch-client-'))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('round-trips the record; clear() → get() null; file does not contain the token', () => {
  const file = join(dir, 'host.bin');
  const s = new ClientStore(file, xor);
  expect(s.get()).toBeNull();
  s.set(rec);
  expect(new ClientStore(file, xor).get()).toEqual(rec);
  expect(readFileSync(file).toString('utf8')).not.toContain(rec.token);
  s.clear();
  expect(s.get()).toBeNull();
});

test('corrupt file reads as null, bad viewMode falls back to full', () => {
  const file = join(dir, 'host.bin');
  writeFileSync(file, 'garbage');
  expect(new ClientStore(file, xor).get()).toBeNull();
  writeFileSync(file, xor.encrypt(JSON.stringify({ ...rec, viewMode: 'diagonal' })));
  expect(new ClientStore(file, xor).get()?.viewMode).toBe('full');
});

test.each([
  ['192.168.1.5', { host: '192.168.1.5', port: 47800 }],
  ['desktop.tail1234.ts.net', { host: 'desktop.tail1234.ts.net', port: 47800 }],
  ['10.0.0.2:5000', { host: '10.0.0.2', port: 5000 }],
  ['fd7a:115c:a1e0::1', { host: 'fd7a:115c:a1e0::1', port: 47800 }],
  ['[fe80::1]:47801', { host: 'fe80::1', port: 47801 }],
])('parseAddress %s', (input, out) => expect(parseAddress(input)).toEqual(out));

test.each(['', 'a b', 'http://x', 'host:99999', 'x/y'])('parseAddress rejects %s', (input) => expect(parseAddress(input)).toBeNull());

test('authority brackets IPv6', () => {
  expect(authority('fe80::1', 47800)).toBe('[fe80::1]:47800');
  expect(authority('10.0.0.1', 47800)).toBe('10.0.0.1:47800');
});
