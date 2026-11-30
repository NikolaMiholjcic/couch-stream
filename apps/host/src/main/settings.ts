import { readFileSync, writeFileSync } from 'node:fs';
import { DEFAULT_AIM, isViewMode, sanitizeAim, type MouseAimSettings, type ViewMode } from '@couch/shared';
import type { Fit } from '../common/ipc';

export interface HostSettings {
  sourceKey: string;
  playView: ViewMode;
  playFit: Fit;
  playDisplayId: number | null;
  aim: MouseAimSettings;
  crop: boolean;
}

export const DEFAULT_SETTINGS: HostSettings = {
  sourceKey: 'screen:primary',
  playView: 'top',
  playFit: 'contain',
  playDisplayId: null,
  aim: DEFAULT_AIM,
  crop: true,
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
  };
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
    return { ...this.value, aim: { ...this.value.aim } };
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
