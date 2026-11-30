import {
  app,
  BrowserWindow,
  desktopCapturer,
  globalShortcut,
  ipcMain,
  powerSaveBlocker,
  screen,
  session,
  type DesktopCapturerSource,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
} from 'electron';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VIEW_MODES, encodeInput, isViewMode, sanitizeAim, shortCode, type HostMsg, type ViewMode } from '@couch/shared';
import { IPC, PC_PLAYER_ID, type CaptureSourceInfo, type DisplayInfo, type HostAddress, type HostState, type PlayState } from '../common/ipc';
import { PcPlayer } from './kbm';
import { isLanAddress } from './net';
import { PairingStore } from './pairing';
import { NULL_DRIVER, PlayerManager, type PadDriver } from './players';
import { SettingsStore } from './settings';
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
const OWN_WINDOW_TITLES = new Set(['Couch Stream Host', 'Couch Stream Play here']);
const NO_THUMBS = { width: 0, height: 0 };
const here = fileURLToPath(new URL('.', import.meta.url));

// Dev aids (never set in normal use): a separate data folder and port let a dev copy run next to the
// installed host; a DevTools port lets scripts drive the window.
if (!app.isPackaged && process.env.COUCH_DATA_DIR) app.setPath('userData', process.env.COUCH_DATA_DIR);
if (!app.isPackaged && process.env.COUCH_DEBUG_PORT) app.commandLine.appendSwitch('remote-debugging-port', process.env.COUCH_DEBUG_PORT);
const PORT = (!app.isPackaged && Number(process.env.COUCH_PORT)) || SIGNALING_PORT;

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
  const settings = new SettingsStore(join(dataDir, 'settings.json'));
  let sourceWarning: string | null = null;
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

  // The control window is the app: closing it quits, even while the Play here window is still open.
  win.on('closed', () => app.quit());

  // The host renderer is ours alone: no navigation, no popups, only screen capture permissions.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media' || permission === 'display-capture'));
  session.defaultSession.setDisplayMediaRequestHandler(
    (request, callback) => {
      resolveSource(settings.get().sourceKey)
        .then(({ source, warning }) => {
          if (warning !== sourceWarning) {
            sourceWarning = warning;
            pushState();
          }
          if (!source) {
            callback({});
            return;
          }
          // The Play here window asks for video only: the PC already plays the game's sound.
          callback(request.audioRequested ? { video: source, audio: 'loopback' } : { video: source });
        })
        .catch(() => callback({}));
    },
    { useSystemPicker: false },
  );

  const fromWin = (e: IpcMainEvent | IpcMainInvokeEvent): boolean => e.sender === win.webContents;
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

  // ---------- capture source and displays ----------

  const displays = (): DisplayInfo[] => {
    const primaryId = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: d.label || `Screen ${i + 1}`,
      width: Math.round(d.size.width * d.scaleFactor),
      height: Math.round(d.size.height * d.scaleFactor),
      primary: d.id === primaryId,
    }));
  };

  async function listSources(): Promise<CaptureSourceInfo[]> {
    const out: CaptureSourceInfo[] = displays().map((d, i) => ({
      key: `screen:${d.id}`,
      kind: 'screen',
      label: `Screen ${i + 1}: ${d.width}×${d.height}${d.primary ? ' (main)' : ''}${d.label && !/^Screen \d/.test(d.label) ? ` · ${d.label}` : ''}`,
    }));
    try {
      const wins = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: NO_THUMBS });
      const seen = new Set<string>();
      for (const w of wins) {
        if (!w.name || OWN_WINDOW_TITLES.has(w.name) || seen.has(w.name)) continue;
        seen.add(w.name);
        out.push({ key: `window:${w.name}`, kind: 'window', label: `Window: ${w.name}` });
      }
    } catch {
      /* window list unavailable: screens only */
    }
    return out;
  }

  async function resolveSource(key: string): Promise<{ source: DesktopCapturerSource | undefined; warning: string | null }> {
    const [kind, ...rest] = key.split(':');
    const value = rest.join(':');
    let warning: string | null = null;
    if (kind === 'window') {
      const wins = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: NO_THUMBS });
      const w = wins.find((s) => s.name === value);
      if (w) return { source: w, warning };
      warning = `The window "${value}" is not open, so the main screen is shown instead. Start the game, then pick its window again.`;
    }
    const screens = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: NO_THUMBS });
    const primary = String(screen.getPrimaryDisplay().id);
    const want = kind === 'screen' && value !== 'primary' ? value : primary;
    const found = screens.find((s) => s.display_id === want);
    if (!found && kind === 'screen' && value !== 'primary') warning = 'The chosen screen is gone (virtual display off?), so the main screen is shown instead.';
    return { source: found ?? screens.find((s) => s.display_id === primary) ?? screens[0], warning };
  }

  /** Display id of the captured screen, or null when a window is captured. */
  const capturedDisplayId = (): number | null => {
    const [kind, value] = settings.get().sourceKey.split(':');
    if (kind !== 'screen') return null;
    return value === 'primary' ? screen.getPrimaryDisplay().id : Number(value);
  };

  // ---------- Play here window ----------

  let playWin: BrowserWindow | null = null;
  let playMenu = false;

  const playState = (): PlayState => {
    const st = settings.get();
    return { open: !!playWin && !playWin.isDestroyed(), view: st.playView, fit: st.playFit, displayId: st.playDisplayId, menu: playMenu };
  };

  const playDisplay = (): Electron.Display => {
    const all = screen.getAllDisplays();
    const byId = all.find((d) => d.id === settings.get().playDisplayId);
    if (byId) return byId;
    // Default: a monitor that is not being captured (the game sits on the captured one).
    const captured = capturedDisplayId();
    const primary = screen.getPrimaryDisplay();
    if (captured === null || captured !== primary.id) return primary;
    return all.find((d) => d.id !== captured) ?? primary;
  };

  function placePlayWindow(): void {
    if (playWin && !playWin.isDestroyed()) playWin.setBounds(playDisplay().bounds);
  }

  const setPlayView = (m: ViewMode) => settings.update({ playView: m });

  function nextPlayDisplay(): void {
    const all = screen.getAllDisplays();
    const cur = playDisplay();
    const next = all[(all.findIndex((d) => d.id === cur.id) + 1) % all.length] ?? cur;
    settings.update({ playDisplayId: next.id });
    placePlayWindow();
  }

  const MENU_KEYS: [string, () => void][] = [
    ...VIEW_MODES.map((m, i): [string, () => void] => [String(i + 1), () => setPlayView(m)]),
    ['S', () => settings.update({ playFit: settings.get().playFit === 'contain' ? 'stretch' : 'contain' })],
    ['D', () => nextPlayDisplay()],
    ['X', () => closePlay()],
    ['Escape', () => setPlayMenu(false)],
  ];

  function setPlayMenu(open: boolean): void {
    if (playMenu === open) return;
    playMenu = open;
    for (const [key, run] of MENU_KEYS) {
      if (!open) {
        globalShortcut.unregister(key);
        continue;
      }
      globalShortcut.register(key, () => {
        run();
        pushState();
      });
    }
    // While the menu is open the PC's keys must reach these shortcuts, not the virtual controller.
    if (pcEnabled) pc.pause(open);
    pushState();
  }

  function openPlay(): void {
    if (playWin && !playWin.isDestroyed()) {
      placePlayWindow();
      playWin.showInactive();
      return;
    }
    const w = new BrowserWindow({
      ...playDisplay().bounds,
      title: 'Couch Stream Play here',
      frame: false,
      show: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      movable: false,
      fullscreenable: false,
      hasShadow: false,
      backgroundColor: '#000000',
      webPreferences: {
        preload: join(here, '../preload/play.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    playWin = w;
    w.webContents.on('will-navigate', (e) => e.preventDefault());
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    if (!app.isPackaged) w.webContents.on('console-message', (e) => console.log(`[play:${e.level}] ${e.message}`));
    // Above the game, never takes keyboard focus or clicks (the game keeps both), and left out of the
    // capture so the laptops never see it. Order matters: making a hidden window click-through stops
    // Windows from honouring the exclude-from-capture flag, so all of this happens after it is shown.
    w.once('ready-to-show', () => {
      w.showInactive();
      w.setAlwaysOnTop(true, 'screen-saver');
      w.setIgnoreMouseEvents(true);
      w.setContentProtection(true);
      // Windows may shrink a new window to the work area (above the taskbar); cover the whole monitor.
      placePlayWindow();
    });
    w.on('closed', () => {
      if (playWin === w) playWin = null;
      setPlayMenu(false);
      globalShortcut.unregister('F1');
      globalShortcut.unregister('F2');
      pushState();
    });
    const okF1 = globalShortcut.register('F1', () => setPlayMenu(!playMenu));
    const okF2 = globalShortcut.register('F2', () => {
      setPlayView(VIEW_MODES[(VIEW_MODES.indexOf(settings.get().playView) + 1) % VIEW_MODES.length]!);
      pushState();
    });
    if (!okF1 || !okF2) console.warn('[couch] F1/F2 are taken by another app; use the host window to change the view');
    if (process.env.ELECTRON_RENDERER_URL) void w.loadURL(`${process.env.ELECTRON_RENDERER_URL}/play.html`);
    else void w.loadFile(join(here, '../renderer/play.html'));
  }

  function closePlay(): void {
    if (playWin && !playWin.isDestroyed()) playWin.close();
  }

  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed'] as const) {
    screen.on(ev as 'display-added', () => {
      placePlayWindow();
      pushState();
    });
  }

  // ---------- this PC's keyboard and mouse as a controller ----------

  const kbmExe = app.isPackaged ? join(process.resourcesPath, 'couch-kbm.exe') : join(app.getAppPath(), 'resources', 'couch-kbm.exe');
  const FULL_MSG = 'All 4 player slots are taken, so this PC cannot join as a player.';
  let pcEnabled = false;
  let pcSeq = 0;
  const pc = new PcPlayer(kbmExe, {
    onStatus: () => pushState(),
    onKill: () => stopEverything(),
  });
  pc.setAim(settings.get().aim);

  function setPcPlayer(on: boolean): void {
    if (on === pcEnabled) return;
    if (!on) {
      pcEnabled = false;
      pc.stop();
      players.leave(PC_PLAYER_ID);
      return;
    }
    const r = players.join(PC_PLAYER_ID, 'This PC (keyboard & mouse)');
    if ('deny' in r) {
      if (!errors.includes(FULL_MSG)) errors.push(FULL_MSG);
      setTimeout(() => {
        const i = errors.indexOf(FULL_MSG);
        if (i >= 0) errors.splice(i, 1);
        pushState();
      }, 6000);
      return;
    }
    pcEnabled = true;
    pcSeq = 0;
    pc.start();
  }

  const pcTick = setInterval(() => {
    if (!pcEnabled) return;
    pcSeq = (pcSeq + 1) >>> 0 || 1;
    players.input(PC_PLAYER_ID, encodeInput(pcSeq, [pc.pad(performance.now())]));
  }, 8);

  const state = (): HostState => ({
    pin: pairing.currentPin(),
    pinLocked: pairing.isLocked(),
    certCode: shortCode(cert.fingerprintHex),
    port: PORT,
    addresses: addresses(),
    tailscaleName,
    players: players.list(),
    paired: pairing.list(),
    paused: signaling?.isPaused() ?? false,
    errors: [...errors, ...(sourceWarning ? [sourceWarning] : []), ...(pc.state.status === 'error' ? [pc.state.detail] : [])],
    sourceKey: settings.get().sourceKey === 'screen:primary' ? `screen:${screen.getPrimaryDisplay().id}` : settings.get().sourceKey,
    displays: displays(),
    play: playState(),
    pcPlayer: { enabled: pcEnabled, ...pc.state, aim: settings.get().aim },
    crop: settings.get().crop,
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
    if (playWin && !playWin.isDestroyed()) playWin.webContents.send(IPC.playState, s.play);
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
    setPcPlayer(false);
    closePlay();
    signaling?.setPaused(true);
    for (const id of [...sessions.keys()]) endSession(id, { t: 'kicked' });
    players.kickAll();
    signaling?.closeAll();
    pushState();
  };

  try {
    signaling = await startSignaling({
      port: PORT,
      tls: cert,
      pairing,
      onSession: (s) => {
        const r = players.join(s.deviceId, s.name);
        if ('deny' in r) return { deny: r.deny };
        sessions.set(s.deviceId, s);
        lastSlots.delete(s.deviceId);
        setImmediate(sendSlots);
        s.onMessage((m) => {
          if (m.t === 'answer' || m.t === 'ice' || m.t === 'view') send(IPC.signal, s.deviceId, m);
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
    errors.push(`Could not listen on port ${PORT}: ${(e as Error).message}. Is another copy running?`);
  }

  ipcMain.on(IPC.sendSignal, (e, deviceId: unknown, m: unknown) => {
    if (!fromWin(e) || !validId(deviceId) || typeof m !== 'object' || m === null) return;
    const msg = m as HostMsg;
    // The renderer may only send WebRTC negotiation to clients.
    if (msg.t !== 'offer' && msg.t !== 'ice' && msg.t !== 'view') return;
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
    if (deviceId === PC_PLAYER_ID) {
      setPcPlayer(false);
      pushState();
      return;
    }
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

  ipcMain.handle(IPC.listSources, (e) => (fromWin(e) ? listSources() : []));
  ipcMain.on(IPC.setSource, (e, key: unknown) => {
    if (!fromWin(e) || typeof key !== 'string' || !/^(screen|window):.{1,200}$/s.test(key)) return;
    settings.update({ sourceKey: key });
    sourceWarning = null;
    send(IPC.recapture);
    if (playWin && !playWin.isDestroyed()) {
      placePlayWindow();
      playWin.webContents.send(IPC.recapture);
    }
    pushState();
  });
  ipcMain.on(IPC.setCrop, (e, on: unknown) => {
    if (!fromWin(e) || typeof on !== 'boolean') return;
    settings.update({ crop: on });
    pushState();
  });
  ipcMain.on(IPC.setPlay, (e, p: unknown) => {
    if (!fromWin(e) || typeof p !== 'object' || p === null) return;
    const o = p as Record<string, unknown>;
    if (isViewMode(o.view)) settings.update({ playView: o.view });
    if (o.fit === 'contain' || o.fit === 'stretch') settings.update({ playFit: o.fit });
    if ('displayId' in o && (o.displayId === null || (typeof o.displayId === 'number' && Number.isInteger(o.displayId)))) {
      settings.update({ playDisplayId: o.displayId as number | null });
      placePlayWindow();
    }
    if (o.open === true) openPlay();
    if (o.open === false) closePlay();
    pushState();
  });
  ipcMain.on(IPC.setPcPlayer, (e, on: unknown) => {
    if (!fromWin(e) || typeof on !== 'boolean') return;
    setPcPlayer(on);
    pushState();
  });
  ipcMain.on(IPC.setAim, (e, aim: unknown) => {
    if (!fromWin(e)) return;
    pc.setAim(settings.update({ aim: sanitizeAim(aim) }).aim);
    pushState();
  });
  ipcMain.on(IPC.playReady, (e) => {
    if (playWin && e.sender === playWin.webContents) playWin.webContents.send(IPC.playState, playState());
  });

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
    clearInterval(pcTick);
    pc.stop();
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
