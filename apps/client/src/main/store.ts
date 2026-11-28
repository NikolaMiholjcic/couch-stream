import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isViewMode } from '@couch/shared';
import type { HostRecord } from '../common/ipc';

export interface Cipher {
  encrypt(s: string): Buffer;
  decrypt(b: Buffer): string;
}

/** The paired host, encrypted at rest (Electron safeStorage in the app, a fake cipher in tests). */
export class ClientStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher,
  ) {}

  get(): HostRecord | null {
    if (!existsSync(this.file)) return null;
    try {
      const r = JSON.parse(this.cipher.decrypt(readFileSync(this.file))) as Partial<HostRecord>;
      if (
        typeof r.address !== 'string' ||
        typeof r.certSha256Hex !== 'string' ||
        typeof r.deviceId !== 'string' ||
        typeof r.token !== 'string'
      )
        return null;
      return {
        address: r.address,
        certSha256Hex: r.certSha256Hex,
        deviceId: r.deviceId,
        token: r.token,
        name: typeof r.name === 'string' ? r.name : '',
        viewMode: isViewMode(r.viewMode) ? r.viewMode : 'full',
        fit: r.fit === 'stretch' ? 'stretch' : 'contain',
      };
    } catch {
      return null;
    }
  }

  set(r: HostRecord): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, this.cipher.encrypt(JSON.stringify(r)), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  clear(): void {
    rmSync(this.file, { force: true });
  }
}
