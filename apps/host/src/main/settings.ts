import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_AIM, isViewMode, sanitizeAim, type MouseAimSettings, type ViewMode } from '@couch/shared';
import type { Fit } from '../common/ipc';
import { validSize } from './vscreen';

export interface HostSettings {
  sourceKey: string;
  playView: ViewMode;
  playFit: Fit;
  playDisplayId: number | null;
  aim: MouseAimSettings;
  crop: boolean;
  /** Laptops may start and close games from the library. */
  allowLaunch: boolean;
  /** Size the virtual screen is set to. */
  vscreenSize: { width: number; height: number };
  /** The real screen that was main before the virtual screen took over (to give it back). */
  previousPrimary: string | null;
}

export const DEFAULT_SETTINGS: HostSettings = {
  sourceKey: 'screen:primary',
  playView: 'top',
  playFit: 'contain',
  playDisplayId: null,
  aim: DEFAULT_AIM,
  crop: true,
  allowLaunch: true,
  vscreenSize: { width: 1920, height: 2160 },
  previousPrimary: null,
};

export function sanitizeSettings(v: unknown): HostSettings {
  const o = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_SETTINGS;
  return {
    sourceKey: typeof o.sourceKey === 'string' && /^(screen|window):.{1,200}$/s.test(o.sourceKey) ? o.sourceKey : d.sourceKey,
    playView: isViewMode(o.playView) ? o.playView : d.playView,
    playFit: o.playFit === 'stretch' ? 'stretch' : 'contain',
    playDisplayId: typeof o.playDisplayId === 'number' && Number.isInteger(o.playDisplayId) ? o.playDisplayId : null,
    aim: sanitizeAim(o.aim),
    crop: typeof o.crop === 'boolean' ? o.crop : d.crop,
    allowLaunch: typeof o.allowLaunch === 'boolean' ? o.allowLaunch : d.allowLaunch,
    vscreenSize: sanitizeSize(o.vscreenSize) ?? d.vscreenSize,
    previousPrimary: typeof o.previousPrimary === 'string' && /^\\\\\.\\DISPLAY\d{1,3}$/.test(o.previousPrimary) ? o.previousPrimary : null,
  };
}

function sanitizeSize(v: unknown): { width: number; height: number } | null {
  if (typeof v !== 'object' || v === null) return null;
  const { width, height } = v as Record<string, unknown>;
  return validSize(width, height) ? { width: width as number, height: height as number } : null;
}

/** Small JSON settings file in the host's data folder. */
export class SettingsStore {
  private value: HostSettings;

  constructor(private readonly file: string) {
    let raw: unknown = null;
    try {
      raw = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      /* first run or unreadable: defaults */
    }
    this.value = sanitizeSettings(raw);
  }

  get(): HostSettings {
    return { ...this.value, aim: { ...this.value.aim }, vscreenSize: { ...this.value.vscreenSize } };
  }

  update(patch: Partial<HostSettings>): HostSettings {
    this.value = sanitizeSettings({ ...this.value, ...patch });
    try {
      writeFileSync(this.file, JSON.stringify(this.value, null, 2));
    } catch {
      /* not fatal: the setting just won't survive a restart */
    }
    return this.get();
  }
}
