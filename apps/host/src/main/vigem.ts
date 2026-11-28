import { createRequire } from 'node:module';
import { Btn, type PadState } from '@couch/shared';
import type { PadDriver, VirtualPad } from './players';

export interface VigemReport {
  buttons: Record<string, boolean>;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
  leftTrigger: number;
  rightTrigger: number;
  dpadHorz: number;
  dpadVert: number;
}

// vigemclient's X360 button names. DPAD is driven through the dpadHorz/dpadVert axes.
const BUTTON_MAP: [string, number][] = [
  ['A', Btn.A],
  ['B', Btn.B],
  ['X', Btn.X],
  ['Y', Btn.Y],
  ['LEFT_SHOULDER', Btn.LB],
  ['RIGHT_SHOULDER', Btn.RB],
  ['START', Btn.START],
  ['BACK', Btn.BACK],
  ['LEFT_THUMB', Btn.LS],
  ['RIGHT_THUMB', Btn.RS],
  ['GUIDE', Btn.GUIDE],
];

const STICKS = ['leftX', 'leftY', 'rightX', 'rightY'] as const;

const axis = (v: number): number => Math.max(-1, Math.min(1, v / 32767));
const dir = (pos: boolean, neg: boolean): number => (pos === neg ? 0 : pos ? 1 : -1);

export function padToVigem(s: PadState): VigemReport {
  const buttons: Record<string, boolean> = {};
  for (const [name, bit] of BUTTON_MAP) buttons[name] = (s.buttons & bit) !== 0;
  return {
    buttons,
    leftX: axis(s.lx),
    leftY: axis(s.ly),
    rightX: axis(s.rx),
    rightY: axis(s.ry),
    leftTrigger: Math.max(0, Math.min(1, s.lt / 255)),
    rightTrigger: Math.max(0, Math.min(1, s.rt / 255)),
    dpadHorz: dir((s.buttons & Btn.DPAD_RIGHT) !== 0, (s.buttons & Btn.DPAD_LEFT) !== 0),
    dpadVert: dir((s.buttons & Btn.DPAD_UP) !== 0, (s.buttons & Btn.DPAD_DOWN) !== 0),
  };
}

// Minimal shape of the parts of vigemclient we use.
interface InputLike {
  setValue(v: number | boolean): void;
}
interface X360Like {
  connect(): Error | null;
  disconnect(): Error | null;
  update(): void;
  resetInputs(): void;
  updateMode: 'auto' | 'manual';
  readonly userIndex: number;
  button: Record<string, InputLike>;
  axis: Record<string, InputLike>;
}
interface ClientLike {
  connect(): Error | null;
  createX360Controller(): X360Like;
}

/** [Windows] Real driver backed by ViGEmBus. Loaded lazily so tests and non-Windows machines never touch it. */
export function createVigemDriver(): PadDriver {
  const require = createRequire(import.meta.url);
  const ViGEmClient = require('vigemclient') as new () => ClientLike;
  const client = new ViGEmClient();
  const err = client.connect();
  if (err) throw new Error(`ViGEmBus is not available (is the driver installed?): ${err.message}`);

  return {
    plug(): VirtualPad {
      const c = client.createX360Controller();
      const e = c.connect();
      if (e) throw new Error(`Could not plug a virtual controller: ${e.message}`);
      c.updateMode = 'manual';
      // A freshly plugged pad reports stick drift (lx≈-3356 etc.) until a real report arrives, and
      // vigemclient skips reports whose values look unchanged. Nudge the sticks, then send true neutral.
      for (const k of STICKS) c.axis[k]?.setValue(0.01);
      c.update();
      for (const k of STICKS) c.axis[k]?.setValue(0);
      c.update();
      let plugged = true;
      return {
        get userIndex(): number | null {
          if (!plugged) return null;
          try {
            return c.userIndex;
          } catch {
            return null;
          }
        },
        update(s: PadState): void {
          if (!plugged) return;
          const v = padToVigem(s);
          for (const [name, pressed] of Object.entries(v.buttons)) c.button[name]?.setValue(pressed);
          c.axis.leftX?.setValue(v.leftX);
          c.axis.leftY?.setValue(v.leftY);
          c.axis.rightX?.setValue(v.rightX);
          c.axis.rightY?.setValue(v.rightY);
          c.axis.leftTrigger?.setValue(v.leftTrigger);
          c.axis.rightTrigger?.setValue(v.rightTrigger);
          c.axis.dpadHorz?.setValue(v.dpadHorz);
          c.axis.dpadVert?.setValue(v.dpadVert);
          c.update();
        },
        unplug(): void {
          if (!plugged) return;
          plugged = false;
          try {
            c.resetInputs();
            c.update();
          } finally {
            c.disconnect();
          }
        },
      };
    },
  };
}
