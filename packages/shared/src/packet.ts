import { clampPad, type PadState } from './pad';

/**
 * Input wire format. Every packet carries the full state of every controller on the laptop,
 * so a lost or reordered packet is corrected by the next one.
 *
 * v2 (current): u8 version=2 | u32 seq | u8 count (1..4) | count × pad
 * v1 (legacy, still accepted): u8 version=1 | u32 seq | pad                      (17 bytes, one pad)
 * pad (12 bytes): u16 buttons | u8 lt | u8 rt | i16 lx | i16 ly | i16 rx | i16 ry  (little-endian)
 */
export const INPUT_VERSION = 2;
export const MAX_PADS_PER_DEVICE = 4;
const PAD_BYTES = 12;
const V1_SIZE = 5 + PAD_BYTES;
const V2_HEADER = 6;

export const isInputPacketSize = (n: number): boolean =>
  n === V1_SIZE || (n > V2_HEADER && (n - V2_HEADER) % PAD_BYTES === 0 && (n - V2_HEADER) / PAD_BYTES <= MAX_PADS_PER_DEVICE);

function writePad(v: DataView, off: number, s: PadState): void {
  const c = clampPad(s);
  v.setUint16(off, c.buttons, true);
  v.setUint8(off + 2, c.lt);
  v.setUint8(off + 3, c.rt);
  v.setInt16(off + 4, c.lx, true);
  v.setInt16(off + 6, c.ly, true);
  v.setInt16(off + 8, c.rx, true);
  v.setInt16(off + 10, c.ry, true);
}

function readPad(v: DataView, off: number): PadState {
  return {
    buttons: v.getUint16(off, true),
    lt: v.getUint8(off + 2),
    rt: v.getUint8(off + 3),
    lx: v.getInt16(off + 4, true),
    ly: v.getInt16(off + 6, true),
    rx: v.getInt16(off + 8, true),
    ry: v.getInt16(off + 10, true),
  };
}

/** Encodes 1..4 pads. Pads are clamped first. */
export function encodeInput(seq: number, pads: readonly PadState[]): Uint8Array {
  const n = Math.max(1, Math.min(MAX_PADS_PER_DEVICE, pads.length));
  const buf = new Uint8Array(V2_HEADER + n * PAD_BYTES);
  const v = new DataView(buf.buffer);
  v.setUint8(0, INPUT_VERSION);
  v.setUint32(1, seq >>> 0, true);
  v.setUint8(5, n);
  for (let i = 0; i < n; i++) writePad(v, V2_HEADER + i * PAD_BYTES, pads[i] ?? { buttons: 0, lt: 0, rt: 0, lx: 0, ly: 0, rx: 0, ry: 0 });
  return buf;
}

/** Legacy single-pad v1 packet (17 bytes). Kept for tests and old clients. */
export function encodeInputV1(seq: number, s: PadState): Uint8Array {
  const buf = new Uint8Array(V1_SIZE);
  const v = new DataView(buf.buffer);
  v.setUint8(0, 1);
  v.setUint32(1, seq >>> 0, true);
  writePad(v, 5, s);
  return buf;
}

export function decodeInput(buf: ArrayBuffer | Uint8Array): { seq: number; pads: PadState[] } | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (!isInputPacketSize(bytes.byteLength)) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = v.getUint8(0);
  const seq = v.getUint32(1, true);
  if (version === 1 && bytes.byteLength === V1_SIZE) return { seq, pads: [readPad(v, 5)] };
  if (version !== 2) return null;
  const n = v.getUint8(5);
  if (n < 1 || n > MAX_PADS_PER_DEVICE || bytes.byteLength !== V2_HEADER + n * PAD_BYTES) return null;
  const pads: PadState[] = [];
  for (let i = 0; i < n; i++) pads.push(readPad(v, V2_HEADER + i * PAD_BYTES));
  return { seq, pads };
}
