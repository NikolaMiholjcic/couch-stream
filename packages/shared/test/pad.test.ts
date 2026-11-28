import { Btn, NEUTRAL, clampPad, mergePads, padEquals } from '../src/index';

test('mergePads ORs buttons, maxes triggers, keeps larger stick', () => {
  const a = { ...NEUTRAL, buttons: Btn.A, lt: 10, lx: 1000, ly: 0 };
  const b = { ...NEUTRAL, buttons: Btn.B, lt: 200, lx: -30000, ly: 5 };
  expect(mergePads(a, b)).toEqual({ ...NEUTRAL, buttons: Btn.A | Btn.B, lt: 200, lx: -30000, ly: 5 });
});

test('mergePads takes each stick pair independently', () => {
  const a = { ...NEUTRAL, lx: 20000, ly: 20000, rx: 1, ry: 1 };
  const b = { ...NEUTRAL, lx: 100, ly: 0, rx: -32767, ry: 0 };
  expect(mergePads(a, b)).toEqual({ ...NEUTRAL, lx: 20000, ly: 20000, rx: -32767, ry: 0 });
});

test('clampPad clamps and rounds', () => {
  expect(clampPad({ buttons: 0x1ffff, lt: 300, rt: -4, lx: 40000, ly: -40000, rx: 1.6, ry: 0 }))
    .toEqual({ buttons: 0xffff, lt: 255, rt: 0, lx: 32767, ly: -32768, rx: 2, ry: 0 });
});

test('clampPad turns NaN into 0', () => {
  expect(clampPad({ ...NEUTRAL, lx: Number.NaN, lt: Number.NaN })).toEqual(NEUTRAL);
});

test('padEquals', () => {
  expect(padEquals(NEUTRAL, { ...NEUTRAL })).toBe(true);
  expect(padEquals(NEUTRAL, { ...NEUTRAL, ry: 1 })).toBe(false);
});
