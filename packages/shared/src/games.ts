/** The host's game library as laptops see it: names and icons only, never paths. */

export interface GameInfo {
  id: string;
  name: string;
  /** Small PNG as a data: URL, or null. */
  icon: string | null;
}

/**
 * idle: no library game is running. starting: launched, not seen running yet. running: seen running
 * (or launched and not trackable). closing: asked to close, still running.
 */
export type GamePhase = 'idle' | 'starting' | 'running' | 'closing';

export interface GameState {
  phase: GamePhase;
  /** The library game this is about (null when idle). */
  id: string | null;
  /** The PC can tell when this game is running and can close it. */
  tracked: boolean;
  /** The host lets laptops start and close games. */
  canLaunch: boolean;
}

export const MAX_GAMES = 30;
export const MAX_GAME_NAME = 60;
export const MAX_ICON_CHARS = 24_000;
export const MAX_NOTICE = 200;
const GAME_ID = /^[a-z0-9]{6,32}$/;
const ICON = /^data:image\/png;base64,[A-Za-z0-9+/]+=*$/;
const PHASES: readonly GamePhase[] = ['idle', 'starting', 'running', 'closing'];

export const isGameId = (v: unknown): v is string => typeof v === 'string' && GAME_ID.test(v);

function hasControlChars(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
}

/** A display name: trimmed, no control characters, 1..MAX_GAME_NAME long. */
export function cleanGameName(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (s.length < 1 || s.length > MAX_GAME_NAME || hasControlChars(s)) return null;
  return s;
}

export function parseGameInfo(v: unknown): GameInfo | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const name = cleanGameName(o.name);
  if (!isGameId(o.id) || !name) return null;
  const icon = typeof o.icon === 'string' && o.icon.length <= MAX_ICON_CHARS && ICON.test(o.icon) ? o.icon : null;
  return { id: o.id, name, icon };
}

export function parseGameList(v: unknown): GameInfo[] | null {
  if (!Array.isArray(v) || v.length > MAX_GAMES) return null;
  const out: GameInfo[] = [];
  for (const g of v) {
    const p = parseGameInfo(g);
    if (!p) return null;
    out.push(p);
  }
  return out;
}

export function parseGameState(v: unknown): GameState | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  if (!(PHASES as readonly unknown[]).includes(o.phase)) return null;
  if (typeof o.tracked !== 'boolean' || typeof o.canLaunch !== 'boolean') return null;
  const phase = o.phase as GamePhase;
  if (phase === 'idle') return { phase, id: null, tracked: o.tracked, canLaunch: o.canLaunch };
  if (!isGameId(o.id)) return null;
  return { phase, id: o.id, tracked: o.tracked, canLaunch: o.canLaunch };
}

export function cleanNotice(v: unknown): string | null {
  if (typeof v !== 'string' || v.length < 1 || v.length > MAX_NOTICE || hasControlChars(v)) return null;
  return v;
}
