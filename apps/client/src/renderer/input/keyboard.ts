import { LAYOUTS, sanitizeAim, sanitizeBindings, type Bindings, type LayoutName, type MouseAimSettings } from '@couch/shared';

/** Held keys and mouse buttons, by KeyboardEvent.code / "Mouse0".."Mouse4". */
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

const WHEEL_PULSE_MS = 80;
const WHEEL_GAP_MS = 140;

/**
 * The scroll wheel has no "up" event, so each notch becomes a short button press. Trackpads send a
 * stream of wheel events per swipe; one press per WHEEL_GAP_MS keeps a swipe from spamming the button.
 */
export class WheelPulses {
  private until = new Map<string, number>();
  private lastAt = new Map<string, number>();

  wheel(deltaY: number, now: number): void {
    if (deltaY === 0) return;
    const name = deltaY < 0 ? 'WheelUp' : 'WheelDown';
    if (now - (this.lastAt.get(name) ?? -Infinity) < WHEEL_GAP_MS) return;
    this.lastAt.set(name, now);
    this.until.set(name, now + WHEEL_PULSE_MS);
  }

  /** Adds the wheel "buttons" held right now to `into`. */
  addHeld(into: Set<string>, now: number): void {
    for (const [name, t] of this.until) {
      if (now < t) into.add(name);
      else this.until.delete(name);
    }
  }

  clear(): void {
    this.until.clear();
  }
}

export interface ControlsConfig {
  layout: LayoutName;
  /** null = the layout's own bindings. */
  custom: Bindings | null;
  aim: MouseAimSettings;
}

export const DEFAULT_CONTROLS: ControlsConfig = { layout: 'shooter', custom: null, aim: sanitizeAim(null) };

export function bindingsOf(c: ControlsConfig): Bindings {
  return c.custom ?? LAYOUTS[c.layout];
}

/** Mouse aiming needs the pointer locked; only lock it for layouts that use the mouse. */
export function usesMouse(c: ControlsConfig): boolean {
  return c.layout === 'shooter' || Object.keys(bindingsOf(c)).some((k) => k.startsWith('Mouse') || k.startsWith('Wheel'));
}

export function parseControls(raw: string | null): ControlsConfig {
  if (!raw) return { ...DEFAULT_CONTROLS };
  try {
    const o = JSON.parse(raw) as Record<string, unknown>;
    return {
      layout: o.layout === 'classic' ? 'classic' : 'shooter',
      custom: sanitizeBindings(o.custom),
      aim: sanitizeAim(o.aim),
    };
  } catch {
    return { ...DEFAULT_CONTROLS };
  }
}
