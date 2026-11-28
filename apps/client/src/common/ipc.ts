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
}

export const IPC = {
  getRecord: 'couch:get-record',
  saveRecord: 'couch:save-record',
  clearRecord: 'couch:clear-record',
  probeCert: 'couch:probe-cert',
  trustCert: 'couch:trust-cert',
  fullscreen: 'couch:fullscreen',
  defaultName: 'couch:default-name',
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
