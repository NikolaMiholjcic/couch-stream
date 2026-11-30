import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { MouseStick, NEUTRAL, SHOOTER_BINDINGS, bindingsToPad, type Bindings, type MouseAimSettings, type PadState } from '@couch/shared';

// PS/2 set-1 scan codes → KeyboardEvent.code, so the PC uses the same key names as the laptop app.
const SCAN: Record<number, string> = {
  0x01: 'Escape', 0x0c: 'Minus', 0x0d: 'Equal', 0x0e: 'Backspace', 0x0f: 'Tab', 0x1a: 'BracketLeft', 0x1b: 'BracketRight',
  0x1c: 'Enter', 0x1d: 'ControlLeft', 0x27: 'Semicolon', 0x28: 'Quote', 0x29: 'Backquote', 0x2a: 'ShiftLeft',
  0x2b: 'Backslash', 0x33: 'Comma', 0x34: 'Period', 0x35: 'Slash', 0x36: 'ShiftRight', 0x37: 'NumpadMultiply',
  0x38: 'AltLeft', 0x39: 'Space', 0x3a: 'CapsLock', 0x45: 'NumLock', 0x46: 'ScrollLock', 0x47: 'Numpad7', 0x48: 'Numpad8',
  0x49: 'Numpad9', 0x4a: 'NumpadSubtract', 0x4b: 'Numpad4', 0x4c: 'Numpad5', 0x4d: 'Numpad6', 0x4e: 'NumpadAdd',
  0x4f: 'Numpad1', 0x50: 'Numpad2', 0x51: 'Numpad3', 0x52: 'Numpad0', 0x53: 'NumpadDecimal', 0x56: 'IntlBackslash',
  0x57: 'F11', 0x58: 'F12',
};
const SCAN_EXT: Record<number, string> = {
  0x1c: 'NumpadEnter', 0x1d: 'ControlRight', 0x35: 'NumpadDivide', 0x38: 'AltRight', 0x47: 'Home', 0x48: 'ArrowUp',
  0x49: 'PageUp', 0x4b: 'ArrowLeft', 0x4d: 'ArrowRight', 0x4f: 'End', 0x50: 'ArrowDown', 0x51: 'PageDown', 0x52: 'Insert',
  0x53: 'Delete', 0x5b: 'MetaLeft', 0x5c: 'MetaRight', 0x5d: 'ContextMenu',
};
const LETTER_ROWS: [number, string][] = [
  [0x10, 'QWERTYUIOP'],
  [0x1e, 'ASDFGHJKL'],
  [0x2c, 'ZXCVBNM'],
];
for (const [start, letters] of LETTER_ROWS) [...letters].forEach((l, i) => (SCAN[start + i] = `Key${l}`));
for (let i = 0; i < 10; i++) SCAN[0x02 + i] = `Digit${(i + 1) % 10}`;
for (let i = 0; i < 10; i++) SCAN[0x3b + i] = `F${i + 1}`;

export function scanToCode(scan: number, extended: boolean): string | null {
  return (extended ? SCAN_EXT[scan] : SCAN[scan]) ?? null;
}

export type HelperEvent =
  | { e: 'ready' }
  | { e: 'cap'; on: boolean; why: string }
  | { e: 'key'; code: string; down: boolean }
  | { e: 'move'; dx: number; dy: number }
  | { e: 'button'; name: string; down: boolean }
  | { e: 'kill' }
  | { e: 'err'; text: string };

const MOUSE_NAMES = new Set(['Mouse0', 'Mouse1', 'Mouse2', 'Mouse3', 'Mouse4', 'WheelUp', 'WheelDown']);

export function parseHelperLine(line: string): HelperEvent | null {
  const p = line.trim().split(' ');
  const int = (s: string | undefined) => (s !== undefined && /^-?\d{1,6}$/.test(s) ? Number(s) : null);
  switch (p[0]) {
    case 'ready':
      return { e: 'ready' };
    case 'kill':
      return { e: 'kill' };
    case 'cap':
      return { e: 'cap', on: p[1] === '1', why: p[2] ?? '' };
    case 'k': {
      const sc = int(p[1]);
      if (sc === null) return null;
      const code = scanToCode(sc, p[2] === '1');
      return code ? { e: 'key', code, down: p[3] === '1' } : null;
    }
    case 'm': {
      const dx = int(p[1]);
      const dy = int(p[2]);
      return dx === null || dy === null ? null : { e: 'move', dx, dy };
    }
    case 'b':
      return p[1] && MOUSE_NAMES.has(p[1]) ? { e: 'button', name: p[1], down: p[2] === '1' } : null;
    case 'err':
      return { e: 'err', text: p.slice(1).join(' ') };
    default:
      return null;
  }
}

const WHEEL_PULSE_MS = 80;

/** Pure input state for the PC player: held keys/buttons, wheel pulses and mouse aim → one pad state. */
export class PcInput {
  readonly held = new Set<string>();
  private wheelUntil = new Map<string, number>();
  readonly stick = new MouseStick();

  constructor(public bindings: Bindings = SHOOTER_BINDINGS) {}

  apply(ev: HelperEvent, now: number): void {
    if (ev.e === 'key') {
      if (ev.down) this.held.add(ev.code);
      else this.held.delete(ev.code);
    } else if (ev.e === 'button') {
      if (ev.name.startsWith('Wheel')) this.wheelUntil.set(ev.name, now + WHEEL_PULSE_MS);
      else if (ev.down) this.held.add(ev.name);
      else this.held.delete(ev.name);
    } else if (ev.e === 'move') {
      this.stick.move(ev.dx, ev.dy);
    }
  }

  clear(): void {
    this.held.clear();
    this.wheelUntil.clear();
    this.stick.reset();
  }

  pad(now: number): PadState {
    const pressed = new Set(this.held);
    for (const [name, until] of this.wheelUntil) {
      if (now < until) pressed.add(name);
      else this.wheelUntil.delete(name);
    }
    return bindingsToPad(pressed, this.bindings, this.stick.read(now));
  }
}

export type PcPlayerStatus = 'off' | 'starting' | 'armed' | 'captured' | 'error';

export interface PcPlayerEvents {
  onStatus(status: PcPlayerStatus, detail: string): void;
  onKill(): void;
}

/**
 * [Windows] Runs couch-kbm.exe and turns the PC's keyboard and mouse into one controller state.
 * The helper only captures after the user presses F8 in the game.
 */
export class PcPlayer {
  private child: ChildProcessWithoutNullStreams | null = null;
  private status: PcPlayerStatus = 'off';
  private detail = '';
  readonly input = new PcInput();

  constructor(
    private readonly exe: string,
    private readonly ev: PcPlayerEvents,
  ) {}

  get state(): { status: PcPlayerStatus; detail: string } {
    return { status: this.status, detail: this.detail };
  }

  get captured(): boolean {
    return this.status === 'captured';
  }

  setAim(aim: MouseAimSettings): void {
    this.input.stick.settings = aim;
  }

  start(): void {
    if (this.child) return;
    if (!existsSync(this.exe)) return this.set('error', 'The keyboard/mouse helper is missing from this install.');
    this.set('starting', '');
    const child = spawn(this.exe, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.child = child;
    child.on('error', (e) => {
      if (this.child === child) {
        this.child = null;
        this.set('error', `Could not start the keyboard/mouse helper: ${e.message}`);
      }
    });
    child.on('exit', () => {
      if (this.child !== child) return; // stop() already let it go
      this.child = null;
      this.input.clear();
      if (this.status !== 'error') this.set('error', 'The keyboard/mouse helper stopped (blocked by antivirus?). Untick and tick "Add this PC as a player" to retry.');
    });
    createInterface({ input: child.stdout }).on('line', (line) => this.onLine(line));
    child.stdin.on('error', () => {});
  }

  stop(): void {
    const c = this.child;
    this.child = null;
    this.input.clear();
    this.set('off', '');
    if (!c) return;
    try {
      c.stdin.write('quit\n');
      c.stdin.end();
    } catch {
      /* already gone */
    }
    setTimeout(() => {
      if (c.exitCode === null) c.kill();
    }, 1000);
  }

  /** Stops swallowing input for a moment (e.g. while the Play here menu is open), or resumes. */
  pause(p: boolean): void {
    this.cmd(p ? 'pause' : 'resume');
    if (p) this.input.clear();
  }

  release(): void {
    this.cmd('release');
  }

  pad(now: number): PadState {
    return this.status === 'captured' ? this.input.pad(now) : { ...NEUTRAL };
  }

  private cmd(c: string): void {
    try {
      this.child?.stdin.write(`${c}\n`);
    } catch {
      /* helper gone; exit handler cleans up */
    }
  }

  private onLine(line: string): void {
    const ev = parseHelperLine(line);
    if (!ev) return;
    const now = performance.now();
    switch (ev.e) {
      case 'ready':
        this.cmd('arm');
        return this.set('armed', '');
      case 'cap':
        this.input.clear();
        return this.set(ev.on ? 'captured' : 'armed', ev.why);
      case 'kill':
        this.input.clear();
        return this.ev.onKill();
      case 'err':
        return this.set('error', ev.text);
      default:
        this.input.apply(ev, now);
    }
  }

  private set(s: PcPlayerStatus, detail: string): void {
    this.status = s;
    this.detail = detail;
    this.ev.onStatus(s, detail);
  }
}
