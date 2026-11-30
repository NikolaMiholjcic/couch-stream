import { VIEW_MODES, videoLayout, type ViewMode } from '@couch/shared';
import type { PlayApi, PlayState } from '../common/ipc';

declare global {
  interface Window {
    play: PlayApi;
  }
}

const api = window.play;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>('video');

const LABELS: Record<ViewMode, string> = {
  full: 'Full screen',
  left: 'Left half',
  right: 'Right half',
  top: 'Top half',
  bottom: 'Bottom half',
  tl: 'Top-left',
  tr: 'Top-right',
  bl: 'Bottom-left',
  br: 'Bottom-right',
};

let state: PlayState | null = null;
let stream: MediaStream | null = null;

/** The PC shows its own capture: no network, no encoding, about one frame of delay. */
async function capture(): Promise<void> {
  for (const t of stream?.getTracks() ?? []) t.stop();
  stream = null;
  $('status').hidden = false;
  $('status').textContent = 'Starting…';
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false });
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.contentHint = 'motion';
      track.onended = () => void capture();
    }
    video.srcObject = stream;
    await video.play().catch(() => {});
    $('status').hidden = true;
  } catch (e) {
    $('status').textContent = `Could not capture the screen: ${(e as Error).message}`;
  }
}

function layout(): void {
  if (!state) return;
  const box = videoLayout(state.view, video.videoWidth, video.videoHeight, innerWidth, innerHeight, state.fit);
  video.style.left = `${box.left}px`;
  video.style.top = `${box.top}px`;
  video.style.width = `${box.width}px`;
  video.style.height = `${box.height}px`;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(text: string): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('visible'), 1800);
}

function render(prev: PlayState | null): void {
  if (!state) return;
  layout();
  $('menu').hidden = !state.menu;
  $('views').replaceChildren(
    ...VIEW_MODES.map((m, i) => {
      const li = document.createElement('li');
      li.className = m === state!.view ? 'active' : '';
      const k = document.createElement('kbd');
      k.textContent = String(i + 1);
      li.append(k, ` ${LABELS[m]}`);
      return li;
    }),
  );
  $('fit-label').textContent = state.fit === 'contain' ? 'stretch to fill' : 'keep shape';
  if (prev && prev.view !== state.view && !state.menu) toast(LABELS[state.view]);
}

api.onState((p) => {
  const prev = state;
  state = p;
  render(prev);
});
api.onRecapture(() => void capture());
addEventListener('resize', layout);
video.addEventListener('resize', layout);
video.addEventListener('loadedmetadata', layout);

void capture();
api.ready();
