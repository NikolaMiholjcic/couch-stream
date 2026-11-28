import { encodeInput, padEquals, type PadState } from '@couch/shared';

export const HEARTBEAT_MS = 100;

/**
 * Sends whole-pad snapshots: immediately on change, otherwise every 100 ms as a heartbeat so the
 * host knows we are alive (it goes neutral after 500 ms of silence).
 */
export class InputSender {
  private seq = 0;
  private last: PadState | null = null;
  private lastSentAt = -Infinity;

  constructor(
    private readonly send: (b: Uint8Array) => void,
    private readonly now: () => number = () => performance.now(),
  ) {}

  tick(state: PadState): void {
    const t = this.now();
    const changed = !this.last || !padEquals(this.last, state);
    if (!changed && t - this.lastSentAt < HEARTBEAT_MS) return;
    this.seq = (this.seq + 1) >>> 0 || 1;
    this.last = { ...state };
    this.lastSentAt = t;
    this.send(encodeInput(this.seq, state));
  }

  /** Call on every new connection: the host expects seq to restart at 1. */
  reset(): void {
    this.seq = 0;
    this.last = null;
    this.lastSentAt = -Infinity;
  }
}
