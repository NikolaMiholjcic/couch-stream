import type { HostApi, HostState, PlayerInfo } from '../common/ipc';
import { DEFAULT_BITRATE, PeerHub, getCaptureStream } from './stream';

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

// ---------- capture ----------

let streamPromise: Promise<MediaStream> | null = null;
let captureError: string | null = null;

function getStream(): Promise<MediaStream> {
  if (!streamPromise) {
    streamPromise = getCaptureStream()
      .then((s) => {
        captureError = null;
        attachPreview(s);
        const v = s.getVideoTracks()[0]?.getSettings();
        console.log(`[couch] capture ok: video ${v?.width}x${v?.height}@${v?.frameRate}, audio tracks ${s.getAudioTracks().length}`);
        for (const t of s.getTracks()) {
          t.onended = () => {
            // The screen went away (resolution change, display unplugged). Recapture next time.
            streamPromise = null;
          };
        }
        return s;
      })
      .catch((e: unknown) => {
        streamPromise = null;
        captureError = `Screen capture failed: ${(e as Error).message ?? e}`;
        render();
        throw e;
      });
  }
  return streamPromise;
}

const hub = new PeerHub(api, getStream, () => render());

api.onPeerOpen((id) => void hub.open(id).catch((e) => console.warn('[couch] peer open failed', e)));
api.onPeerClose((id) => hub.close(id));
api.onSignal((id, m) => void hub.signal(id, m));

// ---------- preview, audio meter, fps ----------

let audioLevel = 0;
function attachPreview(s: MediaStream): void {
  const v = $<HTMLVideoElement>('preview');
  v.srcObject = new MediaStream(s.getVideoTracks());
  void v.play().catch(() => {});
  const audio = s.getAudioTracks()[0];
  $('audio-status').textContent = audio ? 'System audio captured' : 'No audio track (check loopback capture)';
  if (!audio) return;
  const ctx = new AudioContext();
  const an = ctx.createAnalyser();
  an.fftSize = 1024;
  ctx.createMediaStreamSource(new MediaStream([audio])).connect(an);
  const buf = new Float32Array(an.fftSize);
  const meter = $('meter-fill');
  const loop = () => {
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
  void streamPromise?.then((s) => {
    const t = s.getVideoTracks()[0];
    const st = t?.getSettings();
    $('capture-info').textContent = st ? `${st.width}×${st.height} @ ${Math.round(st.frameRate ?? 0)} fps` : '';
  });
}, 1000);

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

// ---------- buttons ----------

$('stop').onclick = () => {
  hub.closeAll();
  api.stopEverything();
};
$('resume').onclick = () => api.resume();

// ---------- render ----------

let last: HostState | null = null;
api.onState((s) => {
  last = s;
  if (s.paused) hub.closeAll();
  render();
});

function playerStatus(p: PlayerInfo): { text: string; cls: string } {
  if (!p.connected) return { text: 'Reconnecting…', cls: 'warn' };
  return { text: 'Connected', cls: 'ok' };
}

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

  const connected = s.players.filter((p) => p.connected).length;
  const chip = $('status-chip');
  chip.textContent = s.paused ? 'Paused' : connected ? `Streaming to ${connected}` : 'Waiting for laptops';
  chip.className = `chip ${s.paused ? 'bad' : connected ? 'ok' : ''}`;
  $('paused-banner').hidden = !s.paused;

  const slots = $('players');
  slots.replaceChildren(
    ...[1, 2, 3, 4].map((slot) => {
      const p = s.players.find((x) => x.slot === slot);
      if (!p) return el('li', { cls: 'slot empty' }, el('span', { cls: 'slot-n', textContent: `P${slot}` }), el('span', { cls: 'muted', textContent: 'Open' }));
      const st = playerStatus(p);
      const pc = hub.pcs().get(p.deviceId);
      const kick = el('button', { cls: 'ghost', textContent: 'Kick laptop', title: 'Disconnects this laptop and all its players', onclick: () => api.kick(p.deviceId) });
      return el(
        'li',
        { cls: 'slot' },
        el('span', { cls: 'slot-n', textContent: `P${slot}` }),
        el('span', { cls: 'name', textContent: p.name }),
        el('span', { cls: `dot ${st.cls}`, textContent: st.text }),
        el('span', { cls: 'muted small', textContent: pc ? `link: ${pc.connectionState}` : '' }),
        kick,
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

  const errs = [...s.errors, ...(captureError ? [captureError] : [])];
  const errBox = $('errors');
  errBox.hidden = errs.length === 0;
  errBox.replaceChildren(...errs.map((e) => el('p', { textContent: e })));
}

// Start capturing right away so the preview proves capture works before anyone connects.
void getStream().catch(() => {});
api.ready();
