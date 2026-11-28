import { NEUTRAL, VIEW_MODES, mergePads, regionOf, shortCode, videoLayout, type ClientMsg, type DenyReason, type ViewMode } from '@couch/shared';
import { authority, parseAddress, type ClientApi, type Fit, type HostRecord } from '../common/ipc';
import { Connection } from './connection';
import { DEFAULT_KEYMAP, KeyTracker, keysToPad, mappedKeys } from './input/keyboard';
import { gamepadToPad, pickGamepad } from './input/gamepad';
import { InputSender } from './input/sender';
import { StatsReader } from './stats';

declare global {
  interface Window {
    client: ClientApi;
  }
}

const api = window.client;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const RETRY_MS = 2000;
const PASSTHROUGH_KEYS = new Set(['F1', 'F3', 'F11']);
const GAME_KEYS = mappedKeys(DEFAULT_KEYMAP);

type Screen = 'connect' | 'confirm' | 'play';

let record: HostRecord | null = null;
let conn: Connection | null = null;
let dc: RTCDataChannel | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let viewMode: ViewMode = 'full';
let fit: Fit = 'contain';
let screen: Screen = 'connect';
let menuOpen = false;
let statsOpen = false;
let stopped = false;

const tracker = new KeyTracker();
const sender = new InputSender((b) => {
  if (dc?.readyState === 'open') dc.send(b as Uint8Array<ArrayBuffer>);
});
const stats = new StatsReader();

// ---------------- screens ----------------

function show(s: Screen): void {
  screen = s;
  for (const id of ['connect', 'confirm', 'play'] as const) $(id).hidden = id !== s;
  if (s !== 'play') {
    tracker.clear();
    setMenu(false);
  }
}

function overlay(text: string | null, actions: { label: string; run: () => void }[] = []): void {
  const o = $('overlay');
  o.hidden = text === null;
  $('overlay-text').textContent = text ?? '';
  $('overlay-actions').replaceChildren(
    ...actions.map((a) => {
      const b = document.createElement('button');
      b.textContent = a.label;
      b.onclick = a.run;
      return b;
    }),
  );
}

function connectError(msg: string): void {
  show('connect');
  $('connect-error').textContent = msg;
  ($('connect-btn') as HTMLButtonElement).disabled = false;
}

// ---------------- pairing ----------------

let pendingPair: { address: string; name: string; pin: string; sha256Hex: string } | null = null;

$<HTMLFormElement>('connect-form').onsubmit = async (e) => {
  e.preventDefault();
  const address = $<HTMLInputElement>('address').value.trim();
  const name = $<HTMLInputElement>('name').value.trim();
  const pin = $<HTMLInputElement>('pin').value.replace(/\s/g, '');
  $('connect-error').textContent = '';
  if (!parseAddress(address)) return connectError('Enter the PC address shown on the host, like 192.168.1.20 or a Tailscale name.');
  if (!name || name.length > 32) return connectError('Enter a name (up to 32 characters).');
  if (!/^\d{6}$/.test(pin)) return connectError('The PIN is the 6 digits shown on the PC.');
  ($('connect-btn') as HTMLButtonElement).disabled = true;
  const probe = await api.probeCert(address);
  if (!probe.ok) return connectError(probe.error);
  pendingPair = { address, name, pin, sha256Hex: probe.sha256Hex };
  $('confirm-code').textContent = shortCode(probe.sha256Hex);
  show('confirm');
};

$('confirm-yes').onclick = async () => {
  const p = pendingPair;
  if (!p) return show('connect');
  await api.trustCert(p.address, p.sha256Hex);
  stopped = false;
  startConnection(p.address, { t: 'pair', pin: p.pin, name: p.name }, true);
};

$('confirm-no').onclick = () => {
  pendingPair = null;
  connectError('The codes did not match, so nothing was sent. Make sure you typed the right address. If you did, someone else on the network may be pretending to be your PC.');
};

// ---------------- connection lifecycle ----------------

function urlFor(address: string): string | null {
  const a = parseAddress(address);
  return a ? `wss://${authority(a.host, a.port)}` : null;
}

function startConnection(address: string, hello: ClientMsg, pairing = false): void {
  const url = urlFor(address);
  if (!url) return connectError('That address does not look right.');
  if (retryTimer) clearTimeout(retryTimer);
  conn?.close();
  dc = null;
  sender.reset();
  stats.reset();
  show('play');
  overlay(pairing ? 'Pairing…' : 'Connecting…');

  const c: Connection = new Connection(url, hello, {
    onPaired: (deviceId, token) => {
      const p = pendingPair;
      if (!p) return;
      record = { address: p.address, certSha256Hex: p.sha256Hex, deviceId, token, name: p.name, viewMode, fit };
      void api.saveRecord(record);
      pendingPair = null;
    },
    onAuthed: (slot) => {
      $('slot').textContent = `Player ${slot}`;
      overlay('Waiting for video…');
    },
    onDenied: (reason) => denied(reason, pairing),
    onKicked: () => {
      stopped = true;
      overlay('The host stopped the session.', [
        { label: 'Reconnect', run: () => reconnectNow() },
        { label: 'Forget this PC', run: () => void forget() },
      ]);
    },
    onStream: (stream) => {
      const v = $<HTMLVideoElement>('video');
      if (v.srcObject !== stream) v.srcObject = stream;
      void v.play().catch(() => {});
      overlay(null);
      layout();
      showHint();
    },
    onInputChannel: (channel) => {
      dc = channel;
      channel.onopen = () => sender.reset();
    },
    onLost: () => {
      if (conn !== c) return;
      scheduleRetry();
    },
  });
  conn = c;
}

function denied(reason: DenyReason, pairing: boolean): void {
  const messages: Record<DenyReason, string> = {
    'bad-pin': 'Wrong PIN. Check the 6 digits on the PC and try again.',
    locked: 'Too many wrong PINs. Wait a minute, then try again.',
    'unknown-device': 'The PC no longer knows this laptop. Pair it again.',
    full: 'The PC already has 4 players.',
    paused: 'The host is paused. Press Resume on the PC.',
  };
  if (pairing || reason === 'bad-pin' || reason === 'locked') return connectError(messages[reason]);
  if (reason === 'unknown-device') {
    void api.clearRecord();
    record = null;
    return connectError(messages[reason]);
  }
  // full / paused: keep trying quietly, the situation can change on the PC.
  overlay(`${messages[reason]} Retrying…`);
  scheduleRetry(true);
}

function scheduleRetry(keepOverlay = false): void {
  dc = null;
  tracker.clear();
  if (stopped || !record) {
    if (!record) connectError('Lost the connection while pairing. Try again.');
    return;
  }
  if (!keepOverlay) overlay('Reconnecting…');
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(reconnectNow, RETRY_MS);
}

function reconnectNow(): void {
  if (!record) return show('connect');
  stopped = false;
  startConnection(record.address, { t: 'auth', deviceId: record.deviceId, token: record.token });
}

async function forget(): Promise<void> {
  stopped = true;
  if (retryTimer) clearTimeout(retryTimer);
  conn?.close(true);
  conn = null;
  await api.clearRecord();
  record = null;
  $<HTMLVideoElement>('video').srcObject = null;
  overlay(null);
  show('connect');
}

window.addEventListener('beforeunload', () => conn?.close(true));

// ---------------- video layout ----------------

function layout(): void {
  const v = $<HTMLVideoElement>('video');
  const stage = $('stage');
  const box = videoLayout(viewMode, v.videoWidth, v.videoHeight, stage.clientWidth, stage.clientHeight, fit);
  v.style.left = `${box.left}px`;
  v.style.top = `${box.top}px`;
  v.style.width = `${box.width}px`;
  v.style.height = `${box.height}px`;
}
window.addEventListener('resize', layout);
$('video').addEventListener('resize', layout);
$('video').addEventListener('loadedmetadata', layout);

function setView(mode: ViewMode, f: Fit = fit): void {
  viewMode = mode;
  fit = f;
  layout();
  renderMenu();
  if (record) {
    record = { ...record, viewMode, fit };
    void api.saveRecord(record);
  }
}

// ---------------- menu (F1) and stats (F3) ----------------

const VIEW_LABELS: Record<ViewMode, string> = {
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

function renderMenu(): void {
  $('views').replaceChildren(
    ...VIEW_MODES.map((m) => {
      const b = document.createElement('button');
      b.className = `view${m === viewMode ? ' active' : ''}`;
      const icon = document.createElement('span');
      icon.className = 'view-icon';
      const r = regionOf(m);
      const fill = document.createElement('span');
      Object.assign(fill.style, { left: `${r.x * 100}%`, top: `${r.y * 100}%`, width: `${r.w * 100}%`, height: `${r.h * 100}%` });
      icon.append(fill);
      b.append(icon, document.createTextNode(VIEW_LABELS[m]));
      b.onclick = () => setView(m);
      return b;
    }),
  );
  $('fit-contain').classList.toggle('active', fit === 'contain');
  $('fit-stretch').classList.toggle('active', fit === 'stretch');
}

function setMenu(open: boolean): void {
  menuOpen = open;
  $('menu').hidden = !open;
  if (open) {
    tracker.clear();
    renderMenu();
  }
}

$('fit-contain').onclick = () => setView(viewMode, 'contain');
$('fit-stretch').onclick = () => setView(viewMode, 'stretch');
$('menu-fullscreen').onclick = () => api.toggleFullscreen();
$('menu-forget').onclick = () => void forget();
$('menu-close').onclick = () => setMenu(false);

setInterval(async () => {
  if (!statsOpen || !conn?.peer) return;
  try {
    const lines = await stats.read(conn.peer);
    $('stats').replaceChildren(
      ...lines.map((l) => {
        const row = document.createElement('div');
        const k = document.createElement('span');
        k.textContent = l.label;
        const v = document.createElement('b');
        v.textContent = l.value;
        row.append(k, v);
        return row;
      }),
    );
  } catch {
    /* peer closed mid-read */
  }
}, 1000);

let hintTimer: ReturnType<typeof setTimeout> | null = null;
function showHint(): void {
  const h = $('hint');
  h.classList.add('visible');
  if (hintTimer) clearTimeout(hintTimer);
  hintTimer = setTimeout(() => h.classList.remove('visible'), 4000);
}

// ---------------- input ----------------

window.addEventListener('keydown', (e) => {
  if (screen !== 'play') return;
  if (e.code === 'F1') {
    e.preventDefault();
    return setMenu(!menuOpen);
  }
  if (e.code === 'F3') {
    e.preventDefault();
    statsOpen = !statsOpen;
    $('stats').hidden = !statsOpen;
    return;
  }
  if (e.code === 'F11') {
    e.preventDefault();
    return api.toggleFullscreen();
  }
  if (menuOpen) {
    if (e.code === 'Escape') setMenu(false);
    return;
  }
  if (PASSTHROUGH_KEYS.has(e.code)) return;
  e.preventDefault();
  if (GAME_KEYS.has(e.code)) tracker.down(e.code);
});
window.addEventListener('keyup', (e) => {
  tracker.up(e.code);
  if (screen === 'play' && !PASSTHROUGH_KEYS.has(e.code)) e.preventDefault();
});
// Focus loss (alt-tab, a notification) never delivers keyup: release everything.
window.addEventListener('blur', () => tracker.clear());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) tracker.clear();
});

setInterval(() => {
  if (screen !== 'play' || dc?.readyState !== 'open') return;
  const keys = menuOpen ? NEUTRAL : keysToPad(tracker.pressed, DEFAULT_KEYMAP);
  const gp = menuOpen || !document.hasFocus() ? null : pickGamepad(navigator.getGamepads());
  sender.tick(gp ? mergePads(keys, gamepadToPad(gp)) : keys);
}, 8);

// ---------------- boot ----------------

async function boot(): Promise<void> {
  $<HTMLInputElement>('name').value = await api.defaultName();
  record = await api.getRecord();
  if (record) {
    viewMode = record.viewMode;
    fit = record.fit;
    $<HTMLInputElement>('address').value = record.address;
    $<HTMLInputElement>('name').value = record.name || $<HTMLInputElement>('name').value;
    reconnectNow();
  } else {
    show('connect');
  }
}
void boot();

// Debug handle for DevTools: couchDebug.pc is the live RTCPeerConnection.
(window as unknown as { couchDebug: unknown }).couchDebug = {
  get pc() {
    return conn?.peer ?? null;
  },
};
