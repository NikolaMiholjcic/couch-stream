export type ViewMode = 'full' | 'left' | 'right' | 'top' | 'bottom' | 'tl' | 'tr' | 'bl' | 'br';

export const VIEW_MODES: ViewMode[] = ['full', 'left', 'right', 'top', 'bottom', 'tl', 'tr', 'bl', 'br'];

export interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

const REGIONS: Record<ViewMode, Region> = {
  full: { x: 0, y: 0, w: 1, h: 1 },
  left: { x: 0, y: 0, w: 0.5, h: 1 },
  right: { x: 0.5, y: 0, w: 0.5, h: 1 },
  top: { x: 0, y: 0, w: 1, h: 0.5 },
  bottom: { x: 0, y: 0.5, w: 1, h: 0.5 },
  tl: { x: 0, y: 0, w: 0.5, h: 0.5 },
  tr: { x: 0.5, y: 0, w: 0.5, h: 0.5 },
  bl: { x: 0, y: 0.5, w: 0.5, h: 0.5 },
  br: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
};

export function isViewMode(v: unknown): v is ViewMode {
  return typeof v === 'string' && (VIEW_MODES as string[]).includes(v);
}

export function regionOf(mode: ViewMode): Region {
  return { ...REGIONS[mode] };
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

// Rounds to 2 decimals and turns -0 into 0.
const r2 = (v: number): number => Math.round(v * 100) / 100 + 0;

/**
 * Pixel box for a <video> absolutely positioned inside an overflow:hidden container of viewW x viewH,
 * such that the chosen region of the video fills the container.
 */
export function videoLayout(
  mode: ViewMode,
  videoW: number,
  videoH: number,
  viewW: number,
  viewH: number,
  fit: 'contain' | 'stretch',
): Box {
  if (!(videoW > 0 && videoH > 0 && viewW > 0 && viewH > 0)) {
    return { left: 0, top: 0, width: Math.max(0, viewW || 0), height: Math.max(0, viewH || 0) };
  }
  const { x, y, w, h } = REGIONS[mode];
  const rw = w * videoW;
  const rh = h * videoH;
  let sx: number;
  let sy: number;
  if (fit === 'contain') {
    sx = sy = Math.min(viewW / rw, viewH / rh);
  } else {
    sx = viewW / rw;
    sy = viewH / rh;
  }
  return {
    left: r2((viewW - rw * sx) / 2 - x * videoW * sx),
    top: r2((viewH - rh * sy) / 2 - y * videoH * sy),
    width: r2(videoW * sx),
    height: r2(videoH * sy),
  };
}

/** Rounds down to an even number: 4:2:0 video can only be cropped on even pixel boundaries. */
const even = (v: number): number => Math.max(0, Math.floor(v / 2) * 2);

/** Pixel rectangle of a view inside a videoW x videoH frame, on even boundaries (for VideoFrame.visibleRect). */
export function cropRect(mode: ViewMode, videoW: number, videoH: number): Region {
  const { x, y, w, h } = REGIONS[mode];
  const left = even(x * videoW);
  const top = even(y * videoH);
  return {
    x: left,
    y: top,
    w: Math.max(2, Math.min(even(w * videoW), even(videoW - left))),
    h: Math.max(2, Math.min(even(h * videoH), even(videoH - top))),
  };
}

/**
 * Which part of the *received* video the laptop should show. When the PC already cuts the picture to this
 * laptop's view (hostCrop), the whole received frame is shown. Old hosts never cut (hostCrop null).
 */
export function displayRegion(viewMode: ViewMode, hostCrop: ViewMode | null): ViewMode {
  return hostCrop && hostCrop !== 'full' ? 'full' : viewMode;
}
