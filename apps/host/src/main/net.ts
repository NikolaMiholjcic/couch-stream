import { isIPv4, isIPv6 } from 'node:net';

const V4_RANGES: [number, number][] = [
  [0x0a000000, 8], // 10.0.0.0/8
  [0xac100000, 12], // 172.16.0.0/12
  [0xc0a80000, 16], // 192.168.0.0/16
  [0xa9fe0000, 16], // 169.254.0.0/16 link-local
  [0x64400000, 10], // 100.64.0.0/10 CGNAT, used by Tailscale
  [0x7f000000, 8], // 127.0.0.0/8 loopback
];

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, o) => ((acc << 8) | Number(o)) >>> 0, 0);
}

function v4Allowed(ip: string): boolean {
  const n = v4ToInt(ip);
  return V4_RANGES.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === base;
  });
}

/** Expands an IPv6 address into 8 16-bit groups. Handles "::" and an embedded IPv4 tail. */
function v6Groups(ip: string): number[] | null {
  let addr = (ip.split('%')[0] ?? '').toLowerCase();
  // Rewrite an embedded IPv4 tail ("::ffff:1.2.3.4") as two hex groups.
  const lastColon = addr.lastIndexOf(':');
  const maybeV4 = addr.slice(lastColon + 1);
  if (isIPv4(maybeV4)) {
    const n = v4ToInt(maybeV4);
    addr = `${addr.slice(0, lastColon + 1)}${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const parts = addr.split('::');
  if (parts.length > 2) return null;
  const split = (s: string | undefined): string[] => (s ? s.split(':') : []);
  const head = split(parts[0]);
  const rest = split(parts[1]);
  const fill = 8 - head.length - rest.length;
  if (parts.length === 1 ? fill !== 0 : fill < 1) return null;
  const hex = [...head, ...Array<string>(parts.length === 2 ? fill : 0).fill('0'), ...rest];
  if (!hex.every((h) => /^[0-9a-f]{1,4}$/.test(h))) return null;
  return hex.map((h) => parseInt(h, 16));
}

/**
 * True for private, link-local, loopback and Tailscale (100.64/10, fd7a:115c:a1e0::/48 is inside fc00::/7)
 * addresses, including IPv4-mapped IPv6 forms. Everything else is refused before a single byte is read.
 */
export function isLanAddress(ip: string | undefined): boolean {
  if (!ip) return false;
  if (isIPv4(ip)) return v4Allowed(ip);
  if (!isIPv6(ip)) return false;
  const g = v6Groups(ip);
  if (!g) return false;
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  // ::ffff:a.b.c.d (IPv4-mapped)
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return v4Allowed(`${g6 >>> 8}.${g6 & 0xff}.${g7 >>> 8}.${g7 & 0xff}`);
  }
  // ::1
  if (g.slice(0, 7).every((x) => x === 0) && g7 === 1) return true;
  // fc00::/7 unique local
  if ((g0 & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfe80) return true;
  return false;
}
