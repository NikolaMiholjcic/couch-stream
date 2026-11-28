import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const MAX_BAD_PINS = 5;
export const LOCK_MS = 60_000;

interface DeviceRecord {
  deviceId: string;
  name: string;
  tokenHash: string;
  pairedAt: number;
}

interface FileShape {
  devices: DeviceRecord[];
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s, 'utf8').digest();

export class PairingStore {
  private devices = new Map<string, DeviceRecord>();
  private pin: string;
  private badAttempts = 0;
  private lockedUntil = 0;

  constructor(
    private readonly file: string,
    private readonly now: () => number = Date.now,
    private readonly random: (n: number) => Buffer = randomBytes,
  ) {
    this.load();
    this.pin = this.newPin();
  }

  currentPin(): string {
    return this.pin;
  }

  isLocked(): boolean {
    return this.now() < this.lockedUntil;
  }

  pair(pin: string, name: string): { deviceId: string; token: string } | { error: 'bad-pin' | 'locked' } {
    if (this.isLocked()) return { error: 'locked' };
    const a = Buffer.from(pin, 'utf8');
    const b = Buffer.from(this.pin, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      this.badAttempts++;
      if (this.badAttempts >= MAX_BAD_PINS) {
        this.badAttempts = 0;
        this.lockedUntil = this.now() + LOCK_MS;
      }
      return { error: 'bad-pin' };
    }
    this.badAttempts = 0;
    const deviceId = this.random(12).toString('base64url');
    const token = this.random(32).toString('base64url');
    this.devices.set(deviceId, {
      deviceId,
      name,
      tokenHash: sha256(token).toString('hex'),
      pairedAt: this.now(),
    });
    this.save();
    this.pin = this.newPin();
    return { deviceId, token };
  }

  verify(deviceId: string, token: string): { name: string } | null {
    const rec = this.devices.get(deviceId);
    if (!rec) return null;
    const expected = Buffer.from(rec.tokenHash, 'hex');
    const got = sha256(token);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
    return { name: rec.name };
  }

  revoke(deviceId: string): void {
    if (this.devices.delete(deviceId)) this.save();
  }

  list(): { deviceId: string; name: string; pairedAt: number }[] {
    return [...this.devices.values()].map(({ deviceId, name, pairedAt }) => ({ deviceId, name, pairedAt }));
  }

  private newPin(): string {
    // Rejection sampling over 32-bit values avoids modulo bias; the result is uniform in 0..999999.
    const limit = Math.floor(0x1_0000_0000 / 1_000_000) * 1_000_000;
    for (;;) {
      const n = this.random(4).readUInt32LE(0);
      if (n < limit) {
        const pin = String(n % 1_000_000).padStart(6, '0');
        if (pin !== this.pin) return pin;
      }
    }
  }

  private load(): void {
    if (!existsSync(this.file)) return;
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as FileShape;
      for (const d of data.devices ?? []) {
        if (typeof d.deviceId === 'string' && typeof d.tokenHash === 'string') this.devices.set(d.deviceId, d);
      }
    } catch {
      // A corrupt file means nobody is paired; devices simply pair again.
    }
  }

  private save(): void {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    const data: FileShape = { devices: [...this.devices.values()] };
    writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }
}
