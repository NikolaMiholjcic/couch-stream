import { encodeInput, padEquals, type PadState } from '@couch/shared';

export const HEARTBEAT_MS = 100;

const samePads = (a: readonly PadState[], b: readonly PadState[]): boolean =>
  a.length === b.length && a.every((s, i) => padEquals(s, b[i]!));

/**
 * Sends snapshots of every local player's pad: immediately on any change, otherwise every 100 ms as a
 * heartbeat so the host knows we are alive (it goes neutral after 500 ms of silence).
 */
export class InputSender {
  private seq = 0;
  private last: PadState[] | null = null;
  private lastSentAt = -Infinity;

  constructor(
    private readonly send: (b: Uint8Array) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  tick(pads: readonly PadState[]): void {
    const t = this.now();
    const changed = !this.last || !samePads(this.last, pads);
    if (!changed && t - this.lastSentAt < HEARTBEAT_MS) return;
    this.seq = (this.seq + 1) >>> 0 || 1;
    this.last = pads.map((p) => ({ ...p }));
    this.lastSentAt = t;
    this.send(encodeInput(this.seq, pads));
  }

  /** Call on every new connection: the host expects seq to restart at 1. */
  reset(): void {
    this.seq = 0;
    this.last = null;
    this.lastSentAt = -Infinity;
  }
}
