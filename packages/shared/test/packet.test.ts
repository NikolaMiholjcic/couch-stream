import { NEUTRAL, decodeInput, encodeInput } from '../src/index';

test('round-trips extremes', () => {
  const s = { buttons: 0xffff, lt: 255, rt: 0, lx: -32768, ly: 32767, rx: 0, ry: -1 };
  const buf = encodeInput(4294967295, s);
  expect(buf.byteLength).toBe(17);
  expect(buf[0]).toBe(1);
  expect(decodeInput(buf)).toEqual({ seq: 4294967295, state: s });
});
test('rejects wrong length', () => expect(decodeInput(new Uint8Array(16))).toBeNull());
test('rejects wrong version', () => {
  const b = encodeInput(1, NEUTRAL);
  b[0] = 2;
  expect(decodeInput(b)).toBeNull();
});
test('decodes from ArrayBuffer', () => expect(decodeInput(encodeInput(7, NEUTRAL).slice().buffer)?.seq).toBe(7));
test('decodes a Uint8Array view at a non-zero offset', () => {
  const big = new Uint8Array(40);
  big.set(encodeInput(9, { ...NEUTRAL, lx: -5 }), 10);
  expect(decodeInput(big.subarray(10, 27))).toEqual({ seq: 9, state: { ...NEUTRAL, lx: -5 } });
});
