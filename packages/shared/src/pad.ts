/** Full controller state, XInput conventions (stick up = positive Y). */
export interface PadState {
  buttons: number;
  lt: number;
  rt: number;
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export const NEUTRAL: Readonly<PadState> = Object.freeze({ buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });

/** XUSB button bits. */
export const Btn = {
  DPAD_UP: 0x0001,
  DPAD_DOWN: 0x0002,
  DPAD_LEFT: 0x0004,
  DPAD_RIGHT: 0x0008,
  START: 0x0010,
  BACK: 0x0020,
  LS: 0x0040,
  RS: 0x0080,
  LB: 0x0100,
  RB: 0x0200,
  GUIDE: 0x0400,
  A: 0x1000,
  B: 0x2000,
  X: 0x4000,
  Y: 0x8000,
} as const;

const clampInt = (v: number, lo: number, hi: number): number => {
  if (!Number.isFinite(v)) return 0;
  return Math.min(hi, Math.max(lo, Math.round(v)));
};

export function clampPad(s: PadState): PadState {
  return {
    buttons: (Number.isFinite(s.buttons) ? Math.trunc(s.buttons) : 0) & 0xffff,
    lt: clampInt(s.lt, 0, 255),
    rt: clampInt(s.rt, 0, 255),
    lx: clampInt(s.lx, -32768, 32767),
    ly: clampInt(s.ly, -32768, 32767),
    rx: clampInt(s.rx, -32768, 32767),
    ry: clampInt(s.ry, -32768, 32767),
  };
}

const mag2 = (x: number, y: number): number => x * x + y * y;

export function mergePads(a: PadState, b: PadState): PadState {
  const left = mag2(b.lx, b.ly) > mag2(a.lx, a.ly) ? b : a;
  const right = mag2(b.rx, b.ry) > mag2(a.rx, a.ry) ? b : a;
  return {
    buttons: (a.buttons | b.buttons) & 0xffff,
    lt: Math.max(a.lt, b.lt),
    rt: Math.max(a.rt, b.rt),
    lx: left.lx,
    ly: left.ly,
    rx: right.rx,
    ry: right.ry,
  };
}

export function padEquals(a: PadState, b: PadState): boolean {
  return (
    a.buttons === b.buttons &&
    a.lt === b.lt &&
    a.rt === b.rt &&
    a.lx === b.lx &&
    a.ly === b.ly &&
    a.rx === b.rx &&
    a.ry === b.ry
  );
}
