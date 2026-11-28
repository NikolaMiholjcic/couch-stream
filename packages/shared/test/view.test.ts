import { VIEW_MODES, regionOf, videoLayout } from '../src/index';

// 1920x1080 stream on a 1440x900 laptop
test('full contain', () => expect(videoLayout('full', 1920, 1080, 1920, 1080, 'contain')).toEqual({ left: 0, top: 0, width: 1920, height: 1080 }));
test('left half contain', () => expect(videoLayout('left', 1920, 1080, 1440, 900, 'contain')).toEqual({ left: 320, top: 0, width: 1600, height: 900 }));
test('right half contain', () => expect(videoLayout('right', 1920, 1080, 1440, 900, 'contain')).toEqual({ left: -480, top: 0, width: 1600, height: 900 }));
test('br quarter stretch', () => expect(videoLayout('br', 1920, 1080, 1440, 900, 'stretch')).toEqual({ left: -1440, top: -900, width: 2880, height: 1800 }));
test('zero-size video returns full-size box without NaN', () => {
  const r = videoLayout('left', 0, 0, 1440, 900, 'contain');
  expect(Object.values(r).every(Number.isFinite)).toBe(true);
  expect(r).toEqual({ left: 0, top: 0, width: 1440, height: 900 });
});
test('9 modes, regions inside the unit square', () => {
  expect(VIEW_MODES).toEqual(['full', 'left', 'right', 'top', 'bottom', 'tl', 'tr', 'bl', 'br']);
  for (const m of VIEW_MODES) {
    const r = regionOf(m);
    expect(r.x + r.w).toBeLessThanOrEqual(1);
    expect(r.y + r.h).toBeLessThanOrEqual(1);
  }
});
