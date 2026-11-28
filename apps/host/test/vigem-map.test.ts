import { Btn, NEUTRAL } from '@couch/shared';
import { padToVigem } from '../src/main/vigem';

test('maps full-left stick, LT, A+DPAD_UP', () => {
  const v = padToVigem({ ...NEUTRAL, buttons: Btn.A | Btn.DPAD_UP, lt: 255, lx: -32768 });
  expect(v.leftX).toBe(-1);
  expect(v.leftTrigger).toBe(1);
  expect(v.buttons.A).toBe(true);
  expect(v.buttons.B).toBe(false);
  expect(v.dpadVert).toBe(1);
  expect(v.dpadHorz).toBe(0);
});

test('maps every face/shoulder/thumb button by vigemclient name', () => {
  const v = padToVigem({ ...NEUTRAL, buttons: 0xffff });
  expect(Object.keys(v.buttons).sort()).toEqual(
    ['A', 'B', 'BACK', 'GUIDE', 'LEFT_SHOULDER', 'LEFT_THUMB', 'RIGHT_SHOULDER', 'RIGHT_THUMB', 'START', 'X', 'Y'].sort(),
  );
  expect(Object.values(v.buttons).every(Boolean)).toBe(true);
  // Opposite d-pad directions cancel out.
  expect(v.dpadVert).toBe(0);
  expect(v.dpadHorz).toBe(0);
});

test('neutral maps to zeros, up is positive', () => {
  const v = padToVigem({ ...NEUTRAL, ly: 32767, rx: 16384, buttons: Btn.DPAD_DOWN | Btn.DPAD_LEFT });
  expect(v.leftY).toBe(1);
  expect(v.rightX).toBeCloseTo(0.5, 3);
  expect(v.dpadVert).toBe(-1);
  expect(v.dpadHorz).toBe(-1);
  expect(v.rightTrigger).toBe(0);
});
