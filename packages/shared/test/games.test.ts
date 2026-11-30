import { cleanGameName, cleanNotice, parseClientMsg, parseGameList, parseGameState, parseHostMsg } from '../src/index';

const ICON = 'data:image/png;base64,iVBORw0KGgo=';

test('game names: trimmed, no control characters, length limits', () => {
  expect(cleanGameName('  Black Ops  ')).toBe('Black Ops');
  expect(cleanGameName('')).toBeNull();
  expect(cleanGameName('a\u0007b')).toBeNull();
  expect(cleanGameName('x'.repeat(61))).toBeNull();
  expect(cleanGameName(5)).toBeNull();
});

test('game list: ids, names, icons', () => {
  expect(parseGameList([{ id: 'abcdef12', name: 'Game', icon: ICON }])).toEqual([{ id: 'abcdef12', name: 'Game', icon: ICON }]);
  // Anything but a small PNG data URL is dropped, not trusted.
  expect(parseGameList([{ id: 'abcdef12', name: 'Game', icon: 'https://evil.example/x.png' }])).toEqual([{ id: 'abcdef12', name: 'Game', icon: null }]);
  expect(parseGameList([{ id: 'abcdef12', name: 'Game', icon: `data:image/svg+xml;base64,PHN2Zz4=` }])![0]!.icon).toBeNull();
  expect(parseGameList([{ id: 'BAD ID', name: 'Game' }])).toBeNull();
  expect(parseGameList(new Array(31).fill({ id: 'abcdef12', name: 'G' }))).toBeNull();
  expect(parseGameList('nope')).toBeNull();
});

test('game state', () => {
  expect(parseGameState({ phase: 'idle', id: 'abcdef12', tracked: true, canLaunch: true })).toEqual({ phase: 'idle', id: null, tracked: true, canLaunch: true });
  expect(parseGameState({ phase: 'running', id: 'abcdef12', tracked: false, canLaunch: true })).toEqual({ phase: 'running', id: 'abcdef12', tracked: false, canLaunch: true });
  expect(parseGameState({ phase: 'running', id: null, tracked: false, canLaunch: true })).toBeNull();
  expect(parseGameState({ phase: 'exploding', id: 'abcdef12', tracked: false, canLaunch: true })).toBeNull();
  expect(parseGameState({ phase: 'idle', tracked: 'yes', canLaunch: true })).toBeNull();
});

test('notices', () => {
  expect(cleanNotice('Starting Black Ops…')).toBe('Starting Black Ops…');
  expect(cleanNotice('')).toBeNull();
  expect(cleanNotice('x'.repeat(201))).toBeNull();
});

test('client messages: launch and close', () => {
  expect(parseClientMsg(JSON.stringify({ t: 'launch', id: 'abcdef12' }))).toEqual({ t: 'launch', id: 'abcdef12' });
  // A laptop can only name a library id, never a path or command.
  expect(parseClientMsg(JSON.stringify({ t: 'launch', id: 'C:\\Windows\\System32\\cmd.exe' }))).toBeNull();
  expect(parseClientMsg(JSON.stringify({ t: 'close-game', force: true }))).toEqual({ t: 'close-game', force: true });
  expect(parseClientMsg(JSON.stringify({ t: 'close-game', force: 'yes' }))).toEqual({ t: 'close-game', force: false });
});

test('host messages: library, game, notice; library may be large', () => {
  const games = Array.from({ length: 30 }, (_, i) => ({ id: `game${String(i).padStart(4, '0')}`, name: `Game ${i}`, icon: `data:image/png;base64,${'A'.repeat(20_000)}` }));
  const raw = JSON.stringify({ t: 'library', games });
  expect(raw.length).toBeGreaterThan(32_768);
  expect(parseHostMsg(raw)).toEqual({ t: 'library', games });
  expect(parseHostMsg(JSON.stringify({ t: 'game', state: { phase: 'starting', id: 'abcdef12', tracked: true, canLaunch: false } }))).toEqual({
    t: 'game',
    state: { phase: 'starting', id: 'abcdef12', tracked: true, canLaunch: false },
  });
  expect(parseHostMsg(JSON.stringify({ t: 'notice', text: 'hi' }))).toEqual({ t: 'notice', text: 'hi' });
  expect(parseHostMsg(JSON.stringify({ t: 'notice', text: 'a\nb' }))).toBeNull();
  // Client messages keep the small limit.
  expect(parseClientMsg(JSON.stringify({ t: 'launch', id: 'abcdef12', pad: 'x'.repeat(40_000) }))).toBeNull();
});
