import { NEUTRAL, mergePads, type PadState } from '@couch/shared';

export const MAX_LOCAL_PLAYERS = 4;

/** One player sitting at this laptop: the keyboard, a controller (by Gamepad.index), or both merged. */
export interface LocalPlayer {
  keyboard: boolean;
  gamepad: number | null;
}

/**
 * Decides which local input drives which player.
 * - Default: player 1 = keyboard + the first controller; every further controller becomes a new player.
 * - keyboardSeparate: the keyboard is player 1 alone and each controller is its own player.
 * A controller that disconnects keeps its player (who just goes neutral), so a dead battery never makes the
 * game drop someone. A controller that shows up later takes the first such orphaned player.
 * Players are only ever removed on purpose (removeLast).
 */
export class PadAssigner {
  private list: LocalPlayer[] = [{ keyboard: true, gamepad: null }];

  constructor(private keyboardSeparate = false) {}

  get players(): readonly LocalPlayer[] {
    return this.list;
  }

  get isKeyboardSeparate(): boolean {
    return this.keyboardSeparate;
  }

  /** Rebuilds the assignment. Pass the currently connected controllers so they are re-seated in order. */
  setKeyboardSeparate(v: boolean, connected: readonly number[]): void {
    this.keyboardSeparate = v;
    this.list = [{ keyboard: true, gamepad: null }];
    this.update(connected);
  }

  /** Seats newly seen controllers. Returns [gamepadIndex, playerIndex] for each new seat (for a toast). */
  update(connected: readonly number[]): [number, number][] {
    const seated: [number, number][] = [];
    const live = new Set(connected);
    for (const gp of [...connected].sort((a, b) => a - b)) {
      if (this.list.some((p) => p.gamepad === gp)) continue;
      const free = this.list.findIndex(
        (p) => !(this.keyboardSeparate && p.keyboard) && (p.gamepad === null || !live.has(p.gamepad)),
      );
      if (free >= 0) {
        this.list[free] = { ...this.list[free]!, gamepad: gp };
        seated.push([gp, free]);
      } else if (this.list.length < MAX_LOCAL_PLAYERS) {
        this.list.push({ keyboard: false, gamepad: gp });
        seated.push([gp, this.list.length - 1]);
      }
    }
    return seated;
  }

  /** Removes the last player (never player 1). Returns false if there was only one. */
  removeLast(): boolean {
    if (this.list.length <= 1) return false;
    this.list.pop();
    return true;
  }

  /** The state of every local player, in order. Missing or disconnected controllers read as neutral. */
  states(keyboard: PadState, gamepad: (index: number) => PadState | null): PadState[] {
    return this.list.map((p) => {
      const kb = p.keyboard ? keyboard : NEUTRAL;
      const gp = p.gamepad === null ? null : gamepad(p.gamepad);
      return gp ? mergePads(kb, gp) : { ...kb };
    });
  }
}
