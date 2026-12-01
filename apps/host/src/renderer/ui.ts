import { VIEW_MODES, type MouseAimSettings, type ViewMode } from '@couch/shared';
import { PC_PLAYER_ID, type HostApi, type HostState, type PlayerInfo } from '../common/ipc';
import { DEFAULT_BITRATE, PeerHub, canCrop, getCaptureStream, type PeerStats } from './stream';

declare global {
  interface Window {
    host: HostApi;
  }
}

const api = window.host;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { cls?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  const { cls, ...rest } = props;
  if (cls) e.className = cls;
  Object.assign(e, rest);
  e.append(...kids);
  return e;
}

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

// ---------- capture ----------

let streamPromise: Promise<MediaStream> | null = null;
let captureError: string | null = null;
let current: MediaStream | null = null;

function getStream(): Promise<MediaStream> {
  if (!streamPromise) {
    const p: Promise<MediaStream> = getCaptureStream()
      .then((s) => {
        captureError = null;
        current = s;
        attachPreview(s);
        const v = s.getVideoTracks()[0]?.getSettings();
        console.log(`[couch] capture ok: video ${v?.width}x${v?.height}@${v?.frameRate}, audio tracks ${s.getAudioTracks().length}`);
        const video = s.getVideoTracks()[0];
        if (video) {
          // The screen went away or changed (resolution change, virtual display toggled): capture again and
          // move every laptop over without dropping them.
          video.onended = () => {
            if (streamPromise === p) void recapture();
          };
        }
        return s;
      })
      .catch((e: unknown) => {
        if (streamPromise === p) streamPromise = null;
        captureError = `Screen capture failed: ${(e as Error).message ?? e}`;
        render();
        throw e;
      });
    streamPromise = p;
  }
  return streamPromise;
}

async function recapture(): Promise<void> {
  const old = current;
  streamPromise = null;
  try {
    const s = await getStream();
    await hub.setStream(s);
  } catch {
    /* error shown in the window */
  }
  if (old && old !== current) for (const t of old.getTracks()) t.stop();
}

const hub = new PeerHub(api, getStream, () => render());

api.onPeerOpen((id) => void hub.open(id).catch((e) => console.warn('[couch] peer open failed', e)));
api.onPeerClose((id) => hub.close(id));
api.onSignal((id, m) => void hub.signal(id, m));
api.onRecapture(() => void recapture());

// ---------- preview, audio meter, fps ----------

let audioCtx: AudioContext | null = null;
let audioLevel = 0;
let previewFrames = 0;
let previewFps = 0;

function countFrames(v: HTMLVideoElement): void {
  const tick = () => {
    previewFrames++;
    v.requestVideoFrameCallback(tick);
  };
  v.requestVideoFrameCallback(tick);
}
countFrames($<HTMLVideoElement>('preview'));

function attachPreview(s: MediaStream): void {
  const v = $<HTMLVideoElement>('preview');
  v.srcObject = new MediaStream(s.getVideoTracks());
  void v.play().catch(() => {});
  const audio = s.getAudioTracks()[0];
  $('audio-status').textContent = audio ? 'System audio captured' : 'No audio track (check loopback capture)';
  void audioCtx?.close();
  audioCtx = null;
  if (!audio) return;
  const ctx = new AudioContext();
  audioCtx = ctx;
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  ctx.createMediaStreamSource(new MediaStream([audio])).connect(an);
  const buf = new Float32Array(an.fftSize);
  const meter = $('meter-fill');
  const loop = () => {
    if (audioCtx !== ctx) return;
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const x of buf) sum += x * x;
    const rms = Math.sqrt(sum / buf.length);
    audioLevel = Math.max(rms, audioLevel * 0.9);
    meter.style.width = `${Math.min(100, audioLevel * 300)}%`;
    requestAnimationFrame(loop);
  };
  loop();
}

setInterval(() => {
  previewFps = previewFrames;
  previewFrames = 0;
  const st = current?.getVideoTracks()[0]?.getSettings();
  $('capture-info').textContent = st ? `${st.width}×${st.height} · ${previewFps} fps captured` : '';
}, 1000);

// ---------- capture source ----------

const sourceSel = $<HTMLSelectElement>('source');
async function refreshSources(): Promise<void> {
  const list = await api.listSources();
  const want = last?.sourceKey ?? sourceSel.value;
  const opts = list.map((s) => el('option', { value: s.key, textContent: s.label }));
  if (want && !list.some((s) => s.key === want)) {
    const label = want === 'screen:primary' ? 'Main screen' : want.startsWith('window:') ? `Window: ${want.slice(7)} (not open)` : 'Screen (not connected)';
    opts.unshift(el('option', { value: want, textContent: label }));
  }
  sourceSel.replaceChildren(...opts);
  if (want) sourceSel.value = want;
}
sourceSel.addEventListener('mousedown', () => void refreshSources());
sourceSel.addEventListener('focus', () => void refreshSources());
sourceSel.onchange = () => api.setSource(sourceSel.value);

const cropBox = $<HTMLInputElement>('crop');
cropBox.onchange = () => api.setCrop(cropBox.checked);
if (!canCrop()) {
  cropBox.disabled = true;
  cropBox.title = 'Not supported by this version of the host';
}

// ---------- bitrate ----------

const bitrateSel = $<HTMLSelectElement>('bitrate');
const savedBitrate = Number(localStorage.getItem('bitrate')) || DEFAULT_BITRATE;
bitrateSel.value = String(savedBitrate);
if (bitrateSel.value !== String(savedBitrate)) bitrateSel.value = String(DEFAULT_BITRATE);
void hub.setBitrate(Number(bitrateSel.value));
bitrateSel.onchange = () => {
  localStorage.setItem('bitrate', bitrateSel.value);
  void hub.setBitrate(Number(bitrateSel.value));
};

// ---------- play on this PC ----------

const playView = $<HTMLSelectElement>('play-view');
playView.replaceChildren(...VIEW_MODES.map((m) => el('option', { value: m, textContent: VIEW_LABELS[m] })));
playView.onchange = () => api.setPlay({ view: playView.value as ViewMode });
$<HTMLSelectElement>('play-fit').onchange = (e) => api.setPlay({ fit: (e.target as HTMLSelectElement).value as 'contain' | 'stretch' });
$<HTMLSelectElement>('play-display').onchange = (e) => {
  const v = (e.target as HTMLSelectElement).value;
  api.setPlay({ displayId: v === 'auto' ? null : Number(v) });
};
$('play-toggle').onclick = () => api.setPlay({ open: !last?.play.open });

$<HTMLInputElement>('pc-player').onchange = (e) => api.setPcPlayer((e.target as HTMLInputElement).checked);

function aimFromInputs(): MouseAimSettings {
  return {
    sensitivity: Number($<HTMLInputElement>('aim-sens').value),
    antiDeadzone: Number($<HTMLInputElement>('aim-dz').value),
    invertY: $<HTMLInputElement>('aim-invert').checked,
  };
}
for (const id of ['aim-sens', 'aim-dz', 'aim-invert']) {
  $(id).addEventListener(id === 'aim-invert' ? 'change' : 'input', () => {
    renderAimOutputs(aimFromInputs());
    api.setAim(aimFromInputs());
  });
}
function renderAimOutputs(a: MouseAimSettings): void {
  $('aim-sens-v').textContent = `${a.sensitivity.toFixed(1)}×`;
  $('aim-dz-v').textContent = `${Math.round(a.antiDeadzone * 100)}%`;
}

// ---------- virtual screen ----------

const VS_SIZES: { w: number; h: number; note: string }[] = [
  { w: 1920, h: 1080, note: 'one player' },
  { w: 1920, h: 2160, note: '2 players, top/bottom' },
  { w: 3840, h: 1080, note: '2 players, side by side' },
  { w: 3840, h: 2160, note: '4 players' },
];

$('vs-install').onclick = () => api.vscreenInstall();
$('vs-toggle').onclick = () => api.vscreenSet({ on: !last?.vscreen.on });
$('vs-apply').onclick = () => {
  const w = Number($<HTMLInputElement>('vs-w').value);
  const h = Number($<HTMLInputElement>('vs-h').value);
  api.vscreenSet({ width: w - (w % 2), height: h - (h % 2) });
};
$('vs-primary').onclick = () => api.vscreenPrimary(!last?.vscreen.primary);

function renderVScreen(s: HostState): void {
  const v = s.vscreen;
  $('vs-unsupported').hidden = v.supported;
  const ready = v.installed && v.running && v.present;
  $('vs-missing').hidden = !v.supported || ready;
  $('vs-ready').hidden = !v.supported || !ready;
  $('vs-missing-text').textContent = v.installed
    ? 'The Virtual Display Driver is on this PC, but Windows is not showing the virtual screen. Repair installs the driver version that works on Windows 10 and 11 and restarts it.'
    : 'It uses the free, open-source Virtual Display Driver, which is not installed yet.';
  $('vs-install').textContent = v.installed ? 'Repair (Windows asks for admin)' : 'Install it (Windows asks for admin once)';
  $<HTMLButtonElement>('vs-install').disabled = v.busy !== null;
  $('vs-busy').hidden = v.busy === null;
  $('vs-busy').textContent = v.busy ?? '';
  $('vs-error').hidden = v.error === null;
  $('vs-error').textContent = v.error ?? '';
  if (!ready) return;
  const captured = s.sourceKey === 'screen:virtual';
  $('vs-status').textContent = v.on
    ? `On: ${v.width}×${v.height}${v.primary ? ' · main screen' : ''}${captured ? ' · laptops see it' : ' · not captured (pick it under Capture)'}`
    : 'Off';
  $('vs-status').className = `small ${v.on ? 'ok-text' : 'muted'}`;
  $('vs-toggle').textContent = v.on ? 'Turn off' : 'Turn on';
  const busy = v.busy !== null;
  for (const id of ['vs-toggle', 'vs-apply', 'vs-primary']) $<HTMLButtonElement>(id).disabled = busy;
  const cur = v.on ? { w: v.width, h: v.height } : { w: v.wanted.width, h: v.wanted.height };
  $('vs-sizes').replaceChildren(
    ...VS_SIZES.map((z) =>
      el(
        'button',
        { cls: z.w === cur.w && z.h === cur.h ? 'active' : '', disabled: busy, onclick: () => api.vscreenSet({ width: z.w, height: z.h }) },
        `${z.w}×${z.h}`,
        el('small', { textContent: z.note }),
      ),
    ),
  );
  for (const [id, val] of [['vs-w', cur.w], ['vs-h', cur.h]] as const) {
    const inp = $<HTMLInputElement>(id);
    if (document.activeElement !== inp && document.activeElement !== $('vs-w') && document.activeElement !== $('vs-h')) inp.value = String(val);
  }
  $('vs-primary').textContent = v.primary ? 'Make my real monitor the main screen again' : 'Make the virtual screen the main screen';
  $<HTMLButtonElement>('vs-primary').disabled = busy || !v.on;
}

// ---------- game library ----------

let gamesKey = '';
let renaming: string | null = null;

function showProblems(list: string[]): void {
  const box = $('games-problems');
  box.hidden = list.length === 0;
  box.replaceChildren(...list.map((t) => el('div', { textContent: t })));
  if (list.length) setTimeout(() => (box.hidden = true), 12_000);
}

$('games-browse').onclick = () => void api.browseGames().then(showProblems);
$<HTMLInputElement>('allow-launch').onchange = (e) => api.setAllowLaunch((e.target as HTMLInputElement).checked);

// Drop anywhere on the window: files only, never navigate to them.
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const paths = [...(e.dataTransfer?.files ?? [])].map((f) => api.pathForFile(f)).filter(Boolean);
  if (paths.length) void api.addGames(paths).then(showProblems);
});

const PHASE_TEXT: Record<string, string> = { starting: 'Starting', running: 'Running', closing: 'Closing' };

function renderLibrary(s: HostState): void {
  const L = s.library;
  $<HTMLInputElement>('allow-launch').checked = L.allowLaunch;
  const g = L.game;
  const cur = g.id ? L.games.find((x) => x.id === g.id) : undefined;
  const now = $('game-now');
  now.hidden = !cur;
  if (cur) {
    const actions: HTMLElement[] = [];
    if (g.tracked) {
      actions.push(el('button', { cls: 'ghost mini', textContent: 'Close game', onclick: () => void api.closeGame(false).then((t) => t && showProblems([t])) }));
      if (g.phase === 'closing' && L.closingForMs > 8000) {
        actions.push(el('button', { cls: 'ghost mini', textContent: 'Force close', onclick: () => void api.closeGame(true) }));
      }
    }
    actions.push(el('button', { cls: 'ghost mini', textContent: g.tracked ? 'Forget' : 'Mark as closed', title: 'Show the library to laptops again', onclick: () => api.clearGame() }));
    now.replaceChildren(el('span', { textContent: `${PHASE_TEXT[g.phase] ?? ''}: ${cur.name} ` }), ...actions);
    now.className = `status-line small ${g.phase === 'running' ? 'ok' : ''}`;
  }

  const key = JSON.stringify([L.games.map((x) => [x.id, x.name, x.tracked]), g, L.allowLaunch, renaming]);
  if (key === gamesKey) return;
  gamesKey = key;
  const list = $('games');
  if (L.games.length === 0) {
    list.replaceChildren(el('li', { cls: 'muted small', textContent: 'No games yet. Laptops see this list when nothing is running and can start any game on it.' }));
    return;
  }
  list.replaceChildren(
    ...L.games.map((x, i) => {
      const icon = x.icon ? el('img', { src: x.icon, alt: '' }) : el('span', { cls: 'noicon', textContent: x.name.slice(0, 1).toUpperCase() });
      const title =
        renaming === x.id
          ? (() => {
              const inp = el('input', { value: x.name, maxLength: 60 });
              const done = (save: boolean) => {
                if (renaming !== x.id) return;
                renaming = null;
                if (save && inp.value.trim()) api.renameGame(x.id, inp.value.trim());
                gamesKey = '';
                if (last) renderLibrary(last);
              };
              inp.onkeydown = (e) => {
                if (e.key === 'Enter') done(true);
                if (e.key === 'Escape') done(false);
              };
              inp.onblur = () => done(true);
              setTimeout(() => inp.select(), 0);
              return inp;
            })()
          : el('b', {
              textContent: x.name,
              title: 'Click to rename',
              onclick: () => {
                renaming = x.id;
                gamesKey = '';
                if (last) renderLibrary(last);
              },
            });
      const sub = el('span', {
        cls: 'muted small',
        textContent: x.tracked ? '' : 'The PC cannot see when this one runs, so it cannot close it.',
        title: x.where,
      });
      const isCur = g.id === x.id && g.phase !== 'idle';
      return el(
        'li',
        { cls: isCur ? 'current' : '', title: x.where },
        icon,
        el('span', { cls: 'gname' }, title, sub),
        el('button', {
          cls: 'mini',
          textContent: isCur ? (PHASE_TEXT[g.phase] ?? 'Start') : 'Start',
          disabled: isCur,
          onclick: () => void api.launchGame(x.id).then((t) => t && !t.startsWith('Starting') && showProblems([t])),
        }),
        el('button', { cls: 'ghost mini', textContent: '↑', title: 'Move up', disabled: i === 0, onclick: () => api.moveGame(x.id, -1) }),
        el('button', { cls: 'ghost mini', textContent: '↓', title: 'Move down', disabled: i === L.games.length - 1, onclick: () => api.moveGame(x.id, 1) }),
        el('button', { cls: 'ghost mini', textContent: '✕', title: 'Remove from the library (the game itself stays installed)', onclick: () => api.removeGame(x.id) }),
      );
    }),
  );
}

// ---------- buttons ----------

$('stop').onclick = () => {
  hub.closeAll();
  api.stopEverything();
};
$('resume').onclick = () => api.resume();

// ---------- per-laptop stats ----------

const peerStats = new Map<string, PeerStats | null>();
setInterval(async () => {
  if (!last) return;
  const ids = new Set(last.players.filter((p) => p.deviceId !== PC_PLAYER_ID).map((p) => p.deviceId));
  for (const id of [...peerStats.keys()]) if (!ids.has(id)) peerStats.delete(id);
  await Promise.all([...ids].map(async (id) => peerStats.set(id, await hub.stats(id))));
  render();
}, 1000);

function statsText(id: string): { text: string; bad: boolean } | null {
  const s = peerStats.get(id);
  if (!s) return null;
  const view = hub.sentView(id);
  const parts = [
    `${s.width}×${s.height}`,
    `${s.fps} fps`,
    `${s.mbps.toFixed(1)} Mbps`,
    s.rttMs === null ? '' : `${Math.round(s.rttMs)} ms`,
    s.loss > 0.005 ? `loss ${(s.loss * 100).toFixed(1)}%` : '',
    view && view !== 'full' ? `sending ${VIEW_LABELS[view].toLowerCase()}` : '',
    s.limit ? `held back by ${s.limit}` : '',
    s.availableMbps !== null && s.limit === 'bandwidth' ? `upload ≈ ${s.availableMbps.toFixed(1)} Mbps` : '',
  ].filter(Boolean);
  return { text: parts.join(' · '), bad: s.fps < 45 || s.loss > 0.02 || s.limit === 'bandwidth' };
}

// ---------- render ----------

let last: HostState | null = null;
let sourcesLoaded = false;
api.onState((s) => {
  const first = !last;
  last = s;
  if (s.paused) hub.closeAll();
  void hub.setCrop(s.crop);
  if (first || !sourcesLoaded) {
    sourcesLoaded = true;
    void refreshSources();
  } else if (sourceSel.value !== s.sourceKey && document.activeElement !== sourceSel) {
    void refreshSources();
  }
  if (first) {
    const a = s.pcPlayer.aim;
    $<HTMLInputElement>('aim-sens').value = String(a.sensitivity);
    $<HTMLInputElement>('aim-dz').value = String(a.antiDeadzone);
    $<HTMLInputElement>('aim-invert').checked = a.invertY;
    renderAimOutputs(a);
  }
  render();
});

function playerStatus(p: PlayerInfo): { text: string; cls: string } {
  if (!p.connected) return { text: 'Reconnecting…', cls: 'warn' };
  return { text: 'Connected', cls: 'ok' };
}

const PC_STATUS: Record<string, { text: string; cls: string }> = {
  off: { text: 'Off', cls: '' },
  starting: { text: 'Starting…', cls: '' },
  armed: { text: 'Ready. Press F8 in the game to grab the keyboard and mouse.', cls: '' },
  captured: { text: 'Playing: keyboard and mouse are the controller. F8 lets go.', cls: 'ok' },
  error: { text: 'Error', cls: 'bad' },
};

function render(): void {
  const s = last;
  if (!s) return;

  $('pin').textContent = s.pinLocked ? 'Locked' : `${s.pin.slice(0, 3)} ${s.pin.slice(3)}`;
  $('pin').classList.toggle('locked', s.pinLocked);
  $('pin-hint').textContent = s.pinLocked ? 'Too many wrong PINs. Pairing reopens in a minute.' : 'Enter this PIN on the laptop. It changes after each pairing.';
  $('cert-code').textContent = s.certCode;

  const addrs = $('addresses');
  addrs.replaceChildren(
    ...(s.tailscaleName ? [el('li', {}, el('code', { textContent: s.tailscaleName }), el('span', { cls: 'tag ts', textContent: 'Tailscale name' }))] : []),
    ...s.addresses.map((a) =>
      el('li', {}, el('code', { textContent: a.address }), el('span', { cls: a.tailscale ? 'tag ts' : 'tag', textContent: a.tailscale ? 'Tailscale' : a.label })),
    ),
  );
  if (s.addresses.length === 0 && !s.tailscaleName) addrs.replaceChildren(el('li', { cls: 'muted', textContent: 'No network found' }));

  const laptops = s.players.filter((p) => p.connected && p.deviceId !== PC_PLAYER_ID).length;
  const chip = $('status-chip');
  chip.textContent = s.paused ? 'Paused' : laptops ? `Streaming to ${laptops}` : 'Waiting for laptops';
  chip.className = `chip ${s.paused ? 'bad' : laptops ? 'ok' : ''}`;
  $('paused-banner').hidden = !s.paused;
  cropBox.checked = s.crop && canCrop();

  const slots = $('players');
  slots.replaceChildren(
    ...[1, 2, 3, 4].map((slot) => {
      const p = s.players.find((x) => x.slot === slot);
      if (!p) return el('li', { cls: 'slot empty' }, el('span', { cls: 'slot-n', textContent: `P${slot}` }), el('span', { cls: 'muted', textContent: 'Open' }));
      const isPc = p.deviceId === PC_PLAYER_ID;
      const st = playerStatus(p);
      const pc = hub.pcs().get(p.deviceId);
      const kick = el('button', {
        cls: 'ghost',
        textContent: isPc ? 'Remove' : 'Kick laptop',
        title: isPc ? 'Unplugs the PC keyboard/mouse controller' : 'Disconnects this laptop and all its players',
        onclick: () => api.kick(p.deviceId),
      });
      const stats = !isPc && p.padIndex === 0 ? statsText(p.deviceId) : null;
      return el(
        'li',
        { cls: 'slot' },
        el('span', { cls: 'slot-n', textContent: `P${slot}` }),
        el('span', { cls: 'name', textContent: p.name }),
        el('span', { cls: `dot ${st.cls}`, textContent: st.text }),
        el('span', { cls: 'muted small', textContent: pc && pc.connectionState !== 'connected' ? `link: ${pc.connectionState}` : '' }),
        kick,
        ...(stats ? [el('span', { cls: `pstats small ${stats.bad ? 'bad' : 'muted'}`, textContent: stats.text })] : []),
      );
    }),
  );

  const paired = $('paired');
  paired.replaceChildren(
    ...(s.paired.length === 0
      ? [el('li', { cls: 'muted', textContent: 'No laptops paired yet.' })]
      : s.paired.map((d) =>
          el(
            'li',
            {},
            el('span', { cls: 'name', textContent: d.name }),
            el('span', { cls: 'muted small', textContent: `paired ${new Date(d.pairedAt).toLocaleDateString()}` }),
            el('button', { cls: 'ghost', textContent: 'Forget', onclick: () => api.forget(d.deviceId) }),
          ),
        )),
  );

  // Play here
  $('play-toggle').textContent = s.play.open ? 'Close Play here' : 'Open Play here';
  if (document.activeElement !== playView) playView.value = s.play.view;
  const fitSel = $<HTMLSelectElement>('play-fit');
  if (document.activeElement !== fitSel) fitSel.value = s.play.fit;
  const dispSel = $<HTMLSelectElement>('play-display');
  if (document.activeElement !== dispSel) {
    dispSel.replaceChildren(
      el('option', { value: 'auto', textContent: 'Automatic (a monitor the game is not on)' }),
      ...s.displays.map((d, i) => el('option', { value: String(d.id), textContent: `Screen ${i + 1}: ${d.width}×${d.height}${d.primary ? ' (main)' : ''}` })),
    );
    dispSel.value = s.play.displayId === null || !s.displays.some((d) => d.id === s.play.displayId) ? 'auto' : String(s.play.displayId);
  }

  // PC keyboard/mouse player
  $<HTMLInputElement>('pc-player').checked = s.pcPlayer.enabled;
  const pcs = $('pc-status');
  pcs.hidden = !s.pcPlayer.enabled && s.pcPlayer.status !== 'error';
  const info = PC_STATUS[s.pcPlayer.status] ?? PC_STATUS.off!;
  const why = s.pcPlayer.status === 'armed' && s.pcPlayer.detail === 'focus' ? ' (let go: another window came to the front)' : '';
  pcs.textContent = s.pcPlayer.status === 'error' ? s.pcPlayer.detail : `${info.text}${why}`;
  pcs.className = `status-line small ${info.cls}`;

  renderVScreen(s);
  renderLibrary(s);

  const errs = [...s.errors, ...(captureError ? [captureError] : [])];
  const errBox = $('errors');
  errBox.hidden = errs.length === 0;
  errBox.replaceChildren(...errs.map((e) => el('p', { textContent: e })));
}

// Start capturing right away so the preview proves capture works before anyone connects.
void getStream()
  .then((s) => hub.setStream(s))
  .catch(() => {});
api.ready();
