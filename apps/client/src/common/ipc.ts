import type { ViewMode } from '@couch/shared';

/** Types shared by the client main process, preload and renderer. No Node or DOM imports. */

export type Fit = 'contain' | 'stretch';

export interface HostRecord {
  /** What the user typed: IP or hostname (e.g. a Tailscale MagicDNS name), optionally with :port. */
  address: string;
  certSha256Hex: string;
  deviceId: string;
  token: string;
  name: string;
  viewMode: ViewMode;
  fit: Fit;
}

/**
 * How the laptop plays video. 'lowest': frames show the moment they decode (best on home Wi-Fi).
 * 'smooth': a small adaptive buffer evens out internet hiccups (best over Tailscale from another house).
 * 'auto': lowest for a home-network address, smooth for anything else.
 */
export type LatencySetting = 'auto' | 'lowest' | 'smooth';
export type LatencyMode = 'lowest' | 'smooth';

export interface LatencyInfo {
  setting: LatencySetting;
  /** What this run of the app actually uses (it is fixed at start-up). */
  active: LatencyMode;
}

export type ProbeResult = { ok: true; sha256Hex: string } | { ok: false; error: string };

export interface ClientApi {
  getRecord(): Promise<HostRecord | null>;
  saveRecord(r: HostRecord): Promise<void>;
  clearRecord(): Promise<void>;
  /** Opens a throwaway TLS connection to read the host certificate's SHA-256 (lowercase hex). */
  probeCert(address: string): Promise<ProbeResult>;
  /** After the user confirmed the code: only this certificate is accepted for this address. */
  trustCert(address: string, sha256Hex: string): Promise<void>;
  toggleFullscreen(): void;
  defaultName(): Promise<string>;
  getLatency(): Promise<LatencyInfo>;
  /** Saves the setting; the app restarts (and reconnects) when the mode changes. */
  setLatency(s: LatencySetting): Promise<void>;
}

export const IPC = {
  getRecord: 'couch:get-record',
  saveRecord: 'couch:save-record',
  clearRecord: 'couch:clear-record',
  probeCert: 'couch:probe-cert',
  trustCert: 'couch:trust-cert',
  fullscreen: 'couch:fullscreen',
  defaultName: 'couch:default-name',
  getLatency: 'couch:get-latency',
  setLatency: 'couch:set-latency',
} as const;

export const DEFAULT_PORT = 47800;

/** Splits "host", "host:port", "[v6]:port" or a bare IPv6 literal. */
export function parseAddress(input: string): { host: string; port: number } | null {
  const s = input.trim();
  if (!s || s.length > 255 || /[\s/@?#]/.test(s)) return null;
  let host = s;
  let port = DEFAULT_PORT;
  const v6 = /^\[([0-9a-fA-F:.%\w]+)\](?::(\d+))?$/.exec(s);
  if (v6) {
    host = v6[1]!;
    if (v6[2]) port = Number(v6[2]);
  } else if ((s.match(/:/g) ?? []).length === 1) {
    const [h, p] = s.split(':');
    host = h!;
    port = Number(p);
  }
  if (!host || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { host, port };
}

/** URL authority for a host, bracketing IPv6 literals. */
export function authority(host: string, port: number): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** True for addresses on the home network (not Tailscale, not a name that needs DNS). */
export function isHomeNetworkAddress(address: string): boolean {
  const a = parseAddress(address);
  if (!a) return false;
  const h = a.host.toLowerCase();
  if (h.endsWith('.local') || h === 'localhost' || h === '::1') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (m) {
    const x = Number(m[1]);
    const y = Number(m[2]);
    return x === 10 || x === 127 || (x === 172 && y >= 16 && y <= 31) || (x === 192 && y === 168) || (x === 169 && y === 254);
  }
  // IPv6 link-local or unique-local, except Tailscale's own fd7a:115c:a1e0::/48.
  return /^fe80:/i.test(h) || (/^f[cd][0-9a-f]{2}:/i.test(h) && !/^fd7a:115c:a1e0/i.test(h));
}

export function resolveLatency(setting: LatencySetting, lastAddressHome: boolean): LatencyMode {
  if (setting !== 'auto') return setting;
  return lastAddressHome ? 'lowest' : 'smooth';
}
