import { Btn, NEUTRAL, clampPad, type PadState } from './pad';

/**
 * Keyboard + mouse → Xbox controller. Used by the laptop app and by the PC's own "keyboard and mouse player".
 *
 * Inputs are named like KeyboardEvent.code ("KeyW", "Space", "ShiftLeft") plus mouse names:
 * Mouse0 left, Mouse1 middle, Mouse2 right, Mouse3 back, Mouse4 forward, WheelUp, WheelDown.
 */

export type PadTarget =
  | 'A' | 'B' | 'X' | 'Y'
  | 'LB' | 'RB' | 'LT' | 'RT'
  | 'START' | 'BACK' | 'LS' | 'RS'
  | 'UP' | 'DOWN' | 'LEFT' | 'RIGHT'
  | 'LS_UP' | 'LS_DOWN' | 'LS_LEFT' | 'LS_RIGHT'
  | 'RS_UP' | 'RS_DOWN' | 'RS_LEFT' | 'RS_RIGHT';

/** In the order the controls list shows them. */
export const PAD_TARGETS: readonly PadTarget[] = [
  'LS_UP', 'LS_DOWN', 'LS_LEFT', 'LS_RIGHT',
  'RT', 'LT', 'A', 'B', 'X', 'Y', 'LB', 'RB', 'LS', 'RS',
  'START', 'BACK', 'UP', 'DOWN', 'LEFT', 'RIGHT',
  'RS_UP', 'RS_DOWN', 'RS_LEFT', 'RS_RIGHT',
];

export const TARGET_LABELS: Record<PadTarget, string> = {
  LS_UP: 'Move forward', LS_DOWN: 'Move back', LS_LEFT: 'Move left', LS_RIGHT: 'Move right',
  RT: 'RT (fire)', LT: 'LT (aim)', A: 'A (jump)', B: 'B (crouch)', X: 'X (reload / use)', Y: 'Y (switch weapon)',
  LB: 'LB', RB: 'RB', LS: 'Left stick click (sprint)', RS: 'Right stick click (melee)',
  START: 'Start (pause)', BACK: 'Back', UP: 'D-pad up', DOWN: 'D-pad down', LEFT: 'D-pad left', RIGHT: 'D-pad right',
  RS_UP: 'Look up', RS_DOWN: 'Look down', RS_LEFT: 'Look left', RS_RIGHT: 'Look right',
};

const BUTTON_BITS: Partial<Record<PadTarget, number>> = {
  A: Btn.A, B: Btn.B, X: Btn.X, Y: Btn.Y, LB: Btn.LB, RB: Btn.RB, START: Btn.START, BACK: Btn.BACK,
  LS: Btn.LS, RS: Btn.RS, UP: Btn.DPAD_UP, DOWN: Btn.DPAD_DOWN, LEFT: Btn.DPAD_LEFT, RIGHT: Btn.DPAD_RIGHT,
};

export const isPadTarget = (v: unknown): v is PadTarget => typeof v === 'string' && (PAD_TARGETS as readonly string[]).includes(v);

/** input name → what it presses. One input drives one target; a target can have several inputs. */
export type Bindings = Record<string, PadTarget>;

export type LayoutName = 'shooter' | 'classic';

/** Mouse aims (right stick). Matches the usual PC shooter layout. */
export const SHOOTER_BINDINGS: Bindings = {
  KeyW: 'LS_UP', KeyS: 'LS_DOWN', KeyA: 'LS_LEFT', KeyD: 'LS_RIGHT',
  Mouse0: 'RT', Mouse2: 'LT', Mouse1: 'RS', Mouse3: 'LB', Mouse4: 'RB', WheelUp: 'Y', WheelDown: 'Y',
  Space: 'A', ControlLeft: 'B', KeyC: 'B', KeyR: 'X', KeyE: 'X', KeyF: 'Y',
  KeyQ: 'LB', KeyG: 'RB', ShiftLeft: 'LS', KeyV: 'RS',
  Escape: 'START', Enter: 'START', Tab: 'BACK',
  Digit1: 'UP', Digit2: 'DOWN', Digit3: 'LEFT', Digit4: 'RIGHT',
  ArrowUp: 'RS_UP', ArrowDown: 'RS_DOWN', ArrowLeft: 'RS_LEFT', ArrowRight: 'RS_RIGHT',
};

/** Keyboard only (the 0.2 layout): arrows aim, Z/X are the triggers. */
export const CLASSIC_BINDINGS: Bindings = {
  KeyW: 'LS_UP', KeyS: 'LS_DOWN', KeyA: 'LS_LEFT', KeyD: 'LS_RIGHT',
  ArrowUp: 'RS_UP', ArrowDown: 'RS_DOWN', ArrowLeft: 'RS_LEFT', ArrowRight: 'RS_RIGHT',
  Space: 'A', KeyC: 'B', KeyR: 'X', KeyF: 'Y', KeyQ: 'LB', KeyE: 'RB', KeyZ: 'LT', KeyX: 'RT',
  Enter: 'START', Tab: 'BACK', ShiftLeft: 'LS', ControlLeft: 'RS',
  Digit1: 'UP', Digit2: 'DOWN', Digit3: 'LEFT', Digit4: 'RIGHT',
};

export const LAYOUTS: Record<LayoutName, Bindings> = { shooter: SHOOTER_BINDINGS, classic: CLASSIC_BINDINGS };

const INPUT_NAME = /^(Key[A-Z]|Digit\d|Numpad\w+|F\d{1,2}|Arrow(Up|Down|Left|Right)|Mouse[0-4]|Wheel(Up|Down)|[A-Za-z]+(Left|Right)?)$/;

/** Validates stored bindings (they come from local storage). Unknown entries are dropped. */
export function sanitizeBindings(v: unknown): Bindings | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const out: Bindings = {};
  for (const [k, t] of Object.entries(v as Record<string, unknown>)) {
    if (k.length <= 32 && INPUT_NAME.test(k) && isPadTarget(t)) out[k] = t;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Points `input` at `target`. With `replace`, the target's other inputs are removed first. */
export function rebind(b: Bindings, input: string, target: PadTarget, replace = true): Bindings {
  const out: Bindings = {};
  for (const [k, t] of Object.entries(b)) if (k !== input && !(replace && t === target)) out[k] = t;
  out[input] = target;
  return out;
}

export function inputsFor(b: Bindings, target: PadTarget): string[] {
  return Object.entries(b)
    .filter(([, t]) => t === target)
    .map(([k]) => k);
}

const FULL = 32767;

/** Pad state from the currently held inputs. `aim` (from MouseStick) wins over keys on the right stick when moving. */
export function bindingsToPad(pressed: ReadonlySet<string>, b: Bindings, aim?: { x: number; y: number }): PadState {
  const held = new Set<PadTarget>();
  for (const k of pressed) {
    const t = b[k];
    if (t) held.add(t);
  }
  let buttons = 0;
  for (const t of held) buttons |= BUTTON_BITS[t] ?? 0;
  const ax = (neg: PadTarget, pos: PadTarget) => (held.has(pos) ? FULL : 0) - (held.has(neg) ? FULL : 0);
  let rx = ax('RS_LEFT', 'RS_RIGHT');
  let ry = ax('RS_DOWN', 'RS_UP');
  if (aim && (aim.x !== 0 || aim.y !== 0)) {
    rx = aim.x * FULL;
    ry = aim.y * FULL;
  }
  if (held.size === 0 && rx === 0 && ry === 0) return { ...NEUTRAL };
  return clampPad({
    buttons,
    lt: held.has('LT') ? 255 : 0,
    rt: held.has('RT') ? 255 : 0,
    lx: ax('LS_LEFT', 'LS_RIGHT'),
    ly: ax('LS_DOWN', 'LS_UP'),
    rx,
    ry,
  });
}

/** Short label for an input name, for the controls list. */
export function inputLabel(code: string): string {
  const fixed: Record<string, string> = {
    Mouse0: 'Left click', Mouse1: 'Middle click', Mouse2: 'Right click', Mouse3: 'Mouse back', Mouse4: 'Mouse forward',
    WheelUp: 'Wheel up', WheelDown: 'Wheel down', Space: 'Space', Escape: 'Esc', ControlLeft: 'Ctrl', ControlRight: 'Right Ctrl',
    ShiftLeft: 'Shift', ShiftRight: 'Right Shift', AltLeft: 'Alt', AltRight: 'Right Alt', MetaLeft: 'Cmd/Win', MetaRight: 'Right Cmd/Win',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[',
    BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', CapsLock: 'Caps Lock',
  };
  if (fixed[code]) return fixed[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`;
  return code;
}

// ---------------- mouse → right stick ----------------

export interface MouseAimSettings {
  /** 1 = full stick at 1500 mouse counts per second. Higher turns faster. */
  sensitivity: number;
  /** Most games ignore the first ~20 % of stick travel. Small mouse moves start just past that. 0..0.45 */
  antiDeadzone: number;
  invertY: boolean;
}

export const DEFAULT_AIM: MouseAimSettings = { sensitivity: 1, antiDeadzone: 0.22, invertY: false };

export function sanitizeAim(v: unknown): MouseAimSettings {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  return {
    sensitivity: num(o.sensitivity, 0.1, 5, DEFAULT_AIM.sensitivity),
    antiDeadzone: num(o.antiDeadzone, 0, 0.45, DEFAULT_AIM.antiDeadzone),
    invertY: typeof o.invertY === 'boolean' ? o.invertY : DEFAULT_AIM.invertY,
  };
}

const FULL_SPEED = 1500; // counts per second for full deflection at sensitivity 1
const SMOOTH_MS = 22; // mouse events are bursty; this keeps the stick from flickering to zero between them
const STILL = 0.01; // below this the stick is centred

/**
 * Turns mouse movement into a right-stick position, like reWASD / DS4Windows "mouse to stick".
 * Feed it movementX/Y with move(), call read() once per input tick.
 */
export class MouseStick {
  private dx = 0;
  private dy = 0;
  private vx = 0;
  private vy = 0;
  private lastT: number | null = null;

  constructor(public settings: MouseAimSettings = DEFAULT_AIM) {}

  move(dx: number, dy: number): void {
    if (Number.isFinite(dx)) this.dx += dx;
    if (Number.isFinite(dy)) this.dy += dy;
  }

  reset(): void {
    this.dx = this.dy = this.vx = this.vy = 0;
    this.lastT = null;
  }

  /** Stick position in -1..1 (y up = positive). `now` in ms. */
  read(now: number): { x: number; y: number } {
    const dt = this.lastT === null ? 8 : Math.min(100, Math.max(1, now - this.lastT));
    this.lastT = now;
    const ix = (this.dx / dt) * 1000;
    const iy = (this.dy / dt) * 1000;
    this.dx = this.dy = 0;
    const a = 1 - Math.exp(-dt / SMOOTH_MS);
    this.vx += (ix - this.vx) * a;
    this.vy += (iy - this.vy) * a;

    const speed = Math.hypot(this.vx, this.vy);
    const m = Math.min(1, (speed * this.settings.sensitivity) / FULL_SPEED);
    if (m < STILL) {
      if (speed < 1) this.vx = this.vy = 0;
      return { x: 0, y: 0 };
    }
    const dz = this.settings.antiDeadzone;
    const out = dz + (1 - dz) * m;
    const x = (this.vx / speed) * out;
    const y = (-this.vy / speed) * out * (this.settings.invertY ? -1 : 1);
    return { x, y };
  }
}
