import { Btn, NEUTRAL, decodeInput } from '@couch/shared';
import { DEFAULT_KEYMAP, KeyTracker, keysToPad, mappedKeys } from '../src/renderer/input/keyboard';
import { gamepadToPad, pickGamepad } from '../src/renderer/input/gamepad';
import { InputSender } from '../src/renderer/input/sender';

const keys = (...k: string[]) => new Set(k);

describe('keyboard', () => {
  test('W+D → lx 32767, ly 32767', () => {
    expect(keysToPad(keys('KeyW', 'KeyD'), DEFAULT_KEYMAP)).toEqual({ ...NEUTRAL, lx: 32767, ly: 32767 });
  });
  test('S+A → down-left is negative', () => {
    expect(keysToPad(keys('KeyS', 'KeyA'), DEFAULT_KEYMAP)).toEqual({ ...NEUTRAL, lx: -32767, ly: -32767 });
  });
  test('A and D together → lx 0', () => {
    expect(keysToPad(keys('KeyA', 'KeyD'), DEFAULT_KEYMAP).lx).toBe(0);
  });
  test('Space+KeyZ → A pressed, lt 255', () => {
    const p = keysToPad(keys('Space', 'KeyZ'), DEFAULT_KEYMAP);
    expect(p.buttons).toBe(Btn.A);
    expect(p.lt).toBe(255);
  });
  test('arrows drive the right stick, digits the d-pad', () => {
    const p = keysToPad(keys('ArrowUp', 'ArrowLeft', 'Digit1', 'Digit4'), DEFAULT_KEYMAP);
    expect(p).toEqual({ ...NEUTRAL, rx: -32767, ry: 32767, buttons: Btn.DPAD_UP | Btn.DPAD_RIGHT });
  });
  test('KeyTracker.clear() after down(KeyW) → keysToPad equals NEUTRAL (window blur)', () => {
    const t = new KeyTracker();
    t.down('KeyW');
    expect(keysToPad(t.pressed, DEFAULT_KEYMAP).ly).toBe(32767);
    t.clear();
    expect(keysToPad(t.pressed, DEFAULT_KEYMAP)).toEqual(NEUTRAL);
  });
  test('mappedKeys covers sticks, triggers and buttons', () => {
    const m = mappedKeys(DEFAULT_KEYMAP);
    for (const k of ['KeyW', 'ArrowDown', 'KeyZ', 'KeyX', 'Space', 'Tab', 'Digit3']) expect(m.has(k)).toBe(true);
    expect(m.has('F1')).toBe(false);
  });
});

const btns = (n: number, set: Record<number, number> = {}) =>
  Array.from({ length: n }, (_, i) => ({ pressed: (set[i] ?? 0) > 0.5, value: set[i] ?? 0 }));

describe('gamepad', () => {
  test('axes [0,-1,0.5,0] → ly 32767, rx 16384 (rounded)', () => {
    const p = gamepadToPad({ buttons: btns(17), axes: [0, -1, 0.5, 0] });
    expect(p.ly).toBe(32767);
    expect(p.rx).toBe(16384);
    expect(p.lx).toBe(0);
  });
  test('buttons[6].value 0.5 → lt 128; buttons[12] pressed → DPAD_UP', () => {
    const p = gamepadToPad({ buttons: btns(17, { 6: 0.5, 12: 1 }), axes: [0, 0, 0, 0] });
    expect(p.lt).toBe(128);
    expect(p.buttons).toBe(Btn.DPAD_UP);
  });
  test('face buttons, start/back, guide', () => {
    const p = gamepadToPad({ buttons: btns(17, { 0: 1, 3: 1, 8: 1, 9: 1, 16: 1 }), axes: [] });
    expect(p.buttons).toBe(Btn.A | Btn.Y | Btn.BACK | Btn.START | Btn.GUIDE);
  });
  test('gamepad with only 4 buttons does not throw', () => {
    expect(() => gamepadToPad({ buttons: btns(4, { 0: 1 }), axes: [0.2] })).not.toThrow();
    expect(gamepadToPad({ buttons: btns(4, { 0: 1 }), axes: [] }).buttons).toBe(Btn.A);
  });
  test('pickGamepad prefers standard mapping and skips nulls', () => {
    const odd = { buttons: [], axes: [], connected: true, mapping: '' };
    const std = { buttons: [], axes: [], connected: true, mapping: 'standard' };
    expect(pickGamepad([null, odd, std])).toBe(std);
    expect(pickGamepad([null, odd])).toBe(odd);
    expect(pickGamepad([null])).toBeNull();
  });
});

describe('sender', () => {
  test('unchanged state sends once, then again after 100 ms heartbeat; changed state sends at once; seq increments; reset → next seq 1', () => {
    let t = 0;
    const sent: number[] = [];
    const s = new InputSender((b) => sent.push(decodeInput(b)!.seq), () => t);
    s.tick([NEUTRAL]);
    t = 50;
    s.tick([NEUTRAL]);
    expect(sent).toEqual([1]);
    t = 100;
    s.tick([NEUTRAL]);
    expect(sent).toEqual([1, 2]);
    t = 101;
    s.tick([{ ...NEUTRAL, buttons: Btn.A }]);
    expect(sent).toEqual([1, 2, 3]);
    s.reset();
    s.tick([{ ...NEUTRAL, buttons: Btn.A }]);
    expect(sent).toEqual([1, 2, 3, 1]);
  });
});
