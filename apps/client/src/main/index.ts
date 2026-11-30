import { app, BrowserWindow, ipcMain, safeStorage, session, type IpcMainInvokeEvent } from 'electron';
import { X509Certificate } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { hostname as osHostname, userInfo } from 'node:os';
import { join } from 'node:path';
import { connect as tlsConnect } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { normalizeHex } from '@couch/shared';
import {
  IPC,
  isHomeNetworkAddress,
  parseAddress,
  resolveLatency,
  type HostRecord,
  type LatencyMode,
  type LatencySetting,
  type ProbeResult,
} from '../common/ipc';
import { ClientStore, type Cipher } from './store';

// Dev aids (never set in normal use): separate data folder, DevTools port for scripted checks.
if (!app.isPackaged && process.env.COUCH_DATA_DIR) app.setPath('userData', process.env.COUCH_DATA_DIR);
if (!app.isPackaged && process.env.COUCH_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', process.env.COUCH_DEBUG_PORT);
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

// ---------- latency mode (fixed for the whole run: Chromium reads field trials at start-up) ----------

interface ClientSettings {
  latency: LatencySetting;
  /** Was the last PC address on the home network? Decides 'auto'. */
  lastAddressHome: boolean;
}
const settingsFile = join(app.getPath('userData'), 'settings.json');
function readSettings(): ClientSettings {
  try {
    const o = JSON.parse(readFileSync(settingsFile, 'utf8')) as Partial<ClientSettings>;
    return {
      latency: o.latency === 'lowest' || o.latency === 'smooth' ? o.latency : 'auto',
      lastAddressHome: o.lastAddressHome !== false,
    };
  } catch {
    return { latency: 'auto', lastAddressHome: true };
  }
}
function writeSettings(s: ClientSettings): void {
  try {
    writeFileSync(settingsFile, JSON.stringify(s, null, 2));
  } catch {
    /* not fatal */
  }
}
let settings = readSettings();
const activeLatency: LatencyMode = process.env.COUCH_NO_ZERO_DELAY === '1' ? 'smooth' : resolveLatency(settings.latency, settings.lastAddressHome);
// Zero playout delay puts libwebrtc on its low-latency path: frames render as soon as they decode. Great on
// home Wi-Fi; over the internet, bursts of late packets make it drop frames, so 'smooth' keeps Chromium's
// small adaptive buffer instead.
if (activeLatency === 'lowest') {
  app.commandLine.appendSwitch('force-fieldtrials', 'WebRTC-ForcePlayoutDelay/min_ms:0,max_ms:0/');
}
let relaunching = false;
function relaunchIfModeChanged(): void {
  if (relaunching || process.env.COUCH_NO_ZERO_DELAY === '1') return;
  if (resolveLatency(settings.latency, settings.lastAddressHome) === activeLatency) return;
  relaunching = true;
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 300);
}

const here = fileURLToPath(new URL('.', import.meta.url));

/** hostname (lowercase, no brackets) → pinned certificate SHA-256 (lowercase hex). */
const pinned = new Map<string, string>();
const hostKey = (h: string) => h.replace(/^\[|\]$/g, '').toLowerCase();

function pin(address: string, sha256Hex: string): void {
  const a = parseAddress(address);
  if (a) pinned.set(hostKey(a.host), normalizeHex(sha256Hex));
}

if (!app.requestSingleInstanceLock()) app.quit();
else void app.whenReady().then(main);

async function main(): Promise<void> {
  const cipher: Cipher = safeStorage.isEncryptionAvailable()
    ? { encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) }
    : {
        // No OS keychain (rare on Linux). Still works, but the file is only obscured, not encrypted.
        encrypt: (s) => Buffer.from(s, 'utf8'),
        decrypt: (b) => b.toString('utf8'),
      };
  const store = new ClientStore(join(app.getPath('userData'), 'host.bin'), cipher);
  const existing = store.get();
  if (existing) pin(existing.address, existing.certSha256Hex);

  // Certificate pinning: the paired host must present exactly the certificate the user confirmed.
  // Any other host falls back to Chromium's normal verdict (which rejects self-signed certs).
  session.defaultSession.setCertificateVerifyProc((req, callback) => {
    const expected = pinned.get(hostKey(req.hostname));
    if (!expected) return callback(-3);
    let got = '';
    try {
      got = normalizeHex(new X509Certificate(req.certificate.data).fingerprint256);
    } catch {
      return callback(-2);
    }
    callback(got === expected ? 0 : -2);
  });
  // Only mouse lock (for mouse aiming) is allowed; no camera, microphone, notifications or anything else.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'pointerLock'));

  const win = new BrowserWindow({
    width: 1280,
    height: 760,
    title: 'Couch Stream',
    backgroundColor: '#000000',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  if (!app.isPackaged) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  }

  const fromWin = (e: IpcMainInvokeEvent) => e.sender === win.webContents;

  ipcMain.handle(IPC.getRecord, (e) => (fromWin(e) ? store.get() : null));
  ipcMain.handle(IPC.saveRecord, (e, r: HostRecord) => {
    if (!fromWin(e)) return;
    store.set(r);
    pin(r.address, r.certSha256Hex);
    const home = isHomeNetworkAddress(r.address);
    if (home !== settings.lastAddressHome) {
      settings = { ...settings, lastAddressHome: home };
      writeSettings(settings);
      // First pairing with a PC over the internet: restart once in smooth mode (it reconnects by itself).
      relaunchIfModeChanged();
    }
  });
  ipcMain.handle(IPC.getLatency, (e) => (fromWin(e) ? { setting: settings.latency, active: activeLatency } : null));
  ipcMain.handle(IPC.setLatency, (e, v: unknown) => {
    if (!fromWin(e) || (v !== 'auto' && v !== 'lowest' && v !== 'smooth')) return;
    settings = { ...settings, latency: v };
    writeSettings(settings);
    relaunchIfModeChanged();
  });
  ipcMain.handle(IPC.clearRecord, (e) => {
    if (!fromWin(e)) return;
    const r = store.get();
    if (r) {
      const a = parseAddress(r.address);
      if (a) pinned.delete(hostKey(a.host));
    }
    store.clear();
  });
  ipcMain.handle(IPC.probeCert, (e, address: unknown) => (fromWin(e) && typeof address === 'string' ? probeCert(address) : { ok: false, error: 'bad request' }));
  ipcMain.handle(IPC.trustCert, (e, address: unknown, hex: unknown) => {
    if (fromWin(e) && typeof address === 'string' && typeof hex === 'string' && /^[0-9a-f]{64}$/.test(hex)) pin(address, hex);
  });
  ipcMain.on(IPC.fullscreen, (e) => {
    if (e.sender === win.webContents) win.setFullScreen(!win.isFullScreen());
  });
  ipcMain.handle(IPC.defaultName, () => {
    try {
      return (userInfo().username || osHostname()).slice(0, 32);
    } catch {
      return osHostname().slice(0, 32);
    }
  });

  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());

  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await win.loadFile(join(here, '../renderer/index.html'));
}

function probeCert(address: string): Promise<ProbeResult> {
  const a = parseAddress(address);
  if (!a) return Promise.resolve({ ok: false, error: 'That address does not look right.' });
  return new Promise((resolve) => {
    const isName = /[a-z]/i.test(a.host) && !a.host.includes(':');
    const sock = tlsConnect({ host: a.host, port: a.port, rejectUnauthorized: false, servername: isName ? a.host : undefined });
    const done = (r: ProbeResult) => {
      clearTimeout(timer);
      sock.destroy();
      resolve(r);
    };
    const timer = setTimeout(() => done({ ok: false, error: 'No answer from the PC. Is Couch Stream Host running, and is this laptop on the same network or tailnet?' }), 6000);
    sock.once('secureConnect', () => {
      const cert = sock.getPeerX509Certificate();
      if (!cert) return done({ ok: false, error: 'The PC sent no certificate.' });
      done({ ok: true, sha256Hex: normalizeHex(cert.fingerprint256) });
    });
    sock.once('error', (err: NodeJS.ErrnoException) => {
      const msg =
        err.code === 'ECONNREFUSED'
          ? 'The PC refused the connection. Is Couch Stream Host running?'
          : err.code === 'ENOTFOUND'
            ? 'Could not find that PC name. Check the address (or that Tailscale is connected).'
            : err.code === 'ECONNRESET'
              ? 'The PC closed the connection. It only accepts home-network and Tailscale addresses.'
              : `Could not reach the PC (${err.code ?? err.message}).`;
      done({ ok: false, error: msg });
    });
  });
}
