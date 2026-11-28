import { clampPad, type PadState } from './pad';

export const INPUT_VERSION = 1;
export const INPUT_PACKET_SIZE = 17;

/** Layout: u8 version | u32 seq | u16 buttons | u8 lt | u8 rt | i16 lx | i16 ly | i16 rx | i16 ry (little-endian). */
export function encodeInput(seq: number, s: PadState): Uint8Array {
  const c = clampPad(s);
  const buf = new Uint8Array(INPUT_PACKET_SIZE);
  const v = new DataView(buf.buffer);
  v.setUint8(0, INPUT_VERSION);
  v.setUint32(1, seq >>> 0, true);
  v.setUint16(5, c.buttons, true);
  v.setUint8(7, c.lt);
  v.setUint8(8, c.rt);
  v.setInt16(9, c.lx, true);
  v.setInt16(11, c.ly, true);
  v.setInt16(13, c.rx, true);
  v.setInt16(15, c.ry, true);
  return buf;
}

export function decodeInput(buf: ArrayBuffer | Uint8Array): { seq: number; state: PadState } | null {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  if (bytes.byteLength !== INPUT_PACKET_SIZE) return null;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (v.getUint8(0) !== INPUT_VERSION) return null;
  return {
    seq: v.getUint32(1, true),
    state: {
      buttons: v.getUint16(5, true),
      lt: v.getUint8(7),
      rt: v.getUint8(8),
      lx: v.getInt16(9, true),
      ly: v.getInt16(11, true),
      rx: v.getInt16(13, true),
      ry: v.getInt16(15, true),
    },
  };
}
