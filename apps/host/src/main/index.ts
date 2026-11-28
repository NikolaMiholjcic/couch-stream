import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, powerSaveBlocker, session, type IpcMainEvent } from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shortCode, type HostMsg } from '@couch/shared';
import { IPC, type HostAddress, type HostState } from '../common/ipc';
import { isLanAddress } from './net';
import { PairingStore } from './pairing';
import { NULL_DRIVER, PlayerManager, type PadDriver } from './players';
import { SIGNALING_PORT, startSignaling, type Session, type SignalingServer } from './signaling';
import { loadOrCreateCert } from './tls';
import { createVigemDriver } from './vigem';

// Must run before app is ready.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns');
// Keep capture and encoding at full rate while the host window is hidden or minimized.
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const KILL_HOTKEY = 'Control+Alt+Shift+K';
const here = fileURLToPath(new URL('.', import.meta.url));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(main);
}

async function main(): Promise<void> {
  const errors: string[] = [];
  const dataDir = app.getPath('userData');
  const cert = await loadOrCreateCert(join(dataDir, 'tls'));
  const pairing = new PairingStore(join(dataDir, 'devices.json'));

  let driver: PadDriver;
  try {
    driver = createVigemDriver();
  } catch (e) {
    driver = NULL_DRIVER;
    errors.push(`Virtual controllers are unavailable: ${(e as Error).message}. Install ViGEmBus 1.22.0 and restart.`);
  }
  const players = new PlayerManager(driver);
  const sessions = new Map<string, Session>();
  let tailscaleName: string | null = null;

  const win = new BrowserWindow({
    width: 980,
    height: 760,
    minWidth: 720,
    minHeight: 560,
    title: 'Couch Stream Host',
    backgroundColor: '#14161a',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  // The host renderer is ours alone: no navigation, no popups, only screen capture permissions.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media' || permission === 'display-capture'));
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => {
          const primary = sources[0];
          if (!primary) {
            callback({});
            return;
          }
          callback({ video: primary, audio: 'loopback' });
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );

  const fromWin = (e: IpcMainEvent): boolean => e.sender === win.webContents;
  const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 64;

  const send = (channel: string, ...args: unknown[]) => {
    if (!win.isDestroyed()) win.webContents.send(channel, ...args);
  };

  const addresses = (): HostAddress[] => {
    const out: HostAddress[] = [];
    for (const [label, list] of Object.entries(networkInterfaces())) {
      for (const a of list ?? []) {
        if (a.family !== 'IPv4' || a.internal || !isLanAddress(a.address) || a.address.startsWith('169.254.')) continue;
        const tailscale = /tailscale/i.test(label) || isTailscaleIp(a.address);
        out.push({ label, address: a.address, tailscale });
      }
    }
    return out.sort((a, b) => Number(a.tailscale) - Number(b.tailscale));
  };

  let signaling: SignalingServer | null = null;

  const state = (): HostState => ({
    pin: pairing.currentPin(),
    pinLocked: pairing.isLocked(),
    certCode: shortCode(cert.fingerprintHex),
    port: SIGNALING_PORT,
    addresses: addresses(),
    tailscaleName,
    players: players.list(),
    paired: pairing.list(),
    paused: signaling?.isPaused() ?? false,
    errors,
  });
  let loggedPin = '';
  const pushState = () => {
    const s = state();
    // Dev aid for scripted checks (apps/host/scripts/fake-client.ts). Never set in normal use.
    if (process.env.COUCH_DEV_LOG_PIN === '1' && s.pin !== loggedPin) {
      loggedPin = s.pin;
      console.log(`[couch] PIN ${s.pin}`);
    }
    send(IPC.state, s);
  };
  if (!app.isPackaged) {
    win.webContents.on('console-message', (e) => console.log(`[renderer:${e.level}] ${e.message}`));
  }

  let blocker: number | null = null;
  const updatePower = () => {
    const anyone = players.connectedCount() > 0;
    if (anyone && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep');
    if (!anyone && blocker !== null) {
      powerSaveBlocker.stop(blocker);
      blocker = null;
    }
  };
  // Tell each laptop which player slot each of its controllers got, whenever that changes.
  const lastSlots = new Map<string, string>();
  const sendSlots = () => {
    for (const [id, s] of sessions) {
      const slots = players.slotsOf(id);
      const key = slots.join(',');
      if (slots.length === 0 || lastSlots.get(id) === key) continue;
      lastSlots.set(id, key);
      s.send({ t: 'slots', slots });
    }
  };
  players.onChange(() => {
    updatePower();
    sendSlots();
    pushState();
  });

  const endSession = (deviceId: string, msg?: HostMsg) => {
    const s = sessions.get(deviceId);
    if (s && msg) s.send(msg);
    s?.close();
    sessions.delete(deviceId);
    send(IPC.peerClose, deviceId);
  };

  const stopEverything = () => {
    signaling?.setPaused(true);
    for (const id of [...sessions.keys()]) endSession(id, { t: 'kicked' });
    players.kickAll();
    signaling?.closeAll();
    pushState();
  };

  try {
    signaling = await startSignaling({
      port: SIGNALING_PORT,
      tls: cert,
      pairing,
      onSession: (s) => {
        const r = players.join(s.deviceId, s.name);
        if ('deny' in r) return { deny: r.deny };
        sessions.set(s.deviceId, s);
        lastSlots.delete(s.deviceId);
        setImmediate(sendSlots);
        s.onMessage((m) => {
          if (m.t === 'answer' || m.t === 'ice') send(IPC.signal, s.deviceId, m);
          else if (m.t === 'leave') {
            players.leave(s.deviceId);
            endSession(s.deviceId);
          }
        });
        s.onClose(() => {
          if (sessions.get(s.deviceId) === s) sessions.delete(s.deviceId);
          players.disconnect(s.deviceId);
          send(IPC.peerClose, s.deviceId);
        });
        // Let 'authed' go out first, then ask the renderer to build the peer and send an offer.
        setImmediate(() => send(IPC.peerOpen, s.deviceId));
        pushState(); // the PIN may have rotated
        return r;
      },
    });
  } catch (e) {
    errors.push(`Could not listen on port ${SIGNALING_PORT}: ${(e as Error).message}. Is another copy running?`);
  }

  ipcMain.on(IPC.sendSignal, (e, deviceId: unknown, m: unknown) => {
    if (!fromWin(e) || !validId(deviceId) || typeof m !== 'object' || m === null) return;
    const msg = m as HostMsg;
    // The renderer may only send WebRTC negotiation to clients.
    if (msg.t !== 'offer' && msg.t !== 'ice') return;
    sessions.get(deviceId)?.send(msg);
  });
  ipcMain.on(IPC.input, (e, deviceId: unknown, data: unknown) => {
    if (!fromWin(e) || !validId(deviceId)) return;
    if (data instanceof Uint8Array || data instanceof ArrayBuffer) players.input(deviceId, data);
  });
  ipcMain.on(IPC.peerFailed, (e, deviceId: unknown) => {
    if (!fromWin(e) || !validId(deviceId)) return;
    players.disconnect(deviceId);
  });
  ipcMain.on(IPC.kick, (e, deviceId: unknown) => {
    if (!fromWin(e) || !validId(deviceId)) return;
    players.leave(deviceId);
    endSession(deviceId, { t: 'kicked' });
    pushState();
  });
  ipcMain.on(IPC.forget, (e, deviceId: unknown) => {
    if (!fromWin(e) || !validId(deviceId)) return;
    pairing.revoke(deviceId);
    players.leave(deviceId);
    endSession(deviceId, { t: 'kicked' });
    pushState();
  });
  ipcMain.on(IPC.stop, (e) => fromWin(e) && stopEverything());
  ipcMain.on(IPC.resume, (e) => {
    if (!fromWin(e)) return;
    signaling?.setPaused(false);
    pushState();
  });
  ipcMain.on(IPC.ready, (e) => fromWin(e) && pushState());

  if (!globalShortcut.register(KILL_HOTKEY, stopEverything)) {
    errors.push('The Ctrl+Alt+Shift+K kill switch hotkey is taken by another app. Use the Stop everything button.');
  }

  const tick = setInterval(() => players.tick(), 100);
  const statePush = setInterval(pushState, 1000);
  const refreshTailscale = () =>
    tailscaleStatus().then((name) => {
      tailscaleName = name;
    });
  void refreshTailscale();
  const tsTimer = setInterval(() => void refreshTailscale(), 30_000);

  app.on('second-instance', () => {
    if (win.isMinimized()) win.restore();
    win.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    clearInterval(tick);
    clearInterval(statePush);
    clearInterval(tsTimer);
    players.kickAll();
    void signaling?.close();
  });

  if (process.env.ELECTRON_RENDERER_URL) await win.loadURL(process.env.ELECTRON_RENDERER_URL);
  else await win.loadFile(join(here, '../renderer/index.html'));
}

function isTailscaleIp(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 100 && b !== undefined && b >= 64 && b < 128;
}

/** MagicDNS name of this PC on the tailnet, or null when Tailscale is missing or logged out. */
function tailscaleStatus(): Promise<string | null> {
  const candidates = [join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Tailscale', 'tailscale.exe'), 'tailscale'];
  const exe = candidates.find((c) => c === 'tailscale' || existsSync(c)) ?? 'tailscale';
  return new Promise((resolve) => {
    execFile(exe, ['status', '--json'], { timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      try {
        const s = JSON.parse(stdout) as { BackendState?: string; Self?: { DNSName?: string } };
        if (s.BackendState !== 'Running') return resolve(null);
        resolve(s.Self?.DNSName?.replace(/\.$/, '') || null);
      } catch {
        resolve(null);
      }
    });
  });
}
