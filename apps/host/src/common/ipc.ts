import type { ClientMsg, HostMsg, MouseAimSettings, ViewMode } from '@couch/shared';

/** Types shared by the host main process, preloads and renderers. No Node or DOM imports here. */

export interface PlayerInfo {
  deviceId: string;
  /** Which controller on that laptop (0 = the laptop's first player). */
  padIndex: number;
  name: string;
  slot: number;
  userIndex: number | null;
  connected: boolean;
  lastInputAt: number;
}

export interface PairedDevice {
  deviceId: string;
  name: string;
  pairedAt: number;
}

export interface HostAddress {
  label: string;
  address: string;
  tailscale: boolean;
}

/** Something the host can capture: a whole screen (real or virtual) or one window. */
export interface CaptureSourceInfo {
  /** "screen:<displayId>" or "window:<title>" — stable across restarts, unlike Electron's source ids. */
  key: string;
  label: string;
  kind: 'screen' | 'window';
}

export interface DisplayInfo {
  id: number;
  label: string;
  width: number;
  height: number;
  primary: boolean;
}

export type Fit = 'contain' | 'stretch';

export interface PlayState {
  open: boolean;
  view: ViewMode;
  fit: Fit;
  /** Monitor the Play here window covers. null = the first monitor that is not being captured. */
  displayId: number | null;
  menu: boolean;
}

export type PcPlayerStatus = 'off' | 'starting' | 'armed' | 'captured' | 'error';

export interface PcPlayerState {
  enabled: boolean;
  status: PcPlayerStatus;
  detail: string;
  aim: MouseAimSettings;
}

export const PC_PLAYER_ID = 'this-pc';

export interface HostState {
  pin: string;
  pinLocked: boolean;
  certCode: string;
  port: number;
  addresses: HostAddress[];
  tailscaleName: string | null;
  players: PlayerInfo[];
  paired: PairedDevice[];
  paused: boolean;
  errors: string[];
  sourceKey: string;
  displays: DisplayInfo[];
  play: PlayState;
  pcPlayer: PcPlayerState;
  /** Send each laptop only the part of the screen it shows. */
  crop: boolean;
}

export interface HostApi {
  onSignal(cb: (deviceId: string, m: ClientMsg) => void): void;
  sendSignal(deviceId: string, m: HostMsg): void;
  onPeerOpen(cb: (deviceId: string) => void): void;
  onPeerClose(cb: (deviceId: string) => void): void;
  /** The renderer's peer for this device failed or closed on its own. */
  peerFailed(deviceId: string): void;
  input(deviceId: string, data: ArrayBuffer): void;
  onState(cb: (s: HostState) => void): void;
  kick(deviceId: string): void;
  forget(deviceId: string): void;
  stopEverything(): void;
  resume(): void;
  /** Asks main to push the current state (renderer just loaded). */
  ready(): void;
  listSources(): Promise<CaptureSourceInfo[]>;
  setSource(key: string): void;
  /** Main asks the renderer to capture again (the source changed). */
  onRecapture(cb: () => void): void;
  setPlay(p: Partial<Pick<PlayState, 'open' | 'view' | 'fit' | 'displayId'>>): void;
  setPcPlayer(enabled: boolean): void;
  setAim(aim: MouseAimSettings): void;
  setCrop(on: boolean): void;
}

/** The Play here window's API: it only shows the picture. */
export interface PlayApi {
  onState(cb: (p: PlayState) => void): void;
  onRecapture(cb: () => void): void;
  ready(): void;
}

export const IPC = {
  signal: 'couch:signal',
  sendSignal: 'couch:send-signal',
  peerOpen: 'couch:peer-open',
  peerClose: 'couch:peer-close',
  peerFailed: 'couch:peer-failed',
  input: 'couch:input',
  state: 'couch:state',
  kick: 'couch:kick',
  forget: 'couch:forget',
  stop: 'couch:stop',
  resume: 'couch:resume',
  ready: 'couch:ready',
  listSources: 'couch:list-sources',
  setSource: 'couch:set-source',
  recapture: 'couch:recapture',
  setPlay: 'couch:set-play',
  playState: 'couch:play-state',
  playReady: 'couch:play-ready',
  setPcPlayer: 'couch:set-pc-player',
  setAim: 'couch:set-aim',
  setCrop: 'couch:set-crop',
} as const;
