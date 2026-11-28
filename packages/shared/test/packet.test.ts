import { NEUTRAL, decodeInput, encodeInput, encodeInputV1, isInputPacketSize } from '../src/index';

const extreme = { buttons: 0xffff, lt: 255, rt: 0, lx: -32768, ly: 32767, rx: 0, ry: -1 };

test('v2 round-trips one pad with extremes (18 bytes)', () => {
  const buf = encodeInput(4294967295, [extreme]);
  expect(buf.byteLength).toBe(18);
  expect(buf[0]).toBe(2);
  expect(decodeInput(buf)).toEqual({ seq: 4294967295, pads: [extreme] });
});

test('v2 round-trips four pads (54 bytes)', () => {
  const pads = [extreme, NEUTRAL, { ...NEUTRAL, lx: 5 }, { ...NEUTRAL, buttons: 1 }];
  const buf = encodeInput(3, pads);
  expect(buf.byteLength).toBe(54);
  expect(decodeInput(buf)).toEqual({ seq: 3, pads });
});

test('more than 4 pads are truncated, zero pads become one neutral pad', () => {
  expect(decodeInput(encodeInput(1, [NEUTRAL, NEUTRAL, NEUTRAL, NEUTRAL, NEUTRAL]))?.pads).toHaveLength(4);
  expect(decodeInput(encodeInput(1, []))?.pads).toEqual([NEUTRAL]);
});

test('legacy v1 (17 bytes) still decodes as one pad', () => {
  expect(decodeInput(encodeInputV1(9, extreme))).toEqual({ seq: 9, pads: [extreme] });
});

test('rejects wrong length', () => {
  expect(decodeInput(new Uint8Array(16))).toBeNull();
  expect(decodeInput(new Uint8Array(19))).toBeNull();
  expect(decodeInput(new Uint8Array(66))).toBeNull();
});

test('rejects wrong version and a count that does not match the length', () => {
  const b = encodeInput(1, [NEUTRAL]);
  b[0] = 3;
  expect(decodeInput(b)).toBeNull();
  const c = encodeInput(1, [NEUTRAL, NEUTRAL]);
  c[5] = 1;
  expect(decodeInput(c)).toBeNull();
  const d = encodeInputV1(1, NEUTRAL);
  d[0] = 2;
  expect(decodeInput(d)).toBeNull();
});

test('decodes from ArrayBuffer and from an offset view', () => {
  expect(decodeInput(encodeInput(7, [NEUTRAL]).slice().buffer)?.seq).toBe(7);
  const big = new Uint8Array(60);
  big.set(encodeInput(9, [{ ...NEUTRAL, lx: -5 }]), 10);
  expect(decodeInput(big.subarray(10, 28))).toEqual({ seq: 9, pads: [{ ...NEUTRAL, lx: -5 }] });
});

test('isInputPacketSize', () => {
  expect([17, 18, 30, 42, 54].every(isInputPacketSize)).toBe(true);
  expect([0, 6, 16, 19, 66].some(isInputPacketSize)).toBe(false);
});
