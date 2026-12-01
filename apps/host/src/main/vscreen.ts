import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, win32 } from 'node:path';
import type { Helper } from './helper';

/**
 * The virtual screen: a monitor that only exists for capture (Virtual Display Driver,
 * github.com/VirtualDrivers/Virtual-Display-Driver), so a game can run at e.g. 1920×2160 and each
 * half of the split screen is a full 1920×1080 for one player.
 *
 * Turning it on/off and switching between sizes the driver offers needs no admin rights (it is plain
 * Windows display settings). The install, and a size the driver does not offer yet, ask for admin:
 * the driver only reads its settings file when its device starts, and the driver's own "reload"
 * pipe command does nothing (upstream bug), so the device is restarted instead.
 */

export const VDD_INSTALLER = {
  url: 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/25.5.2/Virtual.Display.Driver-v25.05.03-setup-x64.exe',
  sha256: 'ca10b85babecfb636c85b3f04d2306968d4f940dd3dd35767f866207bfba846e',
  file: 'Virtual.Display.Driver-v25.05.03-setup-x64.exe',
};
/**
 * The driver inside that installer (dated 12/19/2024) loads on Windows 10 but never shows a monitor
 * (upstream issue #364). The project's signed 24.12.24 driver works, so it is installed on top.
 */
export const VDD_DRIVER = {
  url: 'https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/download/24.12.24/Signed-Driver-v24.12.24-x64.zip',
  sha256: 'f93e7ce3d640c83c419b1b72d2c83b2d8e34d83e8b7ba11f3328a40d2da82fa4',
  file: 'Signed-Driver-v24.12.24-x64.zip',
};
/** Sizes added to the driver's list at install, so the split-screen presets switch without admin. */
export const SPLIT_SIZES: readonly (readonly [number, number])[] = [
  [1920, 2160],
  [3840, 1080],
];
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

/** The virtual monitor: the one in use, else one that is connected but switched off (it has a monitor). */
export function pickVirtual(list: HelperDisplay[]): HelperDisplay | null {
  return list.find((d) => isVirtualDisplay(d) && d.active) ?? list.find((d) => isVirtualDisplay(d) && d.monitor !== '') ?? null;
}

/** Where the main screen goes when the virtual one stops being it: the remembered one, else any real one. */
export function pickRealMain(list: HelperDisplay[], preferred: string | null): HelperDisplay | null {
  const real = list.filter((d) => d.active && !isVirtualDisplay(d));
  return real.find((d) => d.device === preferred) ?? real[0] ?? null;
}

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

const psQuote = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** PowerShell that restarts the driver's device so it reads its settings file again (needs admin). */
export const RESTART_SCRIPT = [
  "$d = @(Get-PnpDevice | Where-Object { $_.HardwareID -contains 'Root\\MttVDD' -and $_.Status -eq 'OK' })",
  'foreach ($x in $d) { pnputil /restart-device $x.InstanceId | Out-Null }',
  'if ($d.Count -eq 0) { exit 3 }',
].join('\n');

/**
 * PowerShell for the install (needs admin): the official installer (folder, settings file, device),
 * the split-screen sizes, the 24.12.24 driver on top, one device only, then a device restart.
 */
export function installScript(installer: string, driverZip: string, workDir: string, extra?: { width: number; height: number }): string {
  const all = [...SPLIT_SIZES.map(([w, h]) => `${w}x${h}`)];
  if (extra && validSize(extra.width, extra.height)) all.push(`${extra.width}x${extra.height}`);
  const sizes = [...new Set(all)].map((s) => `'${s}'`).join(',');
  const driverDir = win32.join(workDir, 'vdd-driver');
  return [
    "$ErrorActionPreference = 'Stop'",
    `$p = Start-Process -FilePath ${psQuote(installer)} -ArgumentList '/VERYSILENT','/SUPPRESSMSGBOXES','/NORESTART' -Wait -PassThru`,
    "$dir = (Get-ItemProperty 'HKLM:\\SOFTWARE\\MikeTheTech\\VirtualDisplayDriver' -ErrorAction SilentlyContinue).VDDPATH",
    `if (-not $dir -or -not (Test-Path (Join-Path $dir 'vdd_settings.xml'))) { $dir = ${psQuote(DEFAULT_DIR)} }`,
    "$f = Join-Path $dir 'vdd_settings.xml'",
    'if (Test-Path $f) {',
    '  $x = [IO.File]::ReadAllText($f)',
    `  foreach ($s in @(${sizes})) {`,
    "    $w, $h = $s.Split('x')",
    "    if ($x -notmatch \"<width>\\s*$w\\s*</width>\\s*<height>\\s*$h\\s*</height>\") { $x = $x.Replace('</resolutions>', \"<resolution><width>$w</width><height>$h</height><refresh_rate>60</refresh_rate></resolution></resolutions>\") }",
    '  }',
    '  [IO.File]::WriteAllText($f, $x)',
    '}',
    `Expand-Archive -LiteralPath ${psQuote(driverZip)} -DestinationPath ${psQuote(driverDir)} -Force`,
    `pnputil /add-driver ${psQuote(win32.join(driverDir, 'MttVDD.inf'))} /install | Out-Null`,
    // Keep one device (a declined earlier install can leave a second, driverless one), the working one first.
    "$d = @(Get-PnpDevice | Where-Object { $_.HardwareID -contains 'Root\\MttVDD' } | Sort-Object { $_.Status -ne 'OK' })",
    '$d | Select-Object -Skip 1 | ForEach-Object { pnputil /remove-device $_.InstanceId | Out-Null }',
    'if ($d.Count -gt 0) { pnputil /restart-device $d[0].InstanceId | Out-Null }',
  ].join('\n');
}

/** Runs PowerShell as admin (Windows shows its prompt) and waits for it. */
function runElevated(script: string, timeoutMs: number): Promise<void> {
  const encoded = Buffer.from(`try {\n${script}\n} catch { exit 1 }`, 'utf16le').toString('base64');
  const ps =
    `$p = Start-Process -FilePath powershell.exe -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${encoded}' ` +
    '-Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode';
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: timeoutMs }, (err, _out, stderr) => {
      if (!err) return resolve();
      if (/canceled by the user|cancelled by the user/i.test(String(stderr))) return reject(new Error('Windows asked for admin and it was not allowed, so nothing changed.'));
      reject(new Error('It did not finish (Windows reported an error).'));
    });
  });
}

async function download(item: { url: string; sha256: string; file: string }, dir: string): Promise<string> {
  const res = await fetch(item.url);
  if (!res.ok) throw new Error(`Download failed (${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (createHash('sha256').update(buf).digest('hex') !== item.sha256) throw new Error('A downloaded file is not the expected one, so nothing was run.');
  const file = join(dir, item.file);
  writeFileSync(file, buf);
  return file;
}

export interface VScreenInfo {
  /** The driver's files are there (its settings file exists). */
  installed: boolean;
  /** The driver is loaded (its command pipe exists). */
  running: boolean;
  /** Windows has the virtual monitor (on or off). Loaded without one means the driver needs repairing. */
  present: boolean;
  /** The virtual monitor is switched on. */
  on: boolean;
  /** The virtual monitor while it is on. */
  display: HelperDisplay | null;
  busy: string | null;
  error: string | null;
}

const NO_MONITOR =
  'Windows has not shown the virtual screen. Click Repair (Windows asks for admin). If it still does not show, restart the PC once.';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class VirtualScreen {
  private info: VScreenInfo = { installed: false, running: false, present: false, on: false, display: null, busy: null, error: null };
  private dir: string | null = null;

  /** `preferredMain` names the real monitor to make the main screen again when the virtual one turns off. */
  constructor(
    private readonly helper: Helper,
    private readonly onChange: () => void,
    private readonly preferredMain: () => string | null = () => null,
  ) {}

  get state(): VScreenInfo {
    return { ...this.info };
  }

  private async list(): Promise<HelperDisplay[]> {
    return parseDisplays(await this.helper.run(['displays']));
  }

  async refresh(): Promise<VScreenInfo> {
    this.dir = await findVddDir();
    let virt: HelperDisplay | null = null;
    if (this.helper.available()) virt = pickVirtual(await this.list().catch(() => []));
    this.info = {
      ...this.info,
      installed: this.dir !== null,
      running: this.dir !== null && driverRunning(),
      present: virt !== null,
      on: virt?.active ?? false,
      display: virt?.active ? virt : null,
    };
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

  private setBusy(label: string): void {
    this.info = { ...this.info, busy: label };
    this.onChange();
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

  private async virtual(): Promise<HelperDisplay> {
    const d = pickVirtual(await this.list());
    if (!d) throw new Error(NO_MONITOR);
    return d;
  }

  private async offeredHz(device: string, w: number, h: number): Promise<number | null> {
    return pickHz(parseModes(await this.helper.run(['modes', device])), w, h);
  }

  private async code(args: string[], what: string): Promise<void> {
    const code = (await this.helper.run(args)).trim();
    if (code !== '0') throw new Error(`Windows refused to ${what} (code ${code}).`);
  }

  /** Switches it on (like "Extend these displays"), at `size` when the driver offers it. */
  private async attach(size?: { width: number; height: number }): Promise<HelperDisplay> {
    const d = await this.virtual();
    if (d.active) return d;
    let w = 1920;
    let h = 1080;
    let hz = size ? await this.offeredHz(d.device, size.width, size.height) : null;
    if (size && hz !== null) ({ width: w, height: h } = size);
    else hz = (await this.offeredHz(d.device, w, h)) ?? 60;
    await this.code(['attach', d.device, String(w), String(h), String(hz)], 'turn the virtual screen on');
    const on = await this.waitFor(async () => {
      const v = pickVirtual(await this.list());
      return v?.active ? v : null;
    }, 10_000);
    if (!on) throw new Error('The virtual screen did not come on.');
    return on;
  }

  setOn(on: boolean, size?: { width: number; height: number }): Promise<void> {
    return this.job(on ? 'Turning the virtual screen on…' : 'Turning the virtual screen off…', async () => {
      if (on) {
        const d = await this.attach(size);
        if (size && (d.width !== size.width || d.height !== size.height)) await this.applySize(size.width, size.height);
        return;
      }
      const list = await this.list();
      const d = pickVirtual(list);
      if (!d?.active) return;
      // Windows can't switch off its main screen: hand that back to a real monitor first.
      if (d.primary) {
        const real = pickRealMain(list, this.preferredMain());
        if (!real) throw new Error('Connect a real monitor before turning the virtual screen off.');
        await this.code(['primary', real.device], 'change the main screen');
      }
      await this.code(['detach', d.device], 'turn the virtual screen off');
    });
  }

  setSize(width: number, height: number): Promise<void> {
    return this.job(`Switching the virtual screen to ${width}×${height}…`, async () => {
      if (!validSize(width, height)) throw new Error(`Pick an even size between ${MIN_W}×${MIN_H} and ${MAX_W}×${MAX_H}.`);
      await this.attach({ width, height });
      await this.applySize(width, height);
    });
  }

  private async applySize(width: number, height: number): Promise<void> {
    let d = await this.attach();
    let hz = await this.offeredHz(d.device, width, height);
    if (hz === null) {
      // Not in the driver's list yet: add it to the settings file and restart the driver's device.
      if (!this.dir) throw new Error('The virtual screen settings file was not found.');
      const file = join(this.dir, 'vdd_settings.xml');
      const next = addResolution(readFileSync(file, 'utf8'), width, height, 60);
      if (next !== null) writeFileSync(file, next);
      this.setBusy(`Adding ${width}×${height}: click Yes in the Windows prompt on this PC…`);
      await runElevated(RESTART_SCRIPT, 5 * 60_000);
      this.setBusy(`Switching the virtual screen to ${width}×${height}…`);
      const found = await this.waitFor(async () => {
        const v = pickVirtual(await this.list());
        if (!v) return null;
        const h = await this.offeredHz(v.device, width, height);
        return h === null ? null : { v, h };
      }, 30_000);
      if (!found) throw new Error(`The virtual screen did not offer ${width}×${height} after restarting. Restart the PC and try again.`);
      d = found.v.active ? found.v : await this.attach();
      hz = found.h;
    }
    if (d.width === width && d.height === height && d.hz === hz) return;
    await this.code(['mode', d.device, String(width), String(height), String(hz)], `use ${width}×${height}`);
  }

  makePrimary(device: string): Promise<void> {
    return this.job('Changing the main screen…', async () => {
      await this.code(['primary', device], 'change the main screen');
    });
  }

  /** Downloads the driver's official installer and the working driver, checks both, and installs them (Windows asks for admin). */
  /** `size` (the size it should come on at) is added to the driver's list too, so no second admin prompt is needed. */
  install(tmpDir: string, size?: { width: number; height: number }): Promise<void> {
    return this.job('Downloading the virtual screen driver…', async () => {
      const installer = await download(VDD_INSTALLER, tmpDir);
      const driver = await download(VDD_DRIVER, tmpDir);
      this.setBusy('Installing: click Yes, then Install, in the Windows prompts on this PC…');
      // Windows' "Would you like to install this device software?" box tends to open behind other windows and
      // wait there forever: keep bringing it to the front until the install ends (the person still clicks it).
      const raise = setInterval(() => void this.helper.run(['raise', 'Windows Security'], 3000).catch(() => {}), 3000);
      try {
        await runElevated(installScript(installer, driver, tmpDir, size), 15 * 60_000);
      } finally {
        clearInterval(raise);
      }
      if (!(await findVddDir())) throw new Error('The driver did not install.');
      this.setBusy('Waiting for Windows to show the virtual screen…');
      if (!(await this.waitFor(async () => pickVirtual(await this.list()), 30_000))) {
        throw new Error(driverRunning() ? NO_MONITOR : 'The driver did not load. Click Repair and choose Install when Windows asks "Would you like to install this device software?".');
      }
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
