import { NEUTRAL, decodeInput, padEquals, type PadState } from '@couch/shared';
import type { PlayerInfo } from '../common/ipc';

export type { PlayerInfo };

export interface VirtualPad {
  update(s: PadState): void;
  unplug(): void;
  readonly userIndex: number | null;
}

export interface PadDriver {
  plug(): VirtualPad;
}

/** Driver used when ViGEmBus is missing: streaming still works, input goes nowhere. */
export const NULL_DRIVER: PadDriver = {
  plug: () => ({ userIndex: null, update: () => {}, unplug: () => {} }),
};

export interface PlayerOptions {
  maxPlayers: number;
  staleMs: number;
  graceMs: number;
}

interface PadSlot {
  slot: number;
  pad: VirtualPad;
  state: PadState;
}

/** One laptop. It owns 1..4 virtual pads; pads[i] is null when it asked for one but every slot was taken. */
interface Device {
  deviceId: string;
  name: string;
  pads: (PadSlot | null)[];
  connected: boolean;
  lastSeq: number;
  lastInputAt: number;
  disconnectedAt: number;
}

export const DEFAULT_PLAYER_OPTIONS: PlayerOptions = { maxPlayers: 4, staleMs: 500, graceMs: 60_000 };

/**
 * Owns the virtual pads for every laptop. Input is state snapshots with a sequence number, so a lost
 * or reordered packet can never leave a button held: the newest state wins, silence goes neutral.
 * A laptop with several controllers sends several pads per packet and gets one virtual pad for each.
 */
export class PlayerManager {
  private devices = new Map<string, Device>();
  private listeners: (() => void)[] = [];

  constructor(
    private readonly driver: PadDriver,
    private readonly now: () => number = Date.now,
    private readonly opts: PlayerOptions = DEFAULT_PLAYER_OPTIONS,
  ) {}

  join(deviceId: string, name: string): { slot: number } | { deny: 'full' } {
    const existing = this.devices.get(deviceId);
    if (existing) {
      existing.connected = true;
      existing.name = name;
      existing.lastSeq = 0;
      existing.lastInputAt = this.now();
      this.fill();
      this.emit();
      return { slot: existing.pads[0]?.slot ?? 0 };
    }
    const slot = this.freeSlot();
    if (slot === null) return { deny: 'full' };
    const pad = this.driver.plug();
    this.devices.set(deviceId, {
      deviceId,
      name,
      pads: [{ slot, pad, state: { ...NEUTRAL } }],
      connected: true,
      lastSeq: 0,
      lastInputAt: this.now(),
      disconnectedAt: 0,
    });
    this.emit();
    return { slot };
  }

  input(deviceId: string, data: ArrayBuffer | Uint8Array): void {
    const d = this.devices.get(deviceId);
    if (!d || !d.connected) return;
    const msg = decodeInput(data);
    if (!msg || msg.seq <= d.lastSeq) return;
    d.lastSeq = msg.seq;
    d.lastInputAt = this.now();
    if (msg.pads.length !== d.pads.length) this.resize(d, msg.pads.length);
    msg.pads.forEach((s, i) => {
      const p = d.pads[i];
      if (p) this.apply(p, s);
    });
  }

  /** Player slot for each of the laptop's pads (0 = waiting for a free slot). */
  slotsOf(deviceId: string): number[] {
    return this.devices.get(deviceId)?.pads.map((p) => p?.slot ?? 0) ?? [];
  }

  disconnect(deviceId: string): void {
    const d = this.devices.get(deviceId);
    if (!d || !d.connected) return;
    d.connected = false;
    d.disconnectedAt = this.now();
    for (const p of d.pads) if (p) this.apply(p, NEUTRAL, true);
    this.emit();
  }

  leave(deviceId: string): void {
    const d = this.devices.get(deviceId);
    if (!d) return;
    this.remove(d);
    this.fill();
    this.emit();
  }

  tick(): void {
    const t = this.now();
    let changed = false;
    for (const d of [...this.devices.values()]) {
      if (d.connected) {
        if (t - d.lastInputAt > this.opts.staleMs) for (const p of d.pads) if (p) this.apply(p, NEUTRAL);
      } else if (t - d.disconnectedAt > this.opts.graceMs) {
        this.remove(d);
        changed = true;
      }
    }
    if (this.fill()) changed = true;
    if (changed) this.emit();
  }

  kickAll(): void {
    if (this.devices.size === 0) return;
    for (const d of [...this.devices.values()]) this.remove(d);
    this.emit();
  }

  list(): PlayerInfo[] {
    const out: PlayerInfo[] = [];
    for (const d of this.devices.values()) {
      d.pads.forEach((p, i) => {
        if (!p) return;
        out.push({
          deviceId: d.deviceId,
          padIndex: i,
          name: i === 0 ? d.name : `${d.name} (${i + 1})`,
          slot: p.slot,
          userIndex: p.pad.userIndex,
          connected: d.connected,
          lastInputAt: d.lastInputAt,
        });
      });
    }
    return out.sort((a, b) => a.slot - b.slot);
  }

  connectedCount(): number {
    let n = 0;
    for (const d of this.devices.values()) if (d.connected) n++;
    return n;
  }

  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  private resize(d: Device, n: number): void {
    while (d.pads.length > n) {
      const p = d.pads.pop();
      if (p) this.unplug(p);
    }
    while (d.pads.length < n) d.pads.push(null);
    this.fill();
    this.emit();
  }

  /** Gives waiting pads (null entries) of connected laptops a free slot. Returns true if any were plugged. */
  private fill(): boolean {
    let plugged = false;
    for (const d of this.devices.values()) {
      if (!d.connected) continue;
      for (let i = 0; i < d.pads.length; i++) {
        if (d.pads[i]) continue;
        const slot = this.freeSlot();
        if (slot === null) return plugged;
        d.pads[i] = { slot, pad: this.driver.plug(), state: { ...NEUTRAL } };
        plugged = true;
      }
    }
    return plugged;
  }

  private freeSlot(): number | null {
    const used = new Set<number>();
    for (const d of this.devices.values()) for (const p of d.pads) if (p) used.add(p.slot);
    for (let s = 1; s <= this.opts.maxPlayers; s++) if (!used.has(s)) return s;
    return null;
  }

  private apply(p: PadSlot, s: PadState, force = false): void {
    if (!force && padEquals(p.state, s)) return;
    p.state = { ...s };
    try {
      p.pad.update(p.state);
    } catch {
      // A driver hiccup must not take the whole host down; the next state retries.
    }
  }

  private unplug(p: PadSlot): void {
    try {
      p.pad.unplug();
    } catch {
      // Already gone.
    }
  }

  private remove(d: Device): void {
    this.devices.delete(d.deviceId);
    for (const p of d.pads) if (p) this.unplug(p);
  }

  private emit(): void {
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        // Listener errors are not the manager's problem.
      }
    }
  }
}
