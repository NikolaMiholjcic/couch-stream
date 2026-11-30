import { Btn, NEUTRAL, SHOOTER_BINDINGS, bindingsToPad, decodeInput } from '@couch/shared';
import { DEFAULT_CONTROLS, KeyTracker, WheelPulses, bindingsOf, parseControls, usesMouse } from '../src/renderer/input/keyboard';
import { isHomeNetworkAddress, resolveLatency } from '../src/common/ipc';
import { gamepadToPad, pickGamepad } from '../src/renderer/input/gamepad';
import { InputSender } from '../src/renderer/input/sender';

const keys = (...k: string[]) => new Set(k);

describe('keyboard and mouse', () => {
  test('KeyTracker.clear() after down(KeyW) → neutral (window blur)', () => {
    const t = new KeyTracker();
    t.down('KeyW');
    expect(bindingsToPad(t.pressed, SHOOTER_BINDINGS).ly).toBe(32767);
    t.clear();
    expect(bindingsToPad(t.pressed, SHOOTER_BINDINGS)).toEqual(NEUTRAL);
  });
  test('wheel notch is a short press, a trackpad swipe only presses once', () => {
    const w = new WheelPulses();
    w.wheel(-3, 0);
    w.wheel(-3, 16);
    w.wheel(-3, 32);
    const held = new Set<string>();
    w.addHeld(held, 40);
    expect([...held]).toEqual(['WheelUp']);
    const later = new Set<string>();
    w.addHeld(later, 200);
    expect(later.size).toBe(0);
  });
  test('controls load with defaults and survive junk', () => {
    expect(parseControls(null)).toEqual(DEFAULT_CONTROLS);
    expect(parseControls('{bad json')).toEqual(DEFAULT_CONTROLS);
    const c = parseControls(JSON.stringify({ layout: 'classic', custom: { KeyT: 'A', bad: 1 }, aim: { sensitivity: 2 } }));
    expect(c.layout).toBe('classic');
    expect(c.custom).toEqual({ KeyT: 'A' });
    expect(c.aim.sensitivity).toBe(2);
    expect(bindingsOf(c)).toEqual({ KeyT: 'A' });
  });
  test('shooter layout locks the mouse, keyboard-only does not', () => {
    expect(usesMouse({ ...DEFAULT_CONTROLS, layout: 'shooter' })).toBe(true);
    expect(usesMouse({ ...DEFAULT_CONTROLS, layout: 'classic' })).toBe(false);
    expect(usesMouse({ ...DEFAULT_CONTROLS, layout: 'classic', custom: { Mouse0: 'RT' } })).toBe(true);
  });
});

describe('connection mode', () => {
  test('home addresses vs internet', () => {
    expect(isHomeNetworkAddress('192.168.0.13')).toBe(true);
    expect(isHomeNetworkAddress('10.0.0.5:47800')).toBe(true);
    expect(isHomeNetworkAddress('pc.local')).toBe(true);
    expect(isHomeNetworkAddress('127.0.0.1:47801')).toBe(true);
    expect(isHomeNetworkAddress('100.118.136.101')).toBe(false);
    expect(isHomeNetworkAddress('desktop-x.tail1234.ts.net')).toBe(false);
    expect(isHomeNetworkAddress('[fd7a:115c:a1e0::1]')).toBe(false);
  });
  test('auto picks lowest at home, smooth otherwise', () => {
    expect(resolveLatency('auto', true)).toBe('lowest');
    expect(resolveLatency('auto', false)).toBe('smooth');
    expect(resolveLatency('lowest', false)).toBe('lowest');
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
