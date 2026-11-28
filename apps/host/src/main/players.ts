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

interface Player {
  deviceId: string;
  name: string;
  slot: number;
  pad: VirtualPad;
  connected: boolean;
  lastSeq: number;
  lastInputAt: number;
  disconnectedAt: number;
  state: PadState;
}

export const DEFAULT_PLAYER_OPTIONS: PlayerOptions = { maxPlayers: 4, staleMs: 500, graceMs: 60_000 };

/**
 * Owns one virtual pad per remote device. Input is state snapshots with a sequence number, so a lost
 * or reordered packet can never leave a button held: the newest state wins, silence goes neutral.
 */
export class PlayerManager {
  private players = new Map<string, Player>();
  private listeners: (() => void)[] = [];

  constructor(
    private readonly driver: PadDriver,
    private readonly now: () => number = Date.now,
    private readonly opts: PlayerOptions = DEFAULT_PLAYER_OPTIONS,
  ) {}

  join(deviceId: string, name: string): { slot: number } | { deny: 'full' } {
    const existing = this.players.get(deviceId);
    if (existing) {
      existing.connected = true;
      existing.name = name;
      existing.lastSeq = 0;
      existing.lastInputAt = this.now();
      this.emit();
      return { slot: existing.slot };
    }
    if (this.players.size >= this.opts.maxPlayers) return { deny: 'full' };
    const used = new Set([...this.players.values()].map((p) => p.slot));
    let slot = 1;
    while (used.has(slot)) slot++;
    const pad = this.driver.plug();
    this.players.set(deviceId, {
      deviceId,
      name,
      slot,
      pad,
      connected: true,
      lastSeq: 0,
      lastInputAt: this.now(),
      disconnectedAt: 0,
      state: { ...NEUTRAL },
    });
    this.emit();
    return { slot };
  }

  input(deviceId: string, data: ArrayBuffer | Uint8Array): void {
    const p = this.players.get(deviceId);
    if (!p || !p.connected) return;
    const msg = decodeInput(data);
    if (!msg || msg.seq <= p.lastSeq) return;
    p.lastSeq = msg.seq;
    p.lastInputAt = this.now();
    this.apply(p, msg.state);
  }

  disconnect(deviceId: string): void {
    const p = this.players.get(deviceId);
    if (!p || !p.connected) return;
    p.connected = false;
    p.disconnectedAt = this.now();
    this.apply(p, NEUTRAL, true);
    this.emit();
  }

  leave(deviceId: string): void {
    const p = this.players.get(deviceId);
    if (!p) return;
    this.remove(p);
    this.emit();
  }

  tick(): void {
    const t = this.now();
    let changed = false;
    for (const p of [...this.players.values()]) {
      if (p.connected) {
        if (t - p.lastInputAt > this.opts.staleMs) this.apply(p, NEUTRAL);
      } else if (t - p.disconnectedAt > this.opts.graceMs) {
        this.remove(p);
        changed = true;
      }
    }
    if (changed) this.emit();
  }

  kickAll(): void {
    if (this.players.size === 0) return;
    for (const p of [...this.players.values()]) this.remove(p);
    this.emit();
  }

  list(): PlayerInfo[] {
    return [...this.players.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((p) => ({
        deviceId: p.deviceId,
        name: p.name,
        slot: p.slot,
        userIndex: p.pad.userIndex,
        connected: p.connected,
        lastInputAt: p.lastInputAt,
      }));
  }

  connectedCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (p.connected) n++;
    return n;
  }

  onChange(cb: () => void): void {
    this.listeners.push(cb);
  }

  private apply(p: Player, s: PadState, force = false): void {
    if (!force && padEquals(p.state, s)) return;
    p.state = { ...s };
    try {
      p.pad.update(p.state);
    } catch {
      // A driver hiccup must not take the whole host down; the next state retries.
    }
  }

  private remove(p: Player): void {
    this.players.delete(p.deviceId);
    try {
      p.pad.unplug();
    } catch {
      // Already gone.
    }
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
