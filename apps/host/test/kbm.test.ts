import { Btn, NEUTRAL } from '@couch/shared';
import { PcInput, parseHelperLine, scanToCode } from '../src/main/kbm';
import { DEFAULT_SETTINGS, sanitizeSettings } from '../src/main/settings';

describe('scan codes', () => {
  test('letters, digits, function keys', () => {
    expect(scanToCode(0x11, false)).toBe('KeyW');
    expect(scanToCode(0x1e, false)).toBe('KeyA');
    expect(scanToCode(0x2c, false)).toBe('KeyZ');
    expect(scanToCode(0x02, false)).toBe('Digit1');
    expect(scanToCode(0x0b, false)).toBe('Digit0');
    expect(scanToCode(0x3b, false)).toBe('F1');
    expect(scanToCode(0x44, false)).toBe('F10');
  });
  test('extended keys differ', () => {
    expect(scanToCode(0x1d, false)).toBe('ControlLeft');
    expect(scanToCode(0x1d, true)).toBe('ControlRight');
    expect(scanToCode(0x48, true)).toBe('ArrowUp');
    expect(scanToCode(0x48, false)).toBe('Numpad8');
  });
});

describe('helper lines', () => {
  test('parses events', () => {
    expect(parseHelperLine('k 17 0 1')).toEqual({ e: 'key', code: 'KeyW', down: true });
    expect(parseHelperLine('m -3 12')).toEqual({ e: 'move', dx: -3, dy: 12 });
    expect(parseHelperLine('b Mouse0 1')).toEqual({ e: 'button', name: 'Mouse0', down: true });
    expect(parseHelperLine('cap 0 focus')).toEqual({ e: 'cap', on: false, why: 'focus' });
    expect(parseHelperLine('kill')).toEqual({ e: 'kill' });
  });
  test('rejects junk', () => {
    expect(parseHelperLine('b Evil 1')).toBeNull();
    expect(parseHelperLine('m x y')).toBeNull();
    expect(parseHelperLine('k 9999 0 1')).toBeNull();
    expect(parseHelperLine('')).toBeNull();
  });
});

describe('PcInput', () => {
  test('keys and clicks become a pad', () => {
    const i = new PcInput();
    i.apply({ e: 'key', code: 'KeyW', down: true }, 0);
    i.apply({ e: 'button', name: 'Mouse0', down: true }, 0);
    i.apply({ e: 'key', code: 'Space', down: true }, 0);
    const p = i.pad(8);
    expect(p.ly).toBe(32767);
    expect(p.rt).toBe(255);
    expect(p.buttons).toBe(Btn.A);
  });
  test('wheel is a short Y press', () => {
    const i = new PcInput();
    i.apply({ e: 'button', name: 'WheelUp', down: true }, 100);
    expect(i.pad(120).buttons & Btn.Y).toBeTruthy();
    expect(i.pad(300)).toEqual(NEUTRAL);
  });
  test('mouse movement aims, clear() lets go', () => {
    const i = new PcInput();
    i.pad(0);
    i.apply({ e: 'move', dx: 20, dy: 0 }, 4);
    expect(i.pad(8).rx).toBeGreaterThan(0);
    i.apply({ e: 'key', code: 'KeyW', down: true }, 9);
    i.clear();
    expect(i.pad(16)).toEqual(NEUTRAL);
  });
});

describe('settings', () => {
  test('defaults and bad values', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    const s = sanitizeSettings({ sourceKey: 'http://x', playView: 'nope', playFit: 'stretch', playDisplayId: 1.5, crop: false });
    expect(s.sourceKey).toBe('screen:primary');
    expect(s.playView).toBe('top');
    expect(s.playFit).toBe('stretch');
    expect(s.playDisplayId).toBeNull();
    expect(s.crop).toBe(false);
  });
  test('keeps a window source', () => {
    expect(sanitizeSettings({ sourceKey: 'window:Game: Deluxe' }).sourceKey).toBe('window:Game: Deluxe');
  });
});
