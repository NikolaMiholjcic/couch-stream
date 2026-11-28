import { Btn, NEUTRAL, decodeInput } from '@couch/shared';
import { PadAssigner } from '../src/renderer/input/assign';
import { InputSender } from '../src/renderer/input/sender';

const A = { ...NEUTRAL, buttons: Btn.A };
const B = { ...NEUTRAL, buttons: Btn.B };
const LX = { ...NEUTRAL, lx: 32767 };

describe('PadAssigner', () => {
  test('default: one player, keyboard + first controller merged', () => {
    const a = new PadAssigner();
    expect(a.update([0])).toEqual([[0, 0]]);
    expect(a.players).toEqual([{ keyboard: true, gamepad: 0 }]);
    expect(a.states(LX, (i) => (i === 0 ? A : null))).toEqual([{ ...LX, buttons: Btn.A }]);
  });

  test('a second controller becomes player 2 with its own state', () => {
    const a = new PadAssigner();
    a.update([0]);
    expect(a.update([0, 1])).toEqual([[1, 1]]);
    expect(a.states(NEUTRAL, (i) => (i === 0 ? A : B))).toEqual([A, B]);
  });

  test('two controllers connected at once on a fresh laptop → 2 players', () => {
    const a = new PadAssigner();
    a.update([2, 1]);
    expect(a.players).toEqual([
      { keyboard: true, gamepad: 1 },
      { keyboard: false, gamepad: 2 },
    ]);
  });

  test('keyboardSeparate: keyboard alone is player 1, controllers are players 2+', () => {
    const a = new PadAssigner(true);
    a.update([0, 1]);
    expect(a.players).toEqual([
      { keyboard: true, gamepad: null },
      { keyboard: false, gamepad: 0 },
      { keyboard: false, gamepad: 1 },
    ]);
    expect(a.states(LX, (i) => (i === 0 ? A : B))).toEqual([LX, A, B]);
  });

  test('switching keyboardSeparate re-seats connected controllers', () => {
    const a = new PadAssigner();
    a.update([0]);
    a.setKeyboardSeparate(true, [0]);
    expect(a.players).toHaveLength(2);
    a.setKeyboardSeparate(false, [0]);
    expect(a.players).toEqual([{ keyboard: true, gamepad: 0 }]);
  });

  test('an unplugged controller keeps its player (neutral); a returning controller takes that seat', () => {
    const a = new PadAssigner();
    a.update([0, 1]);
    // Controller 1 battery dies: player 2 stays, reads neutral.
    a.update([0]);
    expect(a.players).toHaveLength(2);
    expect(a.states(NEUTRAL, (i) => (i === 0 ? A : null))).toEqual([A, NEUTRAL]);
    // It comes back with a different index: it takes the orphaned seat instead of adding a player 3.
    expect(a.update([0, 3])).toEqual([[3, 1]]);
    expect(a.players).toHaveLength(2);
  });

  test('at most 4 players; removeLast never removes player 1', () => {
    const a = new PadAssigner(true);
    a.update([0, 1, 2, 3, 4]);
    expect(a.players).toHaveLength(4);
    expect(a.removeLast()).toBe(true);
    expect(a.removeLast()).toBe(true);
    expect(a.removeLast()).toBe(true);
    expect(a.removeLast()).toBe(false);
    expect(a.players).toHaveLength(1);
  });
});

test('sender: multi-pad packets, change in any pad sends immediately', () => {
  let t = 0;
  const sent: { seq: number; n: number }[] = [];
  const s = new InputSender((b) => {
    const m = decodeInput(b)!;
    sent.push({ seq: m.seq, n: m.pads.length });
  }, () => t);
  s.tick([NEUTRAL, NEUTRAL]);
  t = 10;
  s.tick([NEUTRAL, NEUTRAL]);
  s.tick([NEUTRAL, A]);
  s.tick([NEUTRAL, A, NEUTRAL]);
  expect(sent).toEqual([
    { seq: 1, n: 2 },
    { seq: 2, n: 2 },
    { seq: 3, n: 3 },
  ]);
});
