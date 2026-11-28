import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { X509Certificate } from 'node:crypto';
import { loadOrCreateCert } from '../src/main/tls';

test('creates once, reloads same fingerprint', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'couch-tls-'));
  try {
    const a = await loadOrCreateCert(dir);
    expect(a.fingerprintHex).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
    const x = new X509Certificate(a.cert);
    expect(x.subject).toContain('couch-stream-host');
    expect(new Date(x.validTo).getFullYear()).toBeGreaterThanOrEqual(new Date().getFullYear() + 9);
    const b = await loadOrCreateCert(dir);
    expect(b.fingerprintHex).toBe(a.fingerprintHex);
    expect(b.key).toBe(a.key);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
