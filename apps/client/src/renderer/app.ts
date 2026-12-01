import {
  MouseStick,
  NEUTRAL,
  PAD_TARGETS,
  TARGET_LABELS,
  VIEW_MODES,
  bindingsToPad,
  displayRegion,
  inputLabel,
  inputsFor,
  rebind,
  regionOf,
  shortCode,
  videoLayout,
  type ClientMsg,
  type DenyReason,
  type GameInfo,
  type GameState,
  type LayoutName,
  type PadTarget,
  type ViewMode,
} from '@couch/shared';
import { authority, parseAddress, type ClientApi, type Fit, type HostRecord, type LatencyInfo, type LatencySetting } from '../common/ipc';
import { Connection } from './connection';
import {
  KeyTracker,
  WheelPulses,
  bindingsOf,
  parseControls,
  parseProfiles,
  removeProfile,
  sameControls,
  upsertProfile,
  usesMouse,
  type ControlProfile,
} from './input/keyboard';
import { gamepadToPad } from './input/gamepad';
import { PadAssigner } from './input/assign';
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
const PASSTHROUGH_KEYS = new Set(['F1', 'F2', 'F3', 'F4', 'F11']);
/** After asking a game to close, offer "force close" once it has had this long. */
const FORCE_CLOSE_AFTER_MS = 10_000;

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
/** PC player slot for each local player, as last reported by the host. */
let pcSlots: number[] = [];
/** The part of the screen the PC actually sends us (null: an older host that always sends everything). */
let hostCrop: ViewMode | null = null;
let controls = parseControls(localStorage.getItem('controls'));
let profiles: ControlProfile[] = parseProfiles(localStorage.getItem('controlProfiles'));
/** The PC's game library and what runs there (empty / null with an older host). */
let games: GameInfo[] = [];
let gameState: GameState | null = null;
let pickerOpen = false;
/** The player hid the picker; it comes back when the next game ends. */
let pickerDismissed = false;
let closingSince = 0;
let confirmClose = false;
const stick = new MouseStick(controls.aim);
const wheel = new WheelPulses();
let latency: LatencyInfo | null = null;
/** Controls list: the pad target waiting for a key or click. */
let rebindTarget: PadTarget | null = null;
const assigner = new PadAssigner(localStorage.getItem('keyboardSeparate') === '1');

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
  // Connection messages come first; the game picker waits until the picture is back.
  if (text !== null && pickerOpen) updatePicker(false);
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
  pcSlots = [];
  hostCrop = null;
  games = [];
  gameState = null;
  pickerDismissed = false;
  updatePicker();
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
      pcSlots = [slot];
      renderSlots();
      overlay('Waiting for video…');
      // Tell the PC what we show, so it can send only that part.
      c.send({ t: 'view', mode: viewMode });
    },
    onHostView: (mode) => {
      hostCrop = mode;
      layout();
      if (menuOpen) renderMenu();
    },
    onLibrary: (list) => {
      games = list;
      renderGames();
      updatePicker();
    },
    onGame: (st) => {
      const before = gameState;
      gameState = st;
      if (st.phase === 'closing' && before?.phase !== 'closing') closingSince = performance.now();
      if (st.phase !== 'running') confirmClose = false;
      // A game just ended (or the library opened up): show the picker again.
      if (st.phase === 'idle' && before && before.phase !== 'idle') pickerDismissed = false;
      renderGames();
      updatePicker();
    },
    onNotice: (text) => toast(text, 4500),
    onSlots: (slots) => {
      pcSlots = slots;
      renderSlots();
      if (menuOpen) renderMenu();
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
      updatePicker();
    },
    onInputChannel: (channel) => {
      dc = channel;
      channel.onopen = () => sender.reset();
    },
    onLost: () => {
      if (conn !== c) return;
      scheduleRetry();
    },
  }, latency?.active !== 'smooth');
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
  const box = videoLayout(displayRegion(viewMode, hostCrop), v.videoWidth, v.videoHeight, stage.clientWidth, stage.clientHeight, fit);
  v.style.left = `${box.left}px`;
  v.style.top = `${box.top}px`;
  v.style.width = `${box.width}px`;
  v.style.height = `${box.height}px`;
}
window.addEventListener('resize', layout);
$('video').addEventListener('resize', layout);
$('video').addEventListener('loadedmetadata', layout);

function setView(mode: ViewMode, f: Fit = fit): void {
  if (mode !== viewMode) conn?.send({ t: 'view', mode });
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
  renderPlayers();
  renderControls();
  renderGames();
  $('fit-contain').classList.toggle('active', fit === 'contain');
  $('fit-stretch').classList.toggle('active', fit === 'stretch');
}

function setMenu(open: boolean): void {
  menuOpen = open;
  $('menu').hidden = !open;
  rebindTarget = null;
  updatePicker();
  if (open) {
    document.body.classList.remove('hide-cursor');
    if (document.pointerLockElement) document.exitPointerLock();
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
    lines.push({ label: 'Mode', value: latency?.active === 'smooth' ? 'Smooth (internet)' : 'Lowest delay' });
    lines.push({ label: 'PC sends', value: hostCrop === null ? 'whole screen (old host)' : hostCrop === 'full' ? 'whole screen' : VIEW_LABELS[hostCrop].toLowerCase() });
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
  if (rebindTarget) {
    e.preventDefault();
    if (e.code === 'Escape') return finishRebind(null);
    if (e.code === 'Backspace') return finishRebind('');
    if (PASSTHROUGH_KEYS.has(e.code)) return;
    return finishRebind(e.code);
  }
  if (e.code === 'F1') {
    e.preventDefault();
    return setMenu(!menuOpen);
  }
  if (e.code === 'F2') {
    e.preventDefault();
    const next = VIEW_MODES[(VIEW_MODES.indexOf(viewMode) + 1) % VIEW_MODES.length]!;
    setView(next);
    toast(VIEW_LABELS[next]);
    return;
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
  if (e.code === 'F4') {
    e.preventDefault();
    if (games.length === 0) return toast('The PC has no games in its library yet.');
    if (menuOpen) setMenu(false);
    pickerDismissed = pickerOpen;
    return updatePicker(!pickerOpen);
  }
  if (menuOpen) {
    if (e.code === 'Escape') setMenu(false);
    return;
  }
  if (pickerOpen) {
    if (e.code === 'Escape') {
      pickerDismissed = true;
      updatePicker();
    }
    return;
  }
  if (PASSTHROUGH_KEYS.has(e.code)) return;
  e.preventDefault();
  if (!e.repeat) tracker.down(e.code);
});
window.addEventListener('keyup', (e) => {
  tracker.up(e.code);
  if (screen === 'play' && !PASSTHROUGH_KEYS.has(e.code)) e.preventDefault();
});
// Focus loss (alt-tab, a notification) never delivers keyup: release everything.
window.addEventListener('blur', () => {
  tracker.clear();
  wheel.clear();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) tracker.clear();
});

// ---------------- mouse: aim (right stick), buttons, wheel ----------------

const stage = $('stage');
const pointerLocked = () => document.pointerLockElement === stage;

function lockPointer(): void {
  const p = stage.requestPointerLock({ unadjustedMovement: true }) as unknown as Promise<void> | undefined;
  // Raw (unaccelerated) movement is not available everywhere; fall back to normal pointer lock.
  p?.catch?.(() => stage.requestPointerLock());
}

window.addEventListener('mousedown', (e) => {
  if (screen !== 'play') return;
  if (rebindTarget) {
    const waiting = (e.target as HTMLElement).closest('.rebinding');
    e.preventDefault();
    return finishRebind(waiting ? `Mouse${e.button}` : null);
  }
  if (menuOpen || pickerOpen) return;
  if (pointerLocked()) {
    e.preventDefault();
    tracker.down(`Mouse${e.button}`);
  } else if (usesMouse(controls) && stage.contains(e.target as Node)) {
    lockPointer();
  }
});
window.addEventListener('mouseup', (e) => tracker.up(`Mouse${e.button}`));
window.addEventListener('contextmenu', (e) => {
  if (screen === 'play') e.preventDefault();
});
window.addEventListener('mousemove', (e) => {
  if (pointerLocked() && !menuOpen && !pickerOpen) stick.move(e.movementX, e.movementY);
});
window.addEventListener(
  'wheel',
  (e) => {
    if (rebindTarget && e.deltaY !== 0) {
      const waiting = (e.target as HTMLElement).closest('.rebinding');
      if (waiting) return finishRebind(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
    }
    if (pointerLocked() && !menuOpen) wheel.wheel(e.deltaY, performance.now());
  },
  { passive: true },
);
document.addEventListener('pointerlockchange', () => {
  if (pointerLocked()) {
    document.body.classList.add('hide-cursor');
    return;
  }
  for (const k of [...tracker.pressed]) if (k.startsWith('Mouse')) tracker.up(k);
  wheel.clear();
  stick.reset();
  if (screen === 'play' && !menuOpen && !pickerOpen && usesMouse(controls)) toast('Click the game to aim with the mouse');
});

const connectedPads = (): Gamepad[] => [...navigator.getGamepads()].filter((g): g is Gamepad => !!g && g.connected);

setInterval(() => {
  if (screen !== 'play') return;
  const pads = connectedPads();
  for (const [gp, player] of assigner.update(pads.map((g) => g.index))) {
    toast(`Controller ${gp + 1} → player ${player + 1} on this laptop`);
    if (menuOpen) renderMenu();
  }
  if (dc?.readyState !== 'open') return;
  // Input only counts while this window has focus, so nothing is pressed "by accident" in the background.
  const active = !menuOpen && !pickerOpen && document.hasFocus();
  let keys = NEUTRAL;
  if (active) {
    const now = performance.now();
    const held = new Set(tracker.pressed);
    wheel.addHeld(held, now);
    keys = bindingsToPad(held, bindingsOf(controls), pointerLocked() ? stick.read(now) : undefined);
  } else {
    stick.reset();
  }
  const byIndex = new Map(pads.map((g) => [g.index, g]));
  sender.tick(
    assigner.states(keys, (i) => {
      const g = active ? byIndex.get(i) : undefined;
      return g ? gamepadToPad(g) : null;
    }),
  );
}, 8);

// ---------------- local players ----------------

function describePlayer(i: number): string {
  const p = assigner.players[i]!;
  const parts: string[] = [];
  if (p.keyboard) parts.push('Keyboard');
  if (p.gamepad !== null) {
    const live = connectedPads().some((g) => g.index === p.gamepad);
    parts.push(`Controller ${p.gamepad + 1}${live ? '' : ' (disconnected)'}`);
  }
  return parts.join(' + ') || 'No input yet: plug in a controller';
}

function renderSlots(): void {
  const named = pcSlots.map((s) => (s ? `Player ${s}` : 'waiting'));
  $('slot').textContent = named.length > 1 ? named.join(' + ') : (named[0] ?? '');
}

function renderPlayers(): void {
  $('local-players').replaceChildren(
    ...assigner.players.map((_, i) => {
      const row = document.createElement('li');
      const who = document.createElement('span');
      who.textContent = describePlayer(i);
      const slot = document.createElement('b');
      const s = pcSlots[i];
      slot.textContent = s ? `PC player ${s}` : s === 0 ? 'Waiting: the PC has 4 players' : 'Connecting…';
      row.append(who, slot);
      return row;
    }),
  );
  ($('kb-separate') as HTMLInputElement).checked = assigner.isKeyboardSeparate;
  ($('remove-player') as HTMLButtonElement).disabled = assigner.players.length <= 1;
}

$('kb-separate').onchange = () => {
  const v = ($('kb-separate') as HTMLInputElement).checked;
  localStorage.setItem('keyboardSeparate', v ? '1' : '0');
  assigner.setKeyboardSeparate(v, connectedPads().map((g) => g.index));
  renderPlayers();
};
$('remove-player').onclick = () => {
  assigner.removeLast();
  renderPlayers();
};

// ---------------- controls (F1 menu) ----------------

function saveControls(): void {
  localStorage.setItem('controls', JSON.stringify(controls));
  stick.settings = controls.aim;
}

function setLayout(l: LayoutName): void {
  controls = { ...controls, layout: l, custom: null };
  saveControls();
  renderControls();
}

function finishRebind(code: string | null): void {
  const t = rebindTarget;
  rebindTarget = null;
  if (t && code !== null) {
    let b = bindingsOf(controls);
    if (code === '') {
      b = Object.fromEntries(Object.entries(b).filter(([, x]) => x !== t));
    } else {
      b = rebind(b, code, t);
    }
    controls = { ...controls, custom: b };
    saveControls();
  }
  renderControls();
}

function renderProfiles(): void {
  $('profiles').replaceChildren(
    ...profiles.map((p) => {
      const pick = document.createElement('button');
      pick.className = `seg${sameControls(p.config, controls) ? ' active' : ''}`;
      pick.textContent = p.name;
      pick.title = 'Use these keys and mouse settings';
      pick.onclick = () => {
        controls = { layout: p.config.layout, custom: p.config.custom ? { ...p.config.custom } : null, aim: { ...p.config.aim } };
        saveControls();
        renderControls();
        toast(`Controls: ${p.name}`);
      };
      const del = document.createElement('button');
      del.className = 'del';
      del.textContent = '✕';
      del.title = `Delete the profile "${p.name}"`;
      del.onclick = () => {
        profiles = removeProfile(profiles, p.name);
        localStorage.setItem('controlProfiles', JSON.stringify(profiles));
        renderControls();
      };
      const wrap = document.createElement('span');
      wrap.className = 'profile';
      wrap.append(pick, del);
      return wrap;
    }),
  );
}

$('profile-save').onclick = () => {
  const input = $<HTMLInputElement>('profile-name');
  const name = input.value.trim() || profiles.find((p) => sameControls(p.config, controls))?.name || '';
  if (!name) {
    input.focus();
    return toast('Type a name for the profile first.');
  }
  const next = upsertProfile(profiles, name, controls);
  if (!next) return toast(profiles.length >= 20 ? 'You have 20 profiles already. Delete one first.' : 'That name does not work. Use up to 32 letters.');
  const replaced = profiles.some((p) => p.name.toLowerCase() === name.toLowerCase());
  profiles = next;
  localStorage.setItem('controlProfiles', JSON.stringify(profiles));
  input.value = '';
  renderControls();
  toast(replaced ? `Updated the profile "${name}"` : `Saved the profile "${name}"`);
};
$('profile-name').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('profile-save').click();
});

function renderControls(): void {
  renderProfiles();
  $('layout-shooter').classList.toggle('active', controls.layout === 'shooter');
  $('layout-classic').classList.toggle('active', controls.layout === 'classic');
  $('layout-custom').hidden = controls.custom === null;
  $<HTMLInputElement>('aim-sens').value = String(controls.aim.sensitivity);
  $<HTMLInputElement>('aim-dz').value = String(controls.aim.antiDeadzone);
  $<HTMLInputElement>('aim-invert').checked = controls.aim.invertY;
  $('aim-sens-v').textContent = `${controls.aim.sensitivity.toFixed(1)}×`;
  $('aim-dz-v').textContent = `${Math.round(controls.aim.antiDeadzone * 100)}%`;
  $('aim-settings').hidden = !usesMouse(controls);
  const b = bindingsOf(controls);
  $('keys').replaceChildren(
    ...PAD_TARGETS.map((t) => {
      const name = document.createElement('span');
      name.textContent = TARGET_LABELS[t];
      const btn = document.createElement('button');
      btn.className = `key${rebindTarget === t ? ' rebinding' : ''}`;
      const inputs = inputsFor(b, t);
      btn.textContent = rebindTarget === t ? 'Press a key, or click here with a mouse button…' : inputs.map(inputLabel).join(' / ') || '—';
      btn.onclick = (e) => {
        if (rebindTarget) return;
        e.stopPropagation();
        rebindTarget = t;
        renderControls();
      };
      const row = document.createElement('div');
      row.className = 'key-row';
      row.append(name, btn);
      return row;
    }),
  );
  renderLatency();
}

$('layout-shooter').onclick = () => setLayout('shooter');
$('layout-classic').onclick = () => setLayout('classic');
$('keys-reset').onclick = () => setLayout(controls.layout);
for (const id of ['aim-sens', 'aim-dz', 'aim-invert']) {
  $(id).addEventListener(id === 'aim-invert' ? 'change' : 'input', () => {
    controls = {
      ...controls,
      aim: {
        sensitivity: Number($<HTMLInputElement>('aim-sens').value),
        antiDeadzone: Number($<HTMLInputElement>('aim-dz').value),
        invertY: $<HTMLInputElement>('aim-invert').checked,
      },
    };
    saveControls();
    $('aim-sens-v').textContent = `${controls.aim.sensitivity.toFixed(1)}×`;
    $('aim-dz-v').textContent = `${Math.round(controls.aim.antiDeadzone * 100)}%`;
  });
}

// ---------------- connection mode ----------------

function renderLatency(): void {
  if (!latency) return;
  for (const m of ['auto', 'lowest', 'smooth'] as const) $(`lat-${m}`).classList.toggle('active', latency.setting === m);
  $('lat-hint').textContent =
    latency.active === 'smooth'
      ? 'Now: smooth. A small buffer evens out internet hiccups (a few ms more delay).'
      : 'Now: lowest delay. Frames show the moment they arrive. Pick Smooth if it stutters over the internet.';
}
for (const m of ['auto', 'lowest', 'smooth'] as const) {
  $(`lat-${m}`).onclick = () => {
    if (!latency || latency.setting === m) return;
    latency = { ...latency, setting: m };
    renderLatency();
    toast('Restarting to switch mode…');
    void api.setLatency(m as LatencySetting);
  };
}

// ---------------- games on the PC (F4) ----------------

function gameTile(g: GameInfo): HTMLButtonElement {
  const b = document.createElement('button');
  const cur = gameState && gameState.phase !== 'idle' && gameState.id === g.id;
  b.className = `game-tile${cur ? ' current' : ''}`;
  const icon = g.icon ? Object.assign(document.createElement('img'), { src: g.icon, alt: '' }) : Object.assign(document.createElement('span'), { className: 'noicon', textContent: g.name.slice(0, 1).toUpperCase() });
  const name = document.createElement('span');
  name.textContent = cur ? `${g.name} · ${PHASE_LABEL[gameState!.phase]}` : g.name;
  b.append(icon, name);
  b.title = cur ? `${g.name} is ${PHASE_LABEL[gameState!.phase].toLowerCase()}` : `Start ${g.name} on the PC`;
  b.disabled = !gameState?.canLaunch || !!cur;
  b.onclick = () => launch(g);
  return b;
}

const PHASE_LABEL: Record<GameState['phase'], string> = { idle: '', starting: 'Starting…', running: 'Running', closing: 'Closing…' };

function launch(g: GameInfo): void {
  if (!conn) return;
  conn.send({ t: 'launch', id: g.id });
  pickerDismissed = true;
  updatePicker();
  toast(`Asking the PC to start ${g.name}…`);
}

function renderGames(): void {
  $('menu-games-box').hidden = games.length === 0;
  $('menu-games').replaceChildren(...games.map(gameTile));
  $('picker-games').replaceChildren(...games.map(gameTile));
  const st = gameState;
  const cur = st && st.phase !== 'idle' ? games.find((g) => g.id === st.id) : undefined;
  const now = $('menu-game-now');
  const parts: HTMLElement[] = [];
  if (cur && st) {
    const label = document.createElement('span');
    label.textContent = `${PHASE_LABEL[st.phase].replace('…', '')}: ${cur.name}`;
    parts.push(label);
    if (st.canLaunch && st.tracked) {
      const close = document.createElement('button');
      close.className = 'ghost';
      close.textContent = confirmClose ? `Really close ${cur.name}?` : 'Close game';
      close.onclick = () => {
        if (!confirmClose) {
          confirmClose = true;
          return renderGames();
        }
        confirmClose = false;
        conn?.send({ t: 'close-game', force: false });
        renderGames();
      };
      parts.push(close);
      if (st.phase === 'closing' && performance.now() - closingSince > FORCE_CLOSE_AFTER_MS) {
        const force = document.createElement('button');
        force.className = 'ghost';
        force.textContent = 'Force close (unsaved progress is lost)';
        force.onclick = () => conn?.send({ t: 'close-game', force: true });
        parts.push(force);
      }
    } else if (st.canLaunch && !st.tracked) {
      const done = document.createElement('button');
      done.className = 'ghost';
      done.textContent = 'It is closed, show the games';
      done.title = 'The PC cannot see this game, so tell it when the game is closed';
      done.onclick = () => conn?.send({ t: 'close-game', force: false });
      parts.push(done);
    }
  }
  now.replaceChildren(...parts);
  $('picker-note').textContent = !st?.canLaunch
    ? 'The PC does not let laptops start games right now.'
    : cur
      ? `${cur.name} is ${PHASE_LABEL[st!.phase].toLowerCase().replace('…', '')}. Pick another to switch after closing it (F1).`
      : 'Everyone sees the same game: it starts on the PC, and each laptop shows its own part of the screen.';
}

/** Shows the picker when nothing runs on the PC (or when asked with F4), unless the player hid it. */
function updatePicker(force?: boolean): void {
  const live = screen === 'play' && $('overlay').hidden && games.length > 0;
  const idle = !gameState || gameState.phase === 'idle';
  const show = live && !menuOpen && (force ?? (idle && !pickerDismissed && !!gameState));
  if (show === pickerOpen) return;
  pickerOpen = show;
  $('picker').hidden = !show;
  if (show) {
    renderGames();
    tracker.clear();
    document.body.classList.remove('hide-cursor');
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
$('picker-hide').onclick = () => {
  pickerDismissed = true;
  updatePicker();
};
// The "force close" offer appears after a while: refresh the menu while a game is closing.
setInterval(() => {
  if (gameState?.phase === 'closing' && (menuOpen || pickerOpen)) renderGames();
}, 1000);

// ---------------- toast + cursor ----------------

let toastTimer: ReturnType<typeof setTimeout> | null = null;
function toast(text: string, ms = 2500): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.add('visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('visible'), ms);
}

// Hide the mouse pointer over the game after 2 s without movement; it comes back on any move.
let cursorTimer: ReturnType<typeof setTimeout> | null = null;
window.addEventListener('mousemove', () => {
  document.body.classList.remove('hide-cursor');
  if (cursorTimer) clearTimeout(cursorTimer);
  cursorTimer = setTimeout(() => {
    if (screen === 'play' && !menuOpen && !pickerOpen) document.body.classList.add('hide-cursor');
  }, 2000);
});

// ---------------- boot ----------------

async function boot(): Promise<void> {
  latency = await api.getLatency().catch(() => null);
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

// Keep the "Players on this laptop" list current while the menu is open.
for (const ev of ['gamepadconnected', 'gamepaddisconnected'] as const) {
  window.addEventListener(ev, () => {
    if (menuOpen) renderMenu();
  });
}
