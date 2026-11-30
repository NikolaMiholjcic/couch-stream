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

import { cropRect, displayRegion } from '../src/index';
test('cropRect halves of 1920x2160 are 1920x1080', () => {
  expect(cropRect('top', 1920, 2160)).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
  expect(cropRect('bottom', 1920, 2160)).toEqual({ x: 0, y: 1080, w: 1920, h: 1080 });
});
test('cropRect stays on even pixels for odd sizes', () => {
  const r = cropRect('right', 1366, 767);
  for (const v of Object.values(r)) expect(v % 2).toBe(0);
  expect(r.x + r.w).toBeLessThanOrEqual(1366);
  expect(r.y + r.h).toBeLessThanOrEqual(767);
});
test('displayRegion shows the whole frame once the host crops', () => {
  expect(displayRegion('top', 'top')).toBe('full');
  expect(displayRegion('top', null)).toBe('top');
  expect(displayRegion('top', 'full')).toBe('top');
});
