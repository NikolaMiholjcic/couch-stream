import type { ClientMsg, HostMsg } from '@couch/shared';

/** Types shared by the host main process, preload and renderer. No Node or DOM imports here. */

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
} as const;
