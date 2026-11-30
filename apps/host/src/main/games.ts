import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { win32 as path } from 'node:path';
import { MAX_GAMES, MAX_ICON_CHARS, cleanGameName, isGameId, type GameInfo } from '@couch/shared';

/** How a library game starts. Paths come only from files the person at the PC added. */
export type GameLaunch = { kind: 'exe'; exe: string; args: string; cwd: string } | { kind: 'url'; url: string };

export interface GameEntry {
  id: string;
  name: string;
  launch: GameLaunch;
  /** The game counts as running while a program inside this folder runs. null = cannot tell. */
  watchDir: string | null;
  icon: string | null;
}

export const GAME_FILE_TYPES = ['.exe', '.lnk', '.url'] as const;
const MAX_PATH = 1024;
const MAX_ARGS = 2048;
/** Schemes a .url shortcut may not use: they open files or run script rather than start a game. */
const BLOCKED_SCHEMES = new Set(['file:', 'javascript:', 'vbscript:', 'data:', 'ms-settings:', 'search-ms:']);

export const newGameId = (): string => randomBytes(8).toString('hex');

export function isGameFile(p: unknown): p is string {
  return typeof p === 'string' && p.length > 3 && p.length <= MAX_PATH && path.isAbsolute(p) && (GAME_FILE_TYPES as readonly string[]).includes(path.extname(p).toLowerCase());
}

export function launchUrlAllowed(url: string): boolean {
  try {
    const u = new URL(url);
    return !BLOCKED_SCHEMES.has(u.protocol.toLowerCase());
  } catch {
    return false;
  }
}

/** Reads URL= and IconFile= from an Internet Shortcut (.url) file. */
export function parseUrlFile(text: string): { url: string | null; iconFile: string | null } {
  let url: string | null = null;
  let iconFile: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const m = /^(URL|IconFile)\s*=\s*(.+)$/i.exec(line);
    if (!m) continue;
    if (m[1]!.toLowerCase() === 'url' && url === null) url = m[2]!.trim();
    if (m[1]!.toLowerCase() === 'iconfile' && iconFile === null) iconFile = m[2]!.trim();
  }
  return { url, iconFile };
}

/** Steam app id from steam://rungameid/123, steam://run/123, or "steam.exe -applaunch 123". */
export function steamAppId(launch: GameLaunch): string | null {
  if (launch.kind === 'url') return /^steam:\/\/(?:rungameid|run|launch)\/(\d{1,10})/i.exec(launch.url)?.[1] ?? null;
  if (path.basename(launch.exe).toLowerCase() !== 'steam.exe') return null;
  return /-applaunch\s+(\d{1,10})/i.exec(launch.args)?.[1] ?? /steam:\/\/(?:rungameid|run)\/(\d{1,10})/i.exec(launch.args)?.[1] ?? null;
}

/** Epic's app name from com.epicgames.launcher://apps/<namespace>%3A<catalog>%3A<appName>?action=launch. */
export function epicAppName(url: string): string | null {
  const m = /^com\.epicgames\.launcher:\/\/apps\/([^?]+)/i.exec(url);
  if (!m) return null;
  let id: string;
  try {
    id = decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
  const last = id.split(':').pop();
  return last && /^[\w.-]{1,128}$/.test(last) ? last : null;
}

/** Library folders listed in Steam's libraryfolders.vdf. */
export function parseSteamLibraries(vdf: string): string[] {
  const out: string[] = [];
  for (const m of vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)) out.push(m[1]!.replace(/\\\\/g, '\\'));
  return out;
}

export function parseAcfInstallDir(acf: string): string | null {
  return /"installdir"\s+"((?:[^"\\]|\\.)*)"/i.exec(acf)?.[1]?.replace(/\\\\/g, '\\') ?? null;
}

/**
 * A folder is only worth watching (and closing programs in) when it belongs to one game: never a drive,
 * Windows, Program Files, a user folder or a store's own folder.
 */
export function safeWatchDir(dir: string | null, env: Record<string, string | undefined> = process.env): string | null {
  if (!dir || !path.isAbsolute(dir)) return null;
  const norm = path.resolve(dir).replace(/\\+$/, '');
  const lower = norm.toLowerCase();
  const parts = lower.split('\\').filter(Boolean);
  if (parts.length < 2) return null;
  const broad = [
    env.WINDIR ?? 'C:\\Windows',
    env.ProgramFiles ?? 'C:\\Program Files',
    env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)',
    env.ProgramData ?? 'C:\\ProgramData',
    env.USERPROFILE ?? 'C:\\Users\\Default',
    env.APPDATA ?? '',
    env.LOCALAPPDATA ?? '',
    'C:\\Users',
  ]
    .filter(Boolean)
    .map((p) => path.resolve(p).toLowerCase());
  if (broad.includes(lower)) return null;
  // Inside Windows itself, or straight inside a user folder's AppData: too broad or not a game.
  const windir = path.resolve(env.WINDIR ?? 'C:\\Windows').toLowerCase();
  if (lower.startsWith(`${windir}\\`)) return null;
  const last = parts[parts.length - 1]!;
  if (['steamapps', 'common', 'steam', 'epic games', 'launcher', 'games', 'bin', 'desktop', 'downloads', 'documents'].includes(last) && parts.length < 4) return null;
  if (last === 'common' && parts[parts.length - 2] === 'steamapps') return null;
  if (last === 'steam' || last === 'steamapps' || last === 'epic games') return null;
  return norm;
}

/**
 * Name for a game from its file name: "Call of Duty Black Ops.lnk" → "Call of Duty Black Ops",
 * "SlayTheSpire2.exe - Shortcut.lnk" → "Slay The Spire 2".
 */
export function nameFromFile(file: string): string {
  let base = path
    .basename(file, path.extname(file))
    .replace(/\s*-\s*(shortcut|kopie|copy|verknüpfung|prečac)$/i, '')
    .replace(/\.exe$/i, '')
    .replace(/[_]+/g, ' ')
    .trim();
  // Program names without spaces read better split at word starts and numbers.
  if (!base.includes(' ')) base = base.replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([0-9])([A-Za-z])/g, '$1 $2');
  return cleanGameName(base.slice(0, 60)) ?? 'Game';
}

/**
 * The folder that holds a whole game for an .exe: Unreal games keep the real program in
 * <game>\<Project>\Binaries\Win64 next to a launcher in <game>, so watch <game>.
 */
export function gameFolderFor(exe: string): string {
  const dir = path.dirname(exe);
  const unreal = /^(.*)\\[^\\]+\\Binaries\\(Win64|Win32|WinGDK)$/i.exec(dir);
  if (unreal) return unreal[1]!;
  if (/\\(bin|bin64|bin32|x64|x86|win64)$/i.test(dir)) return path.dirname(dir);
  return dir;
}

function sanitizeLaunch(v: unknown): GameLaunch | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  if (o.kind === 'url' && typeof o.url === 'string' && o.url.length <= MAX_PATH && launchUrlAllowed(o.url)) return { kind: 'url', url: o.url };
  if (o.kind !== 'exe' || typeof o.exe !== 'string' || !path.isAbsolute(o.exe) || o.exe.length > MAX_PATH) return null;
  if (path.extname(o.exe).toLowerCase() !== '.exe') return null;
  const args = typeof o.args === 'string' && o.args.length <= MAX_ARGS ? o.args : '';
  const cwd = typeof o.cwd === 'string' && path.isAbsolute(o.cwd) && o.cwd.length <= MAX_PATH ? o.cwd : path.dirname(o.exe);
  return { kind: 'exe', exe: o.exe, args, cwd };
}

export function sanitizeEntry(v: unknown): GameEntry | null {
  if (typeof v !== 'object' || v === null) return null;
  const o = v as Record<string, unknown>;
  const name = cleanGameName(o.name);
  const launch = sanitizeLaunch(o.launch);
  if (!isGameId(o.id) || !name || !launch) return null;
  const watchDir = typeof o.watchDir === 'string' ? safeWatchDir(o.watchDir) : null;
  const icon = typeof o.icon === 'string' && o.icon.length <= MAX_ICON_CHARS && o.icon.startsWith('data:image/png;base64,') ? o.icon : null;
  return { id: o.id, name, launch, watchDir, icon };
}

export const toGameInfo = (g: GameEntry): GameInfo => ({ id: g.id, name: g.name, icon: g.icon });

/** The library, kept in games.json in the host's data folder. */
export class LibraryStore {
  private games: GameEntry[] = [];

  constructor(private readonly file: string) {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      if (Array.isArray(raw)) this.games = raw.map(sanitizeEntry).filter((g): g is GameEntry => g !== null).slice(0, MAX_GAMES);
    } catch {
      /* first run or unreadable: empty library */
    }
  }

  list(): GameEntry[] {
    return this.games.map((g) => ({ ...g }));
  }

  get(id: string): GameEntry | undefined {
    return this.games.find((g) => g.id === id);
  }

  isFull(): boolean {
    return this.games.length >= MAX_GAMES;
  }

  /** Adds a game; a second copy of the same launch target replaces nothing and returns the existing one. */
  add(entry: Omit<GameEntry, 'id'>): GameEntry | null {
    const same = this.games.find((g) => JSON.stringify(g.launch).toLowerCase() === JSON.stringify(entry.launch).toLowerCase());
    if (same) return same;
    if (this.isFull()) return null;
    const g = sanitizeEntry({ ...entry, id: newGameId() });
    if (!g) return null;
    this.games.push(g);
    this.save();
    return g;
  }

  remove(id: string): void {
    this.games = this.games.filter((g) => g.id !== id);
    this.save();
  }

  rename(id: string, name: string): void {
    const clean = cleanGameName(name);
    const g = this.games.find((x) => x.id === id);
    if (!g || !clean) return;
    g.name = clean;
    this.save();
  }

  move(id: string, delta: number): void {
    const i = this.games.findIndex((g) => g.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= this.games.length) return;
    const [g] = this.games.splice(i, 1);
    this.games.splice(j, 0, g!);
    this.save();
  }

  private save(): void {
    try {
      writeFileSync(this.file, JSON.stringify(this.games, null, 2));
    } catch {
      /* not fatal: the change just won't survive a restart */
    }
  }
}
