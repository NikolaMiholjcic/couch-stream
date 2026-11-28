import { X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate } from 'selfsigned';

export interface HostCert {
  key: string;
  cert: string;
  /** SHA-256 of the DER cert, as Node prints it: "AB:CD:..." */
  fingerprintHex: string;
}

/**
 * Loads the host's long-lived self-signed certificate, creating it on first run.
 * Clients pin this certificate, so it must stay the same across restarts.
 */
export async function loadOrCreateCert(dir: string): Promise<HostCert> {
  const certPath = join(dir, 'cert.pem');
  const keyPath = join(dir, 'key.pem');
  if (existsSync(certPath) && existsSync(keyPath)) {
    const cert = readFileSync(certPath, 'utf8');
    const key = readFileSync(keyPath, 'utf8');
    return { key, cert, fingerprintHex: new X509Certificate(cert).fingerprint256 };
  }
  const notBeforeDate = new Date();
  const notAfterDate = new Date(notBeforeDate);
  notAfterDate.setFullYear(notAfterDate.getFullYear() + 10);
  const pems = await generate([{ name: 'commonName', value: 'couch-stream-host' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notBeforeDate,
    notAfterDate,
  });
  mkdirSync(dir, { recursive: true });
  writeFileSync(keyPath, pems.private, { mode: 0o600 });
  writeFileSync(certPath, pems.cert);
  return { key: pems.private, cert: pems.cert, fingerprintHex: new X509Certificate(pems.cert).fingerprint256 };
}
