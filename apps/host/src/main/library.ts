import { app, nativeImage, shell } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { win32 as path } from 'node:path';
import { MAX_ICON_CHARS } from '@couch/shared';
import {
  epicAppName,
  gameFolderFor,
  launchUrlAllowed,
  nameFromFile,
  parseAcfInstallDir,
  parseSteamLibraries,
  parseUrlFile,
  safeWatchDir,
  steamAppId,
  type GameEntry,
  type GameLaunch,
} from './games';
import type { Helper } from './helper';

/** Turns a dropped or picked .exe / .lnk / .url into a library entry (without an id). */
export async function resolveGameFile(file: string): Promise<Omit<GameEntry, 'id'>> {
  const ext = path.extname(file).toLowerCase();
  let launch: GameLaunch;
  let iconSrc: string | null = null;
  if (ext === '.exe') {
    launch = { kind: 'exe', exe: file, args: '', cwd: path.dirname(file) };
    iconSrc = file;
  } else if (ext === '.lnk') {
    const l = shell.readShortcutLink(file);
    if (!l.target || path.extname(l.target).toLowerCase() !== '.exe') throw new Error('This shortcut does not start a program.');
    launch = { kind: 'exe', exe: l.target, args: l.args ?? '', cwd: l.cwd || path.dirname(l.target) };
    iconSrc = l.icon && existsSync(l.icon) ? l.icon : l.target;
  } else if (ext === '.url') {
    const { url, iconFile } = parseUrlFile(readFileSync(file, 'latin1'));
    if (!url || !launchUrlAllowed(url)) throw new Error('This shortcut does not start a game.');
    launch = { kind: 'url', url };
    iconSrc = iconFile && existsSync(iconFile) ? iconFile : null;
  } else {
    throw new Error('Only .exe files and shortcuts (.lnk, .url) can be added.');
  }
  const [watchDir, icon] = await Promise.all([findWatchDir(launch), iconFor(iconSrc ?? file)]);
  return { name: nameFromFile(file), launch, watchDir, icon };
}

async function iconFor(src: string): Promise<string | null> {
  try {
    const lower = src.toLowerCase();
    let img = lower.endsWith('.ico') || lower.endsWith('.png') ? nativeImage.createFromPath(src) : await app.getFileIcon(src, { size: 'large' });
    if (img.isEmpty()) return null;
    for (const size of [64, 48, 32]) {
      img = img.resize({ width: size, height: size, quality: 'best' });
      const url = img.toDataURL();
      if (url.length <= MAX_ICON_CHARS) return url;
    }
  } catch {
    /* no icon */
  }
  return null;
}

// ---------- where a game's files live (to see whether it runs) ----------

async function findWatchDir(launch: GameLaunch): Promise<string | null> {
  const steam = steamAppId(launch);
  if (steam) return safeWatchDir(await steamInstallDir(steam));
  if (launch.kind === 'url') {
    const epic = epicAppName(launch.url);
    return epic ? safeWatchDir(epicInstallDir(epic)) : null;
  }
  return safeWatchDir(gameFolderFor(launch.exe)) ?? safeWatchDir(path.dirname(launch.exe));
}

function regValue(key: string, name: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile('reg', ['query', key, '/v', name], { windowsHide: true, timeout: 4000 }, (err, out) => {
      if (err) return resolve(null);
      const m = new RegExp(`${name}\\s+REG_\\w+\\s+(.+)`, 'i').exec(String(out));
      resolve(m?.[1]?.trim() ?? null);
    });
  });
}

async function steamInstallDir(appId: string): Promise<string | null> {
  const root = (await regValue('HKCU\\Software\\Valve\\Steam', 'SteamPath'))?.replace(/\//g, '\\') ?? 'C:\\Program Files (x86)\\Steam';
  const libs = new Set([root]);
  try {
    for (const p of parseSteamLibraries(readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8'))) libs.add(p);
  } catch {
    /* only the main library */
  }
  for (const lib of libs) {
    try {
      const dir = parseAcfInstallDir(readFileSync(path.join(lib, 'steamapps', `appmanifest_${appId}.acf`), 'utf8'));
      if (dir) return path.join(lib, 'steamapps', 'common', dir);
    } catch {
      /* not in this library */
    }
  }
  return null;
}

function epicInstallDir(appName: string): string | null {
  const dir = path.join(process.env.ProgramData ?? 'C:\\ProgramData', 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests');
  try {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.item')) continue;
      try {
        const m = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as { AppName?: string; MainGameAppName?: string; InstallLocation?: string };
        if ((m.AppName === appName || m.MainGameAppName === appName) && m.InstallLocation) return m.InstallLocation;
      } catch {
        /* skip unreadable manifest */
      }
    }
  } catch {
    /* Epic not installed */
  }
  return null;
}

// ---------- start, close, watch ----------

export async function startGame(g: GameEntry): Promise<void> {
  const l = g.launch;
  if (l.kind === 'url') {
    if (!launchUrlAllowed(l.url)) throw new Error('its shortcut is not allowed');
    await shell.openExternal(l.url);
    return;
  }
  if (!existsSync(l.exe)) throw new Error('its file was moved or deleted. Remove it from the library and add it again');
  await new Promise<void>((resolve, reject) => {
    // The shortcut's arguments go through exactly as written; argv[0] is quoted like Explorer does.
    const child = spawn(l.exe, l.args ? [l.args] : [], {
      cwd: existsSync(l.cwd) ? l.cwd : path.dirname(l.exe),
      detached: true,
      stdio: 'ignore',
      windowsVerbatimArguments: true,
      argv0: `"${l.exe}"`,
    });
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
    child.once('error', (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return reject(new Error('its file was not found'));
      // Games that need administrator rights cannot be spawned directly; let Windows ask.
      void shell.openPath(l.exe).then((msg) => (msg ? reject(new Error(msg)) : resolve()));
    });
  });
}

export async function closeGame(helper: Helper, g: GameEntry, force: boolean): Promise<number> {
  if (!g.watchDir) return 0;
  const out = await helper.run(['close', g.watchDir, force ? '1' : '0']);
  return Number.parseInt(out.trim(), 10) || 0;
}

/** Ids of library games with a program running in their folder. */
export async function runningGames(helper: Helper, games: GameEntry[]): Promise<Set<string>> {
  const watched = games.filter((g) => g.watchDir);
  const out = new Set<string>();
  if (watched.length === 0 || !helper.available()) return out;
  const text = await helper.run(['procs', ...watched.map((g) => g.watchDir!)]);
  for (const line of text.split(/\r?\n/)) {
    const i = Number.parseInt(line, 10);
    const g = Number.isInteger(i) ? watched[i] : undefined;
    if (g) out.add(g.id);
  }
  return out;
}
