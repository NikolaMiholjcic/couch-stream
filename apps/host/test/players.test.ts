import { Btn, NEUTRAL, encodeInput, encodeInputV1, type PadState } from '@couch/shared';
import { PlayerManager, type PadDriver, type VirtualPad } from '../src/main/players';

class FakePad implements VirtualPad {
  updates: PadState[] = [];
  unplugged = false;
  constructor(readonly userIndex: number) {}
  update(s: PadState) {
    this.updates.push({ ...s });
  }
  unplug() {
    this.unplugged = true;
  }
  get last() {
    return this.updates.at(-1);
  }
}

class FakeDriver implements PadDriver {
  pads: FakePad[] = [];
  plug() {
    const p = new FakePad(this.pads.length);
    this.pads.push(p);
    return p;
  }
}

let t: number;
let driver: FakeDriver;
let pm: PlayerManager;
beforeEach(() => {
  t = 0;
  driver = new FakeDriver();
  pm = new PlayerManager(driver, () => t);
});

const A = { ...NEUTRAL, buttons: Btn.A };
const B = { ...NEUTRAL, buttons: Btn.B };

test('two devices get slots 1 and 2 and two pads; fifth device denied full', () => {
  expect(pm.join('d1', 'One')).toEqual({ slot: 1 });
  expect(pm.join('d2', 'Two')).toEqual({ slot: 2 });
  expect(driver.pads).toHaveLength(2);
  pm.join('d3', 'Three');
  pm.join('d4', 'Four');
  expect(pm.join('d5', 'Five')).toEqual({ deny: 'full' });
  expect(driver.pads).toHaveLength(4);
  expect(pm.list().map((p) => p.slot)).toEqual([1, 2, 3, 4]);
});

test('freed slot is reused lowest-first', () => {
  pm.join('d1', 'One');
  pm.join('d2', 'Two');
  pm.leave('d1');
  expect(pm.join('d3', 'Three')).toEqual({ slot: 1 });
});

test('applies newer seq, ignores equal/older seq (out-of-order/duplicate)', () => {
  pm.join('d1', 'One');
  pm.input('d1', encodeInput(5, [A]));
  pm.input('d1', encodeInput(4, [B]));
  pm.input('d1', encodeInput(5, [B]));
  expect(driver.pads[0]!.updates).toEqual([A]);
});

test('unchanged state is not re-sent to the driver', () => {
  pm.join('d1', 'One');
  pm.input('d1', encodeInput(1, [A]));
  pm.input('d1', encodeInput(2, [A]));
  expect(driver.pads[0]!.updates).toHaveLength(1);
});

test('stale: no input for 501 ms → pad updated to NEUTRAL once', () => {
  pm.join('d1', 'One');
  pm.input('d1', encodeInput(1, [A]));
  t = 500;
  pm.tick();
  expect(driver.pads[0]!.updates).toEqual([A]);
  t = 501;
  pm.tick();
  t = 700;
  pm.tick();
  expect(driver.pads[0]!.updates).toEqual([A, NEUTRAL]);
  // Input resuming after a freeze applies again.
  pm.input('d1', encodeInput(2, [A]));
  expect(driver.pads[0]!.last).toEqual(A);
});

test('disconnect → NEUTRAL immediately; rejoin within 60 s → same slot, same pad, plug called once total; seq restarts at 1 accepted', () => {
  pm.join('d1', 'One');
  pm.input('d1', encodeInput(100, [A]));
  pm.disconnect('d1');
  expect(driver.pads[0]!.last).toEqual(NEUTRAL);
  expect(pm.list()[0]!.connected).toBe(false);
  // Input while disconnected is ignored.
  pm.input('d1', encodeInput(101, [B]));
  expect(driver.pads[0]!.last).toEqual(NEUTRAL);
  t = 59_000;
  pm.tick();
  expect(pm.join('d1', 'One')).toEqual({ slot: 1 });
  expect(driver.pads).toHaveLength(1);
  expect(driver.pads[0]!.unplugged).toBe(false);
  pm.input('d1', encodeInput(1, [B]));
  expect(driver.pads[0]!.last).toEqual(B);
});

test('disconnected players count toward the 4-player limit', () => {
  for (const d of ['d1', 'd2', 'd3', 'd4']) pm.join(d, d);
  pm.disconnect('d4');
  expect(pm.join('d5', 'Five')).toEqual({ deny: 'full' });
});

test('disconnect + 60 001 ms → unplugged, slot freed', () => {
  const changes = vi.fn();
  pm.onChange(changes);
  pm.join('d1', 'One');
  pm.disconnect('d1');
  t = 60_000;
  pm.tick();
  expect(driver.pads[0]!.unplugged).toBe(false);
  t = 60_001;
  pm.tick();
  expect(driver.pads[0]!.unplugged).toBe(true);
  expect(pm.list()).toEqual([]);
  expect(changes).toHaveBeenCalledTimes(3);
  expect(pm.join('d2', 'Two')).toEqual({ slot: 1 });
});

test('garbage packet (wrong length) ignored, no throw', () => {
  pm.join('d1', 'One');
  expect(() => pm.input('d1', new Uint8Array(3))).not.toThrow();
  expect(() => pm.input('unknown', encodeInput(1, [A]))).not.toThrow();
  expect(driver.pads[0]!.updates).toEqual([]);
});

test('kickAll unplugs every pad', () => {
  pm.join('d1', 'One');
  pm.join('d2', 'Two');
  pm.kickAll();
  expect(driver.pads.every((p) => p.unplugged)).toBe(true);
  expect(pm.list()).toEqual([]);
});

test('a throwing driver does not break the manager', () => {
  const bad: PadDriver = {
    plug: () => ({
      userIndex: null,
      update: () => {
        throw new Error('driver');
      },
      unplug: () => {
        throw new Error('driver');
      },
    }),
  };
  const m = new PlayerManager(bad, () => t);
  m.join('d1', 'One');
  expect(() => m.input('d1', encodeInput(1, [A]))).not.toThrow();
  expect(() => m.kickAll()).not.toThrow();
});

describe('several controllers on one laptop', () => {
  test('a 2-pad packet plugs a second pad in the next free slot; each pad gets its own state', () => {
    pm.join('d1', 'One');
    pm.join('d2', 'Two');
    pm.input('d1', encodeInput(1, [A, B]));
    expect(driver.pads).toHaveLength(3);
    expect(pm.slotsOf('d1')).toEqual([1, 3]);
    expect(driver.pads[0]!.last).toEqual(A);
    expect(driver.pads[2]!.last).toEqual(B);
    expect(pm.list().map((p) => [p.slot, p.name, p.padIndex])).toEqual([
      [1, 'One', 0],
      [2, 'Two', 0],
      [3, 'One (2)', 1],
    ]);
  });

  test('legacy 17-byte packets still drive pad 1', () => {
    pm.join('d1', 'One');
    pm.input('d1', encodeInputV1(1, A));
    expect(driver.pads[0]!.last).toEqual(A);
  });

  test('when the PC is full the extra pad waits (slot 0) and gets a slot once one frees up', () => {
    for (const d of ['d1', 'd2', 'd3', 'd4']) pm.join(d, d);
    pm.input('d1', encodeInput(1, [A, B]));
    expect(pm.slotsOf('d1')).toEqual([1, 0]);
    expect(driver.pads).toHaveLength(4);
    pm.leave('d4');
    expect(pm.slotsOf('d1')).toEqual([1, 4]);
    pm.input('d1', encodeInput(2, [A, B]));
    expect(driver.pads[4]!.last).toEqual(B);
  });

  test('fewer pads in a packet unplugs the extra ones', () => {
    pm.join('d1', 'One');
    pm.input('d1', encodeInput(1, [A, B, A]));
    expect(driver.pads).toHaveLength(3);
    pm.input('d1', encodeInput(2, [A]));
    expect(driver.pads[1]!.unplugged).toBe(true);
    expect(driver.pads[2]!.unplugged).toBe(true);
    expect(pm.slotsOf('d1')).toEqual([1]);
  });

  test('disconnect neutralizes every pad of the laptop; rejoin keeps all of them', () => {
    pm.join('d1', 'One');
    pm.input('d1', encodeInput(1, [A, B]));
    pm.disconnect('d1');
    expect(driver.pads[0]!.last).toEqual(NEUTRAL);
    expect(driver.pads[1]!.last).toEqual(NEUTRAL);
    t = 30_000;
    pm.join('d1', 'One');
    expect(pm.slotsOf('d1')).toEqual([1, 2]);
    expect(driver.pads).toHaveLength(2);
  });

  test('stale input neutralizes every pad; kickAll unplugs every pad', () => {
    pm.join('d1', 'One');
    pm.input('d1', encodeInput(1, [A, B]));
    t = 501;
    pm.tick();
    expect(driver.pads.map((p) => p.last)).toEqual([NEUTRAL, NEUTRAL]);
    pm.kickAll();
    expect(driver.pads.every((p) => p.unplugged)).toBe(true);
  });
});
