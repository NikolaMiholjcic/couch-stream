import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  LibraryStore,
  epicAppName,
  gameFolderFor,
  isGameFile,
  launchUrlAllowed,
  nameFromFile,
  parseAcfInstallDir,
  parseSteamLibraries,
  parseUrlFile,
  safeWatchDir,
  sanitizeEntry,
  steamAppId,
  type GameEntry,
} from '../src/main/games';
import { GameRunner, START_GRACE_MS } from '../src/main/runner';
import { addResolution, installScript, isVirtualDisplay, parseDisplays, parseModes, pickHz, pickRealMain, pickVirtual, RESTART_SCRIPT, validSize } from '../src/main/vscreen';

const ENV = { WINDIR: 'C:\\Windows', ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\Program Files (x86)', ProgramData: 'C:\\ProgramData', USERPROFILE: 'C:\\Users\\me' };

test('game files: only .exe, .lnk and .url with absolute paths', () => {
  expect(isGameFile('C:\\Games\\BO1\\BlackOps.exe')).toBe(true);
  expect(isGameFile('C:\\Users\\me\\Desktop\\Black Ops.lnk')).toBe(true);
  expect(isGameFile('C:\\Users\\me\\Desktop\\Black Ops.URL')).toBe(true);
  expect(isGameFile('C:\\x\\evil.bat')).toBe(false);
  expect(isGameFile('C:\\x\\script.ps1')).toBe(false);
  expect(isGameFile('relative\\game.exe')).toBe(false);
  expect(isGameFile(42)).toBe(false);
});

test('.url files: Steam shortcut', () => {
  const text = '[{000214A0-0000-0000-C000-000000000046}]\r\nProp3=19,0\r\n[InternetShortcut]\r\nIDList=\r\nIconIndex=0\r\nURL=steam://rungameid/42700\r\nIconFile=C:\\Program Files (x86)\\Steam\\steam\\games\\abc.ico\r\n';
  expect(parseUrlFile(text)).toEqual({ url: 'steam://rungameid/42700', iconFile: 'C:\\Program Files (x86)\\Steam\\steam\\games\\abc.ico' });
  expect(steamAppId({ kind: 'url', url: 'steam://rungameid/42700' })).toBe('42700');
  expect(steamAppId({ kind: 'exe', exe: 'C:\\Program Files (x86)\\Steam\\steam.exe', args: '-applaunch 42700 -foo', cwd: 'C:\\' })).toBe('42700');
  expect(steamAppId({ kind: 'exe', exe: 'C:\\Games\\game.exe', args: '-applaunch 1', cwd: 'C:\\' })).toBeNull();
});

test('launch URLs: games yes, files and scripts no', () => {
  expect(launchUrlAllowed('steam://rungameid/42700')).toBe(true);
  expect(launchUrlAllowed('com.epicgames.launcher://apps/fn%3A4fe75%3AFortnite?action=launch&silent=true')).toBe(true);
  expect(launchUrlAllowed('file:///C:/Windows/System32/cmd.exe')).toBe(false);
  expect(launchUrlAllowed('javascript:alert(1)')).toBe(false);
  expect(launchUrlAllowed('not a url')).toBe(false);
});

test('Epic app name', () => {
  expect(epicAppName('com.epicgames.launcher://apps/fn%3A4fe75bbc5a674f4f9b356b5c90567da5%3AFortnite?action=launch&silent=true')).toBe('Fortnite');
  expect(epicAppName('steam://rungameid/1')).toBeNull();
});

test('Steam library files', () => {
  const vdf = '"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n\t"1"\n\t{\n\t\t"path"\t\t"D:\\\\SteamLibrary"\n\t}\n}';
  expect(parseSteamLibraries(vdf)).toEqual(['C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary']);
  expect(parseAcfInstallDir('"AppState"\n{\n\t"appid"\t\t"42700"\n\t"installdir"\t\t"Call of Duty Black Ops"\n}')).toBe('Call of Duty Black Ops');
});

test('watch folders: one game, never something broad', () => {
  expect(safeWatchDir('D:\\SteamLibrary\\steamapps\\common\\Call of Duty Black Ops', ENV)).toBe('D:\\SteamLibrary\\steamapps\\common\\Call of Duty Black Ops');
  expect(safeWatchDir('C:\\Games\\BO1', ENV)).toBe('C:\\Games\\BO1');
  expect(safeWatchDir('C:\\Games\\BO1\\', ENV)).toBe('C:\\Games\\BO1');
  for (const broad of ['C:\\', 'D:\\', 'C:\\Windows', 'C:\\Windows\\System32', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\Program Files (x86)\\Steam', 'D:\\SteamLibrary\\steamapps\\common', 'C:\\Users', 'C:\\Users\\me', 'C:\\Games']) {
    expect([broad, safeWatchDir(broad, ENV)]).toEqual([broad, null]);
  }
  expect(safeWatchDir(null, ENV)).toBeNull();
  expect(safeWatchDir('relative\\dir', ENV)).toBeNull();
});

test('names from files', () => {
  expect(nameFromFile('C:\\Users\\me\\Desktop\\Call of Duty Black Ops.lnk')).toBe('Call of Duty Black Ops');
  expect(nameFromFile('C:\\Games\\my_game.exe')).toBe('my game');
});

test('entries: bad ones are dropped on load', () => {
  const ok = { id: 'abcdef1234567890', name: 'BO1', launch: { kind: 'exe', exe: 'C:\\Games\\BO1\\BlackOps.exe', args: '', cwd: 'C:\\Games\\BO1' }, watchDir: 'C:\\Games\\BO1', icon: null };
  expect(sanitizeEntry(ok)).toEqual(ok);
  expect(sanitizeEntry({ ...ok, launch: { kind: 'exe', exe: 'C:\\x\\run.bat', args: '', cwd: 'C:\\x' } })).toBeNull();
  expect(sanitizeEntry({ ...ok, launch: { kind: 'url', url: 'file:///C:/x.exe' } })).toBeNull();
  expect(sanitizeEntry({ ...ok, watchDir: 'C:\\' })!.watchDir).toBeNull();
  expect(sanitizeEntry({ ...ok, id: '../../x' })).toBeNull();
});

test('library store: add, dedupe, rename, move, remove, persist', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'couch-lib-')), 'games.json');
  const lib = new LibraryStore(file);
  const a = lib.add({ name: 'A', launch: { kind: 'exe', exe: 'C:\\Games\\A\\a.exe', args: '', cwd: 'C:\\Games\\A' }, watchDir: 'C:\\Games\\A', icon: null })!;
  const b = lib.add({ name: 'B', launch: { kind: 'url', url: 'steam://rungameid/1' }, watchDir: null, icon: null })!;
  expect(lib.add({ name: 'A again', launch: { kind: 'exe', exe: 'c:\\games\\a\\A.EXE', args: '', cwd: 'C:\\Games\\A' }, watchDir: null, icon: null })!.id).toBe(a.id);
  lib.rename(b.id, '  Bee  ');
  lib.move(b.id, -1);
  expect(new LibraryStore(file).list().map((g) => g.name)).toEqual(['Bee', 'A']);
  lib.remove(a.id);
  expect(new LibraryStore(file).list().map((g) => g.id)).toEqual([b.id]);
});

test('library store: unreadable file means an empty library', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'couch-lib-')), 'games.json');
  writeFileSync(file, '{not json');
  expect(new LibraryStore(file).list()).toEqual([]);
});

function runnerWith(games: GameEntry[]) {
  let now = 1000;
  const started: string[] = [];
  const closed: [string, boolean][] = [];
  let closeCount = 1;
  const r = new GameRunner(
    {
      now: () => now,
      start: async (g) => {
        if (g.name === 'Broken') throw new Error('its file was not found');
        started.push(g.id);
      },
      close: async (g, force) => {
        closed.push([g.id, force]);
        return closeCount;
      },
    },
    (id) => games.find((g) => g.id === id),
  );
  return { r, started, closed, tick: (ms: number) => (now += ms), setCloseCount: (n: number) => (closeCount = n) };
}

const tracked: GameEntry = { id: 'tracked01', name: 'BO1', launch: { kind: 'exe', exe: 'C:\\Games\\BO1\\a.exe', args: '', cwd: 'C:\\Games\\BO1' }, watchDir: 'C:\\Games\\BO1', icon: null };
const other: GameEntry = { ...tracked, id: 'tracked02', name: 'BO2', watchDir: 'C:\\Games\\BO2' };
const loose: GameEntry = { id: 'untracked', name: 'Epic thing', launch: { kind: 'url', url: 'com.epicgames.launcher://apps/x' }, watchDir: null, icon: null };
const broken: GameEntry = { ...tracked, id: 'broken001', name: 'Broken' };

test('runner: start, seen running, closed, idle', async () => {
  const { r, started, closed } = runnerWith([tracked, other]);
  expect(r.state(true)).toEqual({ phase: 'idle', id: null, tracked: false, canLaunch: true });
  expect((await r.launch('tracked01')).ok).toBe(true);
  expect(started).toEqual(['tracked01']);
  expect(r.state(true).phase).toBe('starting');
  expect(r.observe(new Set())).toBe(false); // still within the grace period
  expect(r.observe(new Set(['tracked01']))).toBe(true);
  expect(r.state(false)).toEqual({ phase: 'running', id: 'tracked01', tracked: true, canLaunch: false });
  // A second game is refused while the first one runs.
  expect(await r.launch('tracked02')).toEqual({ ok: false, text: 'BO1 is still running. Close it first.' });
  expect((await r.close(false)).ok).toBe(true);
  expect(closed).toEqual([['tracked01', false]]);
  expect(r.state(true).phase).toBe('closing');
  expect(r.observe(new Set())).toBe(true);
  expect(r.state(true).phase).toBe('idle');
});

test('runner: a launch that never shows up times out', async () => {
  const { r, tick } = runnerWith([tracked]);
  await r.launch('tracked01');
  tick(START_GRACE_MS + 1);
  expect(r.observe(new Set())).toBe(true);
  expect(r.state(true).phase).toBe('idle');
});

test('runner: untracked games run until marked closed or replaced', async () => {
  const { r } = runnerWith([loose, tracked]);
  await r.launch('untracked');
  expect(r.state(true)).toEqual({ phase: 'running', id: 'untracked', tracked: false, canLaunch: true });
  expect(r.observe(new Set())).toBe(false);
  // Cannot see it, so another game may be started.
  expect((await r.launch('tracked01')).ok).toBe(true);
  expect(r.state(true).id).toBe('tracked01');
  await r.launch('untracked').catch(() => null);
  const { r: r2 } = runnerWith([loose]);
  await r2.launch('untracked');
  expect((await r2.close(false)).ok).toBe(true);
  expect(r2.state(true).phase).toBe('idle');
});

test('runner: failures and no-window closes are reported', async () => {
  const { r, setCloseCount } = runnerWith([tracked, broken]);
  expect(await r.launch('broken001')).toEqual({ ok: false, text: 'Broken did not start: its file was not found' });
  expect(r.state(true).phase).toBe('idle');
  expect(await r.launch('nope00000')).toEqual({ ok: false, text: 'That game is no longer in the library.' });
  expect((await r.close(false)).ok).toBe(false);
  await r.launch('tracked01');
  r.observe(new Set(['tracked01']));
  setCloseCount(0);
  expect(await r.close(false)).toEqual({ ok: false, text: 'BO1 has no window to close. Use Force close.' });
  expect((await r.close(true)).ok).toBe(true);
});

test('runner: a library game started from the desktop counts as running', () => {
  const { r } = runnerWith([tracked]);
  expect(r.observe(new Set(['tracked01']))).toBe(true);
  expect(r.state(true)).toEqual({ phase: 'running', id: 'tracked01', tracked: true, canLaunch: true });
});

test('virtual screen: sizes', () => {
  expect(validSize(1920, 2160)).toBe(true);
  expect(validSize(3840, 1080)).toBe(true);
  expect(validSize(1921, 1080)).toBe(false);
  expect(validSize(100, 100)).toBe(false);
  expect(validSize(10000, 1080)).toBe(false);
  expect(validSize('1920', 1080)).toBe(false);
});

test('virtual screen: settings file gets the new size once', () => {
  const xml = '<vdd_settings>\n    <resolutions>\n        <resolution>\n            <width>1920</width>\n            <height>1080</height>\n            <refresh_rate>30</refresh_rate>\n        </resolution>\n    </resolutions>\n</vdd_settings>';
  expect(addResolution(xml, 1920, 1080, 60)).toBeNull();
  const next = addResolution(xml, 1920, 2160, 60)!;
  expect(next).toContain('<width>1920</width>\n            <height>2160</height>');
  expect(next.indexOf('2160')).toBeLessThan(next.indexOf('</resolutions>'));
  expect(addResolution(next, 1920, 2160, 60)).toBeNull();
  expect(() => addResolution('<vdd_settings/>', 1920, 2160, 60)).toThrow();
});

test('virtual screen: helper output', () => {
  const displays = parseDisplays(
    '{"device":"\\\\\\\\.\\\\DISPLAY1","adapter":"NVIDIA GeForce RTX 4060","monitor":"Generic PnP Monitor","active":true,"primary":true,"x":0,"y":0,"width":1920,"height":1080,"hz":165}\r\n' +
      '{"device":"\\\\\\\\.\\\\DISPLAY5","adapter":"Virtual Display Driver","monitor":"Generic PnP Monitor","active":true,"primary":false,"x":1920,"y":0,"width":1920,"height":2160,"hz":60}\r\n',
  );
  expect(displays.map((d) => d.device)).toEqual(['\\\\.\\DISPLAY1', '\\\\.\\DISPLAY5']);
  expect(displays.map(isVirtualDisplay)).toEqual([false, true]);
  const modes = parseModes('1920 1080 60\r\n1920 2160 30\r\n1920 2160 60\r\n1920 2160 120\r\n');
  expect(pickHz(modes, 1920, 2160)).toBe(60);
  expect(pickHz(parseModes('1920 2160 30\n1920 2160 90\n'), 1920, 2160)).toBe(90);
  expect(pickHz(modes, 3840, 2160)).toBeNull();
});

test('names: shortcut suffixes and joined words', () => {
  expect(nameFromFile('C:\\Users\\me\\Desktop\\SlayTheSpire2.exe - Shortcut.lnk')).toBe('Slay The Spire 2');
  expect(nameFromFile('C:\\Users\\me\\Desktop\\Split Fiction.lnk')).toBe('Split Fiction');
  expect(nameFromFile('C:\\Games\\yugi_pc.exe')).toBe('yugi pc');
});

test('game folders: Unreal and bin layouts watch the whole game', () => {
  expect(gameFolderFor('D:\\Games\\Split Fiction\\Split\\Binaries\\Win64\\SplitFiction.exe')).toBe('D:\\Games\\Split Fiction');
  expect(gameFolderFor('D:\\Games\\Foo\\bin\\foo.exe')).toBe('D:\\Games\\Foo');
  expect(gameFolderFor('D:\\Games\\LEGO Party!\\LEGO Party.exe')).toBe('D:\\Games\\LEGO Party!');
});

const disp = (device: string, adapter: string, monitor: string, active: boolean, primary = false) => ({
  device, adapter, monitor, active, primary, x: 0, y: 0, width: active ? 1920 : 0, height: active ? 1080 : 0, hz: active ? 60 : 0,
});

test('virtual screen: finds it when on, or switched off but connected', () => {
  const real = disp('D1', 'NVIDIA GeForce RTX 4060', 'Generic PnP Monitor', true, true);
  const spare = disp('D2', 'NVIDIA GeForce RTX 4060', 'Generic PnP Monitor', false);
  const emptyOut = disp('D6', 'Virtual Display Driver', '', false);
  const off = disp('D7', 'Virtual Display Driver', 'Generic PnP Monitor', false);
  expect(pickVirtual([real, spare, emptyOut])).toBeNull();
  expect(pickVirtual([real, emptyOut, off])?.device).toBe('D7');
  expect(pickVirtual([real, off, { ...off, device: 'D8', active: true }])?.device).toBe('D8');
});

test('virtual screen: the main screen goes back to the remembered real monitor', () => {
  const a = disp('D1', 'NVIDIA', 'Mon', true);
  const b = disp('D3', 'NVIDIA', 'Mon', true);
  const v = disp('D7', 'Virtual Display Driver', 'Generic PnP Monitor', true, true);
  expect(pickRealMain([v, a, b], 'D3')?.device).toBe('D3');
  expect(pickRealMain([v, a, b], 'D9')?.device).toBe('D1');
  expect(pickRealMain([v], null)).toBeNull();
});

test('virtual screen: admin scripts', () => {
  const s = installScript("C:\\Temp\\it's\\setup.exe", 'C:\\Temp\\drv.zip', 'C:\\Temp');
  expect(s).toContain("-FilePath 'C:\\Temp\\it''s\\setup.exe'");
  expect(s).toContain("'1920x2160','3840x1080')");
  expect(installScript('a', 'b', 'c', { width: 2560, height: 1080 })).toContain("'1920x2160','3840x1080','2560x1080')");
  expect(installScript('a', 'b', 'c', { width: 1920, height: 2160 })).toContain("'1920x2160','3840x1080')");
  expect(s).toContain("pnputil /add-driver 'C:\\Temp\\vdd-driver\\MttVDD.inf' /install");
  expect(s).toMatch(/remove-device[\s\S]*restart-device/);
  expect(RESTART_SCRIPT).toContain("'Root\\MttVDD'");
  expect(RESTART_SCRIPT).toContain('restart-device');
});
