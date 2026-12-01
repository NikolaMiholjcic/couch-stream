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

/** A named set of controls (layout, keys and mouse settings), saved on this laptop only. */
export interface ControlProfile {
  name: string;
  config: ControlsConfig;
}

export const MAX_PROFILES = 20;
export const MAX_PROFILE_NAME = 32;

export function cleanProfileName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\s+/g, ' ');
  if (s.length < 1 || s.length > MAX_PROFILE_NAME || /[\u0000-\u001f\u007f-\u009f]/.test(s)) return null;
  return s;
}

export function parseProfiles(raw: string | null): ControlProfile[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    const out: ControlProfile[] = [];
    for (const p of v) {
      const o = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>;
      const name = cleanProfileName(o.name);
      if (!name || out.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
      out.push({ name, config: parseControls(JSON.stringify(o.config ?? null)) });
      if (out.length >= MAX_PROFILES) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** Saves the controls under a name, replacing a profile with the same name (any case). */
export function upsertProfile(list: ControlProfile[], name: string, config: ControlsConfig): ControlProfile[] | null {
  const clean = cleanProfileName(name);
  if (!clean) return null;
  const copy: ControlsConfig = { layout: config.layout, custom: config.custom ? { ...config.custom } : null, aim: { ...config.aim } };
  const i = list.findIndex((p) => p.name.toLowerCase() === clean.toLowerCase());
  if (i >= 0) return list.map((p, j) => (j === i ? { name: clean, config: copy } : p));
  if (list.length >= MAX_PROFILES) return null;
  return [...list, { name: clean, config: copy }];
}

export function removeProfile(list: ControlProfile[], name: string): ControlProfile[] {
  return list.filter((p) => p.name !== name);
}

/** Same keys and mouse settings (what a player would notice), whatever the layout was called. */
export function sameControls(a: ControlsConfig, b: ControlsConfig): boolean {
  const keys = (c: ControlsConfig) => JSON.stringify(Object.entries(bindingsOf(c)).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
  return keys(a) === keys(b) && a.aim.sensitivity === b.aim.sensitivity && a.aim.antiDeadzone === b.aim.antiDeadzone && a.aim.invertY === b.aim.invertY;
}
