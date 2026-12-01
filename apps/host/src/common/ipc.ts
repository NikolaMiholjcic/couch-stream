import type { ClientMsg, GameState, HostMsg, MouseAimSettings, ViewMode } from '@couch/shared';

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

/** The virtual screen (Virtual Display Driver) as the host window shows it. */
export interface VScreenState {
  /** couch-helper.exe is there (Windows) so the virtual screen can be managed at all. */
  supported: boolean;
  installed: boolean;
  /** The driver is loaded; installed but not running means it needs installing again or a restart. */
  running: boolean;
  /** Windows has the virtual monitor (on or off); loaded without one means it needs repairing. */
  present: boolean;
  on: boolean;
  width: number;
  height: number;
  /** It is Windows' main screen (new game windows open there). */
  primary: boolean;
  /** Electron display id, to match it with capture sources. */
  displayId: number | null;
  /** The size it is set to come on at. */
  wanted: { width: number; height: number };
  busy: string | null;
  error: string | null;
}

export interface LibraryGame {
  id: string;
  name: string;
  icon: string | null;
  /** The PC can see when it runs and can close it. */
  tracked: boolean;
  /** Where it starts from, for the host window only (never sent to laptops). */
  where: string;
}

export interface LibraryState {
  games: LibraryGame[];
  game: GameState;
  /** Laptops may start and close games. */
  allowLaunch: boolean;
  /** Milliseconds since "close" was asked, while the game is still closing. */
  closingForMs: number;
}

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
  vscreen: VScreenState;
  library: LibraryState;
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
  vscreenInstall(): void;
  vscreenSet(p: { on?: boolean; width?: number; height?: number }): void;
  /** true: make the virtual screen the main one; false: give it back to the screen that was main before. */
  vscreenPrimary(on: boolean): void;
  /** Full path of a dropped file (drag and drop). */
  pathForFile(file: File): string;
  /** Adds games; resolves with one message per file that could not be added. */
  addGames(paths: string[]): Promise<string[]>;
  /** Opens a file picker and adds the chosen games. */
  browseGames(): Promise<string[]>;
  removeGame(id: string): void;
  renameGame(id: string, name: string): void;
  moveGame(id: string, delta: number): void;
  launchGame(id: string): Promise<string | null>;
  closeGame(force: boolean): Promise<string | null>;
  /** Forget the current game without closing it. */
  clearGame(): void;
  setAllowLaunch(on: boolean): void;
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
  vscreenInstall: 'couch:vscreen-install',
  vscreenSet: 'couch:vscreen-set',
  vscreenPrimary: 'couch:vscreen-primary',
  addGames: 'couch:add-games',
  browseGames: 'couch:browse-games',
  removeGame: 'couch:remove-game',
  renameGame: 'couch:rename-game',
  moveGame: 'couch:move-game',
  launchGame: 'couch:launch-game',
  closeGame: 'couch:close-game',
  clearGame: 'couch:clear-game',
  setAllowLaunch: 'couch:set-allow-launch',
} as const;
