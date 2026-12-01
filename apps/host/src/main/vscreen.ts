import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Helper } from './helper';

/**
 * The virtual screen: a monitor that only exists for capture (Virtual Display Driver,
 * github.com/VirtualDrivers/Virtual-Display-Driver), so a game can run at e.g. 1920×2160 and each
 * half of the split screen is a full 1920×1080 for one player.
 *
 * Changing it needs no admin rights: the driver's settings file is writable by every user and its
 * command pipe accepts everyone. Only the first install asks for admin.
 */

export const VDD_INSTALLER = {
  url: 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.5.2/Virtual.Display.Driver-v25.05.03-setup-x64.exe',
  sha256: 'ca10b85babecfb636c85b3f04d2306968d4f940dd3dd35767f866207bfba846e',
  file: 'Virtual.Display.Driver-v25.05.03-setup-x64.exe',
};
const DEFAULT_DIR = 'C:\\VirtualDisplayDriver';
/** The driver's command pipe: it only exists while the driver is loaded. */
export const VDD_PIPE = 'MTTVirtualDisplayPipe';
const PIPE_DIR = '\\\\.\\pipe\\';

/** Lists the pipes instead of opening ours, so the driver's pipe is not tied up. */
export function driverRunning(): boolean {
  if (process.platform !== 'win32') return false;
  try {
    return readdirSync(PIPE_DIR).some((n) => n.toLowerCase() === VDD_PIPE.toLowerCase());
  } catch {
    return false;
  }
}
export const MIN_W = 640;
export const MIN_H = 480;
export const MAX_W = 7680;
export const MAX_H = 4320;

export interface HelperDisplay {
  device: string;
  adapter: string;
  monitor: string;
  active: boolean;
  primary: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  hz: number;
}

export interface Mode {
  width: number;
  height: number;
  hz: number;
}

export function parseDisplays(text: string): HelperDisplay[] {
  const out: HelperDisplay[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.startsWith('{')) continue;
    try {
      out.push(JSON.parse(line) as HelperDisplay);
    } catch {
      /* skip */
    }
  }
  return out;
}

export function parseModes(text: string): Mode[] {
  const out: Mode[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^(\d+) (\d+) (\d+)$/.exec(line.trim());
    if (m) out.push({ width: Number(m[1]), height: Number(m[2]), hz: Number(m[3]) });
  }
  return out;
}

export const isVirtualDisplay = (d: HelperDisplay): boolean => /virtual display|mttvdd|\bvdd\b/i.test(`${d.adapter} ${d.monitor}`);

export function validSize(w: unknown, h: unknown): boolean {
  return (
    typeof w === 'number' && typeof h === 'number' && Number.isInteger(w) && Number.isInteger(h) &&
    w >= MIN_W && w <= MAX_W && h >= MIN_H && h <= MAX_H && w % 2 === 0 && h % 2 === 0
  );
}

/** Adds a resolution to vdd_settings.xml. Returns the new text, or null when it is already there. */
export function addResolution(xml: string, w: number, h: number, hz: number): string | null {
  for (const m of xml.matchAll(/<resolution>([\s\S]*?)<\/resolution>/g)) {
    const body = m[1]!;
    const rw = /<width>\s*(\d+)\s*<\/width>/.exec(body)?.[1];
    const rh = /<height>\s*(\d+)\s*<\/height>/.exec(body)?.[1];
    if (Number(rw) === w && Number(rh) === h) return null;
  }
  const close = xml.lastIndexOf('</resolutions>');
  if (close < 0) throw new Error('The virtual screen settings file has no resolution list.');
  const entry = `    <resolution>\n            <width>${w}</width>\n            <height>${h}</height>\n            <refresh_rate>${hz}</refresh_rate>\n        </resolution>\n    `;
  return `${xml.slice(0, close)}${entry}${xml.slice(close)}`;
}

/** Best refresh rate for a size: 60 Hz if offered (the stream is 60 fps), else the closest. */
export function pickHz(modes: Mode[], w: number, h: number): number | null {
  const hz = modes.filter((m) => m.width === w && m.height === h).map((m) => m.hz);
  if (hz.length === 0) return null;
  // Otherwise the closest to 60; on a tie the faster one (smoother than 30 Hz).
  return hz.includes(60) ? 60 : hz.sort((a, b) => Math.abs(a - 60) - Math.abs(b - 60) || b - a)[0]!;
}

export interface VScreenInfo {
  /** The driver's files are there (its settings file exists). */
  installed: boolean;
  /** The driver is loaded (its command pipe exists). Files without a running driver mean Windows' prompt was declined or a restart is due. */
  running: boolean;
  /** The virtual monitor is switched on. */
  on: boolean;
  display: HelperDisplay | null;
  busy: string | null;
  error: string | null;
}

const NOT_RUNNING =
  'The virtual screen driver is not running. Click Install again and choose Install when Windows asks "Would you like to install this device software?". If you already did, restart the PC.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class VirtualScreen {
  private info: VScreenInfo = { installed: false, running: false, on: false, display: null, busy: null, error: null };
  private dir: string | null = null;

  constructor(
    private readonly helper: Helper,
    private readonly onChange: () => void,
  ) {}

  get state(): VScreenInfo {
    return { ...this.info };
  }

  async refresh(): Promise<VScreenInfo> {
    this.dir = await findVddDir();
    let display: HelperDisplay | null = null;
    if (this.helper.available()) {
      try {
        display = parseDisplays(await this.helper.run(['displays'])).find((d) => isVirtualDisplay(d) && d.active) ?? null;
      } catch {
        /* keep null */
      }
    }
    this.info = { ...this.info, installed: this.dir !== null, running: this.dir !== null && driverRunning(), on: display !== null, display };
    this.onChange();
    return this.state;
  }

  /** Runs one job at a time, showing what it does; errors end up in the state for the window. */
  private async job(label: string, run: () => Promise<void>): Promise<void> {
    if (this.info.busy) return;
    this.info = { ...this.info, busy: label, error: null };
    this.onChange();
    try {
      await run();
    } catch (e) {
      this.info = { ...this.info, error: (e as Error).message };
    } finally {
      this.info = { ...this.info, busy: null };
      await this.refresh();
    }
  }

  private async pipe(command: string): Promise<void> {
    try {
      await this.helper.run(['vdd', command], 15_000);
    } catch (e) {
      if ((e as Error).message === 'no-pipe') throw new Error(NOT_RUNNING);
      throw e;
    }
  }

  private async waitFor<T>(probe: () => Promise<T | null>, ms: number): Promise<T | null> {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const v = await probe().catch(() => null);
      if (v) return v;
      await sleep(500);
    }
    return null;
  }

  private findActive = async (): Promise<HelperDisplay | null> =>
    parseDisplays(await this.helper.run(['displays'])).find((d) => isVirtualDisplay(d) && d.active) ?? null;

  private async turnOn(): Promise<HelperDisplay> {
    const now = await this.findActive();
    if (now) return now;
    await this.pipe('SETDISPLAYCOUNT 1');
    const d = await this.waitFor(this.findActive, 15_000);
    if (!d) throw new Error('The virtual screen did not come on. In Windows display settings, choose "Extend these displays" for it.');
    return d;
  }

  setOn(on: boolean, size?: { width: number; height: number }): Promise<void> {
    return this.job(on ? 'Turning the virtual screen on…' : 'Turning the virtual screen off…', async () => {
      if (!on) {
        await this.pipe('SETDISPLAYCOUNT 0');
        await this.waitFor(async () => ((await this.findActive()) ? null : true), 10_000);
        return;
      }
      const d = await this.turnOn();
      if (size && (d.width !== size.width || d.height !== size.height)) await this.applySize(size.width, size.height);
    });
  }

  setSize(width: number, height: number): Promise<void> {
    return this.job(`Switching the virtual screen to ${width}×${height}…`, async () => {
      if (!validSize(width, height)) throw new Error(`Pick an even size between ${MIN_W}×${MIN_H} and ${MAX_W}×${MAX_H}.`);
      await this.turnOn();
      await this.applySize(width, height);
    });
  }

  private async applySize(width: number, height: number): Promise<void> {
    let d = await this.turnOn();
    const offered = async (dev: string) => pickHz(parseModes(await this.helper.run(['modes', dev])), width, height);
    let hz = await offered(d.device);
    if (hz === null) {
      // Not in the driver's list yet: add it to the settings file and reload the driver.
      if (!this.dir) throw new Error('The virtual screen settings file was not found.');
      const file = join(this.dir, 'vdd_settings.xml');
      const next = addResolution(readFileSync(file, 'utf8'), width, height, 60);
      if (next !== null) writeFileSync(file, next);
      await this.pipe('RELOAD_DRIVER');
      const found = await this.waitFor(async () => {
        const nd = await this.findActive();
        if (!nd) return null;
        const h = await offered(nd.device);
        return h === null ? null : { nd, h };
      }, 20_000);
      if (!found) throw new Error(`The virtual screen did not offer ${width}×${height} after reloading. Restart the PC and try again.`);
      d = found.nd;
      hz = found.h;
    }
    const code = (await this.helper.run(['mode', d.device, String(width), String(height), String(hz)])).trim();
    if (code !== '0') throw new Error(`Windows refused ${width}×${height} (code ${code}).`);
  }

  makePrimary(device: string): Promise<void> {
    return this.job('Changing the main screen…', async () => {
      const code = (await this.helper.run(['primary', device])).trim();
      if (code !== '0') throw new Error(`Windows refused to change the main screen (code ${code}).`);
    });
  }

  /** Downloads the driver's official installer, checks it, and runs it (Windows asks for admin). */
  install(tmpDir: string): Promise<void> {
    return this.job('Downloading the virtual screen driver…', async () => {
      const res = await fetch(VDD_INSTALLER.url);
      if (!res.ok) throw new Error(`Download failed (${res.status}).`);
      const buf = Buffer.from(await res.arrayBuffer());
      if (createHash('sha256').update(buf).digest('hex') !== VDD_INSTALLER.sha256) throw new Error('The downloaded installer is not the expected file, so it was not run.');
      const file = join(tmpDir, VDD_INSTALLER.file);
      writeFileSync(file, buf);
      this.info = { ...this.info, busy: 'Installing: click Yes, then Install, in the Windows prompts on this PC…' };
      this.onChange();
      const ps = `Start-Process -FilePath '${file.replace(/'/g, "''")}' -ArgumentList '/SILENT','/SUPPRESSMSGBOXES','/NORESTART' -Verb RunAs -Wait`;
      // Windows' "Would you like to install this device software?" box tends to open behind other windows and
      // wait there forever: keep bringing it to the front until the install ends (the person still clicks it).
      const raise = setInterval(() => void this.helper.run(['raise', 'Windows Security'], 3000).catch(() => {}), 3000);
      try {
        await new Promise<void>((resolve, reject) => {
          execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15 * 60_000 }, (err, _out, stderr) => {
            if (err) return reject(new Error(/canceled by the user/i.test(String(stderr)) ? 'The install was cancelled.' : 'The install did not finish.'));
            resolve();
          });
        });
      } finally {
        clearInterval(raise);
      }
      if (!(await findVddDir())) throw new Error('The driver did not install.');
      // The installer reports success even when Windows' device prompt was declined: check the driver really loaded.
      if (!(await this.waitFor(async () => driverRunning() || null, 20_000))) throw new Error(NOT_RUNNING);
    });
  }
}

/** The driver's folder (holds vdd_settings.xml), or null when it is not installed. */
export async function findVddDir(): Promise<string | null> {
  const fromReg = await new Promise<string | null>((resolve) => {
    if (process.platform !== 'win32') return resolve(null);
    execFile('reg', ['query', 'HKLM\\SOFTWARE\\MikeTheTech\\VirtualDisplayDriver', '/v', 'VDDPATH'], { windowsHide: true, timeout: 4000 }, (err, out) => {
      if (err) return resolve(null);
      resolve(/VDDPATH\s+REG_\w+\s+(.+)/i.exec(String(out))?.[1]?.trim() ?? null);
    });
  });
  for (const d of [fromReg, DEFAULT_DIR]) if (d && existsSync(join(d, 'vdd_settings.xml'))) return d;
  return null;
}
