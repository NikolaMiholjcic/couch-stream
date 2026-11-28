import { Btn, NEUTRAL, type PadState } from '@couch/shared';

interface StickKeys {
  up: string;
  down: string;
  left: string;
  right: string;
}

/** Keys are KeyboardEvent.code values (layout-independent physical keys). */
export interface KeyMap {
  buttons: Record<string, number>;
  lt: string[];
  rt: string[];
  ls: StickKeys;
  rs: StickKeys;
}

export const DEFAULT_KEYMAP: KeyMap = {
  buttons: {
    Space: Btn.A,
    KeyC: Btn.B,
    KeyR: Btn.X,
    KeyF: Btn.Y,
    KeyQ: Btn.LB,
    KeyE: Btn.RB,
    Enter: Btn.START,
    Tab: Btn.BACK,
    ShiftLeft: Btn.LS,
    ControlLeft: Btn.RS,
    Digit1: Btn.DPAD_UP,
    Digit2: Btn.DPAD_DOWN,
    Digit3: Btn.DPAD_LEFT,
    Digit4: Btn.DPAD_RIGHT,
  },
  lt: ['KeyZ'],
  rt: ['KeyX'],
  ls: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' },
  rs: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
};

/** Every key code the map uses. The client swallows these so they never reach the page. */
export function mappedKeys(map: KeyMap): Set<string> {
  return new Set([...Object.keys(map.buttons), ...map.lt, ...map.rt, ...Object.values(map.ls), ...Object.values(map.rs)]);
}

export class KeyTracker {
  private readonly set = new Set<string>();
  get pressed(): ReadonlySet<string> {
    return this.set;
  }
  down(code: string): void {
    this.set.add(code);
  }
  up(code: string): void {
    this.set.delete(code);
  }
  /** Call on window blur: a key released while unfocused never sends keyup. */
  clear(): void {
    this.set.clear();
  }
}

const FULL = 32767;

function axis(pressed: ReadonlySet<string>, neg: string, pos: string): number {
  return (pressed.has(pos) ? FULL : 0) - (pressed.has(neg) ? FULL : 0);
}

export function keysToPad(pressed: ReadonlySet<string>, map: KeyMap): PadState {
  if (pressed.size === 0) return { ...NEUTRAL };
  let buttons = 0;
  for (const [code, bit] of Object.entries(map.buttons)) if (pressed.has(code)) buttons |= bit;
  return {
    buttons,
    lt: map.lt.some((k) => pressed.has(k)) ? 255 : 0,
    rt: map.rt.some((k) => pressed.has(k)) ? 255 : 0,
    lx: axis(pressed, map.ls.left, map.ls.right),
    ly: axis(pressed, map.ls.down, map.ls.up),
    rx: axis(pressed, map.rs.left, map.rs.right),
    ry: axis(pressed, map.rs.down, map.rs.up),
  };
}
