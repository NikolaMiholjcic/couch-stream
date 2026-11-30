import {
  Btn,
  CLASSIC_BINDINGS,
  DEFAULT_AIM,
  MouseStick,
  NEUTRAL,
  SHOOTER_BINDINGS,
  bindingsToPad,
  inputsFor,
  rebind,
  sanitizeAim,
  sanitizeBindings,
} from '../src/index';

const held = (...k: string[]) => new Set(k);

describe('bindingsToPad', () => {
  test('nothing held → neutral', () => expect(bindingsToPad(held(), SHOOTER_BINDINGS)).toEqual(NEUTRAL));
  test('shooter: W+D moves up-right, clicks are the triggers', () => {
    const p = bindingsToPad(held('KeyW', 'KeyD', 'Mouse0', 'Mouse2'), SHOOTER_BINDINGS);
    expect(p).toEqual({ ...NEUTRAL, lx: 32767, ly: 32767, rt: 255, lt: 255 });
  });
  test('shooter: space, ctrl, R, shift, V, Esc', () => {
    const p = bindingsToPad(held('Space', 'ControlLeft', 'KeyR', 'ShiftLeft', 'KeyV', 'Escape'), SHOOTER_BINDINGS);
    expect(p.buttons).toBe(Btn.A | Btn.B | Btn.X | Btn.LS | Btn.RS | Btn.START);
  });
  test('classic keeps the 0.2 layout', () => {
    const p = bindingsToPad(held('KeyZ', 'KeyX', 'ArrowLeft', 'Digit1'), CLASSIC_BINDINGS);
    expect(p).toEqual({ ...NEUTRAL, lt: 255, rt: 255, rx: -32767, buttons: Btn.DPAD_UP });
  });
  test('mouse aim overrides arrow keys while moving', () => {
    const p = bindingsToPad(held('ArrowLeft'), SHOOTER_BINDINGS, { x: 0.5, y: -0.25 });
    expect(p.rx).toBe(16384);
    expect(p.ry).toBe(-8192);
  });
  test('opposite keys cancel', () => expect(bindingsToPad(held('KeyA', 'KeyD'), SHOOTER_BINDINGS).lx).toBe(0));
});

describe('rebind', () => {
  test('replace moves the target to the new input only', () => {
    const b = rebind(SHOOTER_BINDINGS, 'KeyT', 'X');
    expect(inputsFor(b, 'X')).toEqual(['KeyT']);
    expect(b.KeyR).toBeUndefined();
  });
  test('an input points at one target', () => {
    const b = rebind(SHOOTER_BINDINGS, 'Space', 'Y', false);
    expect(b.Space).toBe('Y');
    expect(inputsFor(b, 'A')).toEqual([]);
  });
  test('sanitize drops junk', () => {
    expect(sanitizeBindings({ KeyW: 'LS_UP', '<img>': 'A', KeyQ: 'NOPE' })).toEqual({ KeyW: 'LS_UP' });
    expect(sanitizeBindings('x')).toBeNull();
    expect(sanitizeBindings({})).toBeNull();
  });
});

describe('MouseStick', () => {
  test('no movement → centred', () => {
    const m = new MouseStick();
    expect(m.read(0)).toEqual({ x: 0, y: 0 });
    expect(m.read(8)).toEqual({ x: 0, y: 0 });
  });
  test('small move starts past the game dead zone', () => {
    const m = new MouseStick();
    m.read(0);
    m.move(1, 0);
    const r = m.read(8);
    expect(r.x).toBeGreaterThan(DEFAULT_AIM.antiDeadzone);
    expect(r.x).toBeLessThan(0.4);
    expect(r.y).toBeCloseTo(0);
  });
  test('fast move → full deflection, mouse down → stick down', () => {
    const m = new MouseStick();
    let t = 0;
    m.read(t);
    let r = { x: 0, y: 0 };
    for (let i = 0; i < 20; i++) {
      m.move(0, 40);
      r = m.read((t += 8));
    }
    expect(r.y).toBeLessThan(-0.99);
  });
  test('invert Y flips vertical', () => {
    const m = new MouseStick({ ...DEFAULT_AIM, invertY: true });
    m.read(0);
    m.move(0, 30);
    expect(m.read(8).y).toBeGreaterThan(0);
  });
  test('settles back to centre after the mouse stops', () => {
    const m = new MouseStick();
    let t = 0;
    m.read(t);
    m.move(50, 0);
    m.read((t += 8));
    let r = { x: 1, y: 0 };
    for (let i = 0; i < 40; i++) r = m.read((t += 8));
    expect(r).toEqual({ x: 0, y: 0 });
  });
  test('sanitizeAim clamps', () => {
    expect(sanitizeAim({ sensitivity: 99, antiDeadzone: -1, invertY: 'yes' })).toEqual({ sensitivity: 5, antiDeadzone: 0, invertY: false });
  });
});
