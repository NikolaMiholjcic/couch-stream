/** Human-comparable code from a SHA-256 hex fingerprint (colons and case ignored): "ABCD-1234". */
export function shortCode(sha256Hex: string): string {
  const hex = normalizeHex(sha256Hex).toUpperCase();
  return `${hex.slice(0, 4)}-${hex.slice(4, 8)}`;
}

export function base64ToHex(b64: string): string {
  const bin = atob(b64);
  let out = '';
  for (let i = 0; i < bin.length; i++) out += bin.charCodeAt(i).toString(16).padStart(2, '0');
  return out;
}

/** Normalizes "AB:CD:..." or "abcd..." to lowercase hex without separators. */
export function normalizeHex(hex: string): string {
  return hex.replace(/:/g, '').toLowerCase();
}
