import { Btn, clampPad, type PadState } from '@couch/shared';

export interface GamepadLike {
  buttons: readonly { pressed: boolean; value: number }[];
  axes: readonly number[];
  connected?: boolean;
  mapping?: string;
}

// W3C "standard" mapping: button index → XUSB bit (6/7 are the analog triggers).
const STANDARD_BUTTONS: [number, number][] = [
  [0, Btn.A],
  [1, Btn.B],
  [2, Btn.X],
  [3, Btn.Y],
  [4, Btn.LB],
  [5, Btn.RB],
  [8, Btn.BACK],
  [9, Btn.START],
  [10, Btn.LS],
  [11, Btn.RS],
  [12, Btn.DPAD_UP],
  [13, Btn.DPAD_DOWN],
  [14, Btn.DPAD_LEFT],
  [15, Btn.DPAD_RIGHT],
  [16, Btn.GUIDE],
];

export function gamepadToPad(gp: GamepadLike): PadState {
  const btn = (i: number) => gp.buttons[i];
  const ax = (i: number) => {
    const v = gp.axes[i];
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  let buttons = 0;
  for (const [i, bit] of STANDARD_BUTTONS) if (btn(i)?.pressed) buttons |= bit;
  return clampPad({
    buttons,
    lt: (btn(6)?.value ?? 0) * 255,
    rt: (btn(7)?.value ?? 0) * 255,
    lx: ax(0) * 32767,
    ly: -ax(1) * 32767,
    rx: ax(2) * 32767,
    ry: -ax(3) * 32767,
  });
}

/** First connected pad with the standard mapping, else the first connected pad, else null. */
export function pickGamepad(pads: readonly (GamepadLike | null)[]): GamepadLike | null {
  const live = pads.filter((p): p is GamepadLike => !!p && p.connected !== false);
  return live.find((p) => p.mapping === 'standard') ?? live[0] ?? null;
}
