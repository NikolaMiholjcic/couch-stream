import { cleanNotice, isGameId, parseGameList, parseGameState, type GameInfo, type GameState } from './games';
import { isViewMode, type ViewMode } from './view';

export interface IceCandidate {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export type ClientMsg =
  | { t: 'pair'; pin: string; name: string }
  | { t: 'auth'; deviceId: string; token: string }
  | { t: 'answer'; sdp: string }
  | { t: 'ice'; candidate: IceCandidate }
  | { t: 'leave' }
  /** The part of the screen this laptop shows. The host may then send only that part. */
  | { t: 'view'; mode: ViewMode }
  /** Start this game from the host's library. */
  | { t: 'launch'; id: string }
  /** Close the running library game. force = end it without letting it save. */
  | { t: 'close-game'; force: boolean };

export type DenyReason = 'bad-pin' | 'locked' | 'unknown-device' | 'full' | 'paused';
export const DENY_REASONS: readonly DenyReason[] = ['bad-pin', 'locked', 'unknown-device', 'full', 'paused'];

export type HostMsg =
  | { t: 'paired'; deviceId: string; token: string }
  | { t: 'authed'; slot: number }
  /** Player slot (1..4) for each controller on this laptop, in order. 0 = no free slot on the PC. */
  | { t: 'slots'; slots: number[] }
  | { t: 'denied'; reason: DenyReason }
  | { t: 'offer'; sdp: string }
  | { t: 'ice'; candidate: IceCandidate }
  | { t: 'kicked' }
  /** The host now sends only this part of the screen to this laptop ('full' = the whole screen). */
  | { t: 'view'; mode: ViewMode }
  /** The host's game library (sent on connect and whenever it changes). */
  | { t: 'library'; games: GameInfo[] }
  /** Which library game runs right now. */
  | { t: 'game'; state: GameState }
  /** A short message to show the player, e.g. why a game did not start. */
  | { t: 'notice'; text: string };

export const MAX_RAW_MSG = 32_768;
/** Host messages may carry the library's icons. */
export const MAX_HOST_MSG = 1_000_000;
const MAX_SDP = 20_000;
const MAX_ID = 64;
const MAX_CANDIDATE = 2_048;
const MAX_NAME = 32;

type Obj = Record<string, unknown>;

function parseObj(raw: string, max = MAX_RAW_MSG): Obj | null {
  if (typeof raw !== 'string' || raw.length > max) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  return v as Obj;
}

const str = (v: unknown, max: number, min = 1): v is string =>
  typeof v === 'string' && v.length >= min && v.length <= max;

const isControl = (s: string): boolean => {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || (c >= 0x7f && c <= 0x9f)) return true;
  }
  return false;
};

function parseIce(v: unknown): IceCandidate | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const o = v as Obj;
  // An empty candidate string signals end-of-candidates, so it is allowed.
  if (!str(o.candidate, MAX_CANDIDATE, 0)) return null;
  const out: IceCandidate = { candidate: o.candidate };
  if (o.sdpMid !== undefined) {
    if (o.sdpMid !== null && !str(o.sdpMid, 64, 0)) return null;
    out.sdpMid = o.sdpMid as string | null;
  }
  if (o.sdpMLineIndex !== undefined) {
    const i = o.sdpMLineIndex;
    if (i !== null && !(typeof i === 'number' && Number.isInteger(i) && i >= 0 && i < 64)) return null;
    out.sdpMLineIndex = i as number | null;
  }
  return out;
}

export function parseClientMsg(raw: string): ClientMsg | null {
  const o = parseObj(raw);
  if (!o) return null;
  switch (o.t) {
    case 'pair':
      if (typeof o.pin !== 'string' || !/^\d{6}$/.test(o.pin)) return null;
      if (!str(o.name, MAX_NAME) || isControl(o.name) || o.name.trim() === '') return null;
      return { t: 'pair', pin: o.pin, name: o.name };
    case 'auth':
      if (!str(o.deviceId, MAX_ID) || !str(o.token, MAX_ID)) return null;
      return { t: 'auth', deviceId: o.deviceId, token: o.token };
    case 'answer':
      if (!str(o.sdp, MAX_SDP)) return null;
      return { t: 'answer', sdp: o.sdp };
    case 'ice': {
      const c = parseIce(o.candidate);
      return c ? { t: 'ice', candidate: c } : null;
    }
    case 'leave':
      return { t: 'leave' };
    case 'view':
      return isViewMode(o.mode) ? { t: 'view', mode: o.mode } : null;
    case 'launch':
      return isGameId(o.id) ? { t: 'launch', id: o.id } : null;
    case 'close-game':
      return { t: 'close-game', force: o.force === true };
    default:
      return null;
  }
}

export function parseHostMsg(raw: string): HostMsg | null {
  const o = parseObj(raw, MAX_HOST_MSG);
  if (!o) return null;
  switch (o.t) {
    case 'paired':
      if (!str(o.deviceId, MAX_ID) || !str(o.token, MAX_ID)) return null;
      return { t: 'paired', deviceId: o.deviceId, token: o.token };
    case 'authed': {
      const s = o.slot;
      if (!(typeof s === 'number' && Number.isInteger(s) && s >= 1 && s <= 4)) return null;
      return { t: 'authed', slot: s };
    }
    case 'slots': {
      const sl = o.slots;
      if (!Array.isArray(sl) || sl.length < 1 || sl.length > 4) return null;
      if (!sl.every((x) => typeof x === 'number' && Number.isInteger(x) && x >= 0 && x <= 4)) return null;
      return { t: 'slots', slots: [...(sl as number[])] };
    }
    case 'denied':
      if (!(DENY_REASONS as readonly unknown[]).includes(o.reason)) return null;
      return { t: 'denied', reason: o.reason as DenyReason };
    case 'offer':
      if (!str(o.sdp, MAX_SDP)) return null;
      return { t: 'offer', sdp: o.sdp };
    case 'ice': {
      const c = parseIce(o.candidate);
      return c ? { t: 'ice', candidate: c } : null;
    }
    case 'kicked':
      return { t: 'kicked' };
    case 'view':
      return isViewMode(o.mode) ? { t: 'view', mode: o.mode } : null;
    case 'library': {
      const games = parseGameList(o.games);
      return games ? { t: 'library', games } : null;
    }
    case 'game': {
      const state = parseGameState(o.state);
      return state ? { t: 'game', state } : null;
    }
    case 'notice': {
      const text = cleanNotice(o.text);
      return text ? { t: 'notice', text } : null;
    }
    default:
      return null;
  }
}
