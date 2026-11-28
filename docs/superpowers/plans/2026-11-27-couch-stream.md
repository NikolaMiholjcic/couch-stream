# Couch Stream Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows host app that streams a local split-screen game to 1–4 laptops on the home network, where each laptop picks its view (full / half / quarter) and appears on the PC as its own virtual Xbox 360 controller.

**Architecture:** npm-workspaces monorepo with three packages. `packages/shared` holds the pure logic: pad state, the input wire format, signaling messages and view-crop math. `apps/host` is an Electron app for Windows: Chromium captures the screen and audio and runs one WebRTC peer connection per laptop. Node runs the WSS signaling server, PIN pairing and the PlayerManager, which drives ViGEmBus pads. `apps/client` is an Electron app for Mac and Windows: it receives the stream, crops it locally and sends controller-state snapshots over an unreliable data channel.

**Tech Stack:** TypeScript 5, Electron (latest stable, ≥39), electron-vite, vitest, `ws`, `selfsigned`, `vigemclient` (host only, Windows), electron-builder, @electron/rebuild.

**Spec:** `docs/superpowers/specs/2026-11-27-couch-stream-design.md`

## Global Constraints

- Node.js ≥ 22 LTS on both machines. Every package uses `"type": "module"` and `strict` TypeScript.
- Signaling port: **47800** (WSS). The host serves no other ports. WebRTC uses ephemeral UDP.
- Input packet: **17 bytes**, version byte `1`, little-endian (Task 1).
- Stick range −32768…32767 (up = positive Y, as in XInput). Trigger range 0…255.
- Max players **4**. Stale input → neutral after **500 ms**. Disconnect grace before unplugging a pad: **60 s**. Client heartbeat: **100 ms**.
- PIN: **6 digits**, **5** wrong attempts → **60 s** lock, rotates after each successful pair. Token: **32 random bytes**, base64url. The host stores only its sha256.
- Accepted source addresses: 10/8, 172.16/12, 192.168/16, 169.254/16, 100.64/10, 127/8, fc00::/7, fe80::/10, ::1 (including IPv4-mapped forms).
- Video: prefer H.264, maxBitrate **20 000 000**, maxFramerate **60**, `degradationPreference: 'maintain-framerate'`, track `contentHint = 'motion'`. Client receivers: `jitterBufferTarget = 0`.
- Both Electron apps call `app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns')` before `app.whenReady()`, and set `iceServers: []` (LAN only).
- Kill switch hotkey: **Ctrl+Alt+Shift+K**.
- Commit messages: one Conventional Commits line, no body, no trailers.
- Anything marked **[Windows]** must be run on the host PC. Everything else runs on the Mac.

## Review Focus

1. **Laptop window loses focus while a key is held** (alt-tab, notification). Expected: the controller releases; movement doesn't stick. → Task 7, `KeyTracker` clears on blur.
2. **Laptop freezes or Wi-Fi drops mid-press.** Expected: the host pad goes neutral within 500 ms. → Task 4, stale test.
3. **Packets arrive late, duplicated or out of order** (unreliable channel). Expected: the newest state wins, and old ones are ignored. After a reconnect the sequence restarts at 1 and is accepted. → Task 4.
4. **Short Wi-Fi hiccup (<60 s).** Expected: the same virtual pad, so the game keeps the player. → Task 4, grace test; Task 8, auto-reconnect.
5. **Someone else on the Wi-Fi guesses PINs, or a 5th device connects.** Expected: lockout after 5 wrong PINs, and `denied: full` beyond 4 players. → Tasks 3 and 5.

---

### Task 1: Monorepo scaffold + shared pad state and input packet

**Files:**
- Create: `package.json` (workspaces `packages/*`, `apps/*`; scripts `test` = `vitest run`, `typecheck` = `tsc -b`), `tsconfig.base.json`, `vitest.config.ts`, `.gitignore`, `.nvmrc`
- Create: `packages/shared/package.json` (name `@couch/shared`), `packages/shared/tsconfig.json`, `packages/shared/src/index.ts`
- Create: `packages/shared/src/pad.ts`, `packages/shared/src/packet.ts`
- Test: `packages/shared/test/pad.test.ts`, `packages/shared/test/packet.test.ts`

**Interfaces:**
- Produces:
  - `interface PadState { buttons: number; lt: number; rt: number; lx: number; ly: number; rx: number; ry: number }`
  - `const NEUTRAL: Readonly<PadState>` (all zero)
  - `const Btn` = XUSB bit values: `DPAD_UP 0x0001, DPAD_DOWN 0x0002, DPAD_LEFT 0x0004, DPAD_RIGHT 0x0008, START 0x0010, BACK 0x0020, LS 0x0040, RS 0x0080, LB 0x0100, RB 0x0200, GUIDE 0x0400, A 0x1000, B 0x2000, X 0x4000, Y 0x8000`
  - `clampPad(s: PadState): PadState`: integers, sticks clamped to −32768…32767, triggers to 0…255, buttons masked to 16 bits
  - `mergePads(a: PadState, b: PadState): PadState`: buttons OR'd, triggers max, each stick (x,y pair) taken from whichever input has the larger magnitude
  - `padEquals(a: PadState, b: PadState): boolean`
  - `encodeInput(seq: number, s: PadState): Uint8Array`: layout `u8 version=1 | u32 seq | u16 buttons | u8 lt | u8 rt | i16 lx | i16 ly | i16 rx | i16 ry`, little-endian. Clamps first.
  - `decodeInput(buf: ArrayBuffer | Uint8Array): { seq: number; state: PadState } | null`: null if length ≠ 17 or version ≠ 1

- [ ] **Step 1: Scaffold.** `git init`. Create the root files and `packages/shared`, then `npm i -D typescript vitest @types/node`. Set `.nvmrc` to `22`.
- [ ] **Step 2: Write failing tests**

```ts
// pad.test.ts
test('mergePads ORs buttons, maxes triggers, keeps larger stick', () => {
  const a = { ...NEUTRAL, buttons: Btn.A, lt: 10, lx: 1000, ly: 0 };
  const b = { ...NEUTRAL, buttons: Btn.B, lt: 200, lx: -30000, ly: 5 };
  expect(mergePads(a, b)).toEqual({ ...NEUTRAL, buttons: Btn.A | Btn.B, lt: 200, lx: -30000, ly: 5 });
});
test('clampPad clamps and rounds', () => {
  expect(clampPad({ buttons: 0x1ffff, lt: 300, rt: -4, lx: 40000, ly: -40000, rx: 1.6, ry: 0 }))
    .toEqual({ buttons: 0xffff, lt: 255, rt: 0, lx: 32767, ly: -32768, rx: 2, ry: 0 });
});
// packet.test.ts
test('round-trips extremes', () => {
  const s = { buttons: 0xffff, lt: 255, rt: 0, lx: -32768, ly: 32767, rx: 0, ry: -1 };
  const buf = encodeInput(4294967295, s);
  expect(buf.byteLength).toBe(17);
  expect(buf[0]).toBe(1);
  expect(decodeInput(buf)).toEqual({ seq: 4294967295, state: s });
});
test('rejects wrong length', () => expect(decodeInput(new Uint8Array(16))).toBeNull());
test('rejects wrong version', () => { const b = encodeInput(1, NEUTRAL); b[0] = 2; expect(decodeInput(b)).toBeNull(); });
test('decodes from ArrayBuffer', () => expect(decodeInput(encodeInput(7, NEUTRAL).slice().buffer)?.seq).toBe(7));
```

- [ ] **Step 3:** Run `npx vitest run packages/shared`. Expected: FAIL (modules missing).
- [ ] **Step 4:** Implement `pad.ts` and `packet.ts` (use `DataView`) and re-export them from `index.ts`.
- [ ] **Step 5:** Run `npx vitest run packages/shared && npx tsc -b`. Expected: all PASS, no type errors.
- [ ] **Step 6:** `git add -A && git commit -m "feat(shared): add pad state and input packet format"`

---

### Task 2: Shared signaling messages, view-crop math, certificate short code

**Files:**
- Create: `packages/shared/src/signal.ts`, `packages/shared/src/view.ts`, `packages/shared/src/fingerprint.ts`
- Test: `packages/shared/test/signal.test.ts`, `packages/shared/test/view.test.ts`, `packages/shared/test/fingerprint.test.ts`

**Interfaces:**
- Produces:
  - `interface IceCandidate { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null }`
  - `type ClientMsg = { t: 'pair'; pin: string; name: string } | { t: 'auth'; deviceId: string; token: string } | { t: 'answer'; sdp: string } | { t: 'ice'; candidate: IceCandidate } | { t: 'leave' }`
  - `type DenyReason = 'bad-pin' | 'locked' | 'unknown-device' | 'full' | 'paused'`
  - `type HostMsg = { t: 'paired'; deviceId: string; token: string } | { t: 'authed'; slot: number } | { t: 'denied'; reason: DenyReason } | { t: 'offer'; sdp: string } | { t: 'ice'; candidate: IceCandidate } | { t: 'kicked' }`
  - `parseClientMsg(raw: string): ClientMsg | null`: rejects non-JSON, unknown `t`, wrong field types, `pin` not `/^\d{6}$/`, `name` empty or >32 chars, `deviceId`/`token` >64 chars, `sdp` >20 000 chars. It also rejects raw input >32 768 chars before parsing.
  - `parseHostMsg(raw: string): HostMsg | null` (same idea, used by the client)
  - `type ViewMode = 'full' | 'left' | 'right' | 'top' | 'bottom' | 'tl' | 'tr' | 'bl' | 'br'`, `VIEW_MODES: ViewMode[]` in that order
  - `regionOf(mode: ViewMode): { x: number; y: number; w: number; h: number }` (normalized 0..1)
  - `videoLayout(mode: ViewMode, videoW: number, videoH: number, viewW: number, viewH: number, fit: 'contain' | 'stretch'): { left: number; top: number; width: number; height: number }`. This is the pixel box for a `<video>` that is absolutely positioned inside an `overflow:hidden` container of size viewW×viewH. The chosen region fills the container (contain = uniform scale, centered).
  - `shortCode(sha256Hex: string): string`: strips `:` and case, takes the first 8 hex chars and returns them as `"ABCD-1234"`
  - `base64ToHex(b64: string): string`

Algorithm for `videoLayout` (not determined by the signature):
```
rw = w*videoW, rh = h*videoH
contain: sx = sy = min(viewW/rw, viewH/rh); stretch: sx = viewW/rw, sy = viewH/rh
width = videoW*sx, height = videoH*sy
left = (viewW - rw*sx)/2 - x*videoW*sx, top = (viewH - rh*sy)/2 - y*videoH*sy
round each of the four results to 2 decimals (avoids float noise in tests)
```

- [ ] **Step 1: Write failing tests**

```ts
// view.test.ts  (1920x1080 stream on a 1440x900 laptop)
test('full contain', () => expect(videoLayout('full',1920,1080,1920,1080,'contain')).toEqual({left:0,top:0,width:1920,height:1080}));
test('left half contain', () => expect(videoLayout('left',1920,1080,1440,900,'contain')).toEqual({left:320,top:0,width:1600,height:900}));
test('right half contain', () => expect(videoLayout('right',1920,1080,1440,900,'contain')).toEqual({left:-480,top:0,width:1600,height:900}));
test('br quarter stretch', () => expect(videoLayout('br',1920,1080,1440,900,'stretch')).toEqual({left:-1440,top:-900,width:2880,height:1800}));
test('zero-size video returns full-size box without NaN', () => {
  const r = videoLayout('left',0,0,1440,900,'contain'); expect(Object.values(r).every(Number.isFinite)).toBe(true);
});
// signal.test.ts
test('accepts pair', () => expect(parseClientMsg('{"t":"pair","pin":"012345","name":"Nikola"}')).toEqual({t:'pair',pin:'012345',name:'Nikola'}));
test.each(['nope','{"t":"pair","pin":"12a456","name":"x"}','{"t":"pair","pin":"123456","name":""}','{"t":"exec","cmd":"x"}','{"t":"answer","sdp":5}'])
  ('rejects %s', raw => expect(parseClientMsg(raw)).toBeNull());
test('rejects oversize', () => expect(parseClientMsg('{"t":"answer","sdp":"' + 'a'.repeat(40000) + '"}')).toBeNull());
// fingerprint.test.ts
test('shortCode from colon hex', () => expect(shortCode('ab:cd:12:34:ef:00')).toBe('ABCD-1234'));
test('base64ToHex', () => expect(base64ToHex('q80SNA==')).toBe('abcd1234'));
```

- [ ] **Step 2:** Run `npx vitest run packages/shared`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement the three modules. With a zero-size video, `videoLayout` returns `{left:0,top:0,width:viewW,height:viewH}`. Export everything from `index.ts`.
- [ ] **Step 4:** Run `npx vitest run packages/shared && npx tsc -b`. Expected: PASS.
- [ ] **Step 5:** `git add -A && git commit -m "feat(shared): add signaling messages, view crop math and cert short code"`

---

### Task 3: Host pairing store, TLS certificate, address filter

**Files:**
- Create: `apps/host/package.json` (name `@couch/host`, deps `@couch/shared`, `ws`, `selfsigned`), `apps/host/tsconfig.json`
- Create: `apps/host/src/main/pairing.ts`, `apps/host/src/main/tls.ts`, `apps/host/src/main/net.ts`
- Test: `apps/host/test/pairing.test.ts`, `apps/host/test/tls.test.ts`, `apps/host/test/net.test.ts`

**Interfaces:**
- Consumes: nothing from shared beyond types.
- Produces:
  - `class PairingStore` with `constructor(file: string, now: () => number = Date.now, random: (n: number) => Buffer = crypto.randomBytes)` and:
    - `currentPin(): string`: 6 digits, zero-padded, from `random`
    - `pair(pin: string, name: string): { deviceId: string; token: string } | { error: 'bad-pin' | 'locked' }`: on success rotates the PIN and persists
    - `verify(deviceId: string, token: string): { name: string } | null`: sha256 + `timingSafeEqual`
    - `revoke(deviceId: string): void`
    - `list(): { deviceId: string; name: string; pairedAt: number }[]`
    - File format: `{ devices: [{ deviceId, name, tokenHash, pairedAt }] }`. Writes are atomic (write a tmp file, then rename).
  - `loadOrCreateCert(dir: string): { key: string; cert: string; fingerprintHex: string }`: `selfsigned` RSA-2048, CN `couch-stream-host`, 10-year validity, stored as `dir/cert.pem` + `dir/key.pem`. `fingerprintHex` comes from `new X509Certificate(cert).fingerprint256`.
  - `isLanAddress(ip: string): boolean`: the ranges in Global Constraints, handling `::ffff:` prefixes

- [ ] **Step 1: Write failing tests** (use a tmp dir per test and a fake clock plus a deterministic `random`)

```ts
test('correct PIN pairs, returns 43-char token, rotates PIN', () => { /* pin1 = store.currentPin(); r = store.pair(pin1,'A'); expect token length 43; expect(store.currentPin()).not.toBe(pin1) */ });
test('wrong PIN → bad-pin', ...);
test('5 wrong PINs lock for 60 s even with right PIN, then unlock', () => { /* 5x bad; pair(right) → {error:'locked'}; advance 60_000; pair(right) → success */ });
test('verify true for issued token, null for wrong token / unknown id / revoked', ...);
test('persists across instances and never writes token in plaintext', () => { /* new PairingStore(file).verify(...) ok; readFileSync(file) does not contain token */ });
// tls.test.ts
test('creates once, reloads same fingerprint', ...);
// net.test.ts
test.each(['192.168.1.5','10.0.0.1','172.31.255.1','100.101.1.1','::ffff:192.168.0.2','fe80::1','127.0.0.1'])('accepts %s', ip => expect(isLanAddress(ip)).toBe(true));
test.each(['8.8.8.8','172.32.0.1','100.128.0.1','2001:db8::1'])('rejects %s', ip => expect(isLanAddress(ip)).toBe(false));
```

- [ ] **Step 2:** Run `npx vitest run apps/host`. Expected: FAIL.
- [ ] **Step 3:** Implement the three modules.
- [ ] **Step 4:** Run `npx vitest run apps/host`. Expected: PASS.
- [ ] **Step 5:** `git add -A && git commit -m "feat(host): add PIN pairing store, TLS cert and LAN address filter"`

---

### Task 4: Host PlayerManager with a pad-driver interface

**Files:**
- Create: `apps/host/src/main/players.ts`, `apps/host/src/main/vigem.ts`
- Test: `apps/host/test/players.test.ts`, `apps/host/test/vigem-map.test.ts`

**Interfaces:**
- Consumes: `PadState`, `NEUTRAL`, `decodeInput`, `padEquals` (Task 1)
- Produces:
  - `interface VirtualPad { update(s: PadState): void; unplug(): void; readonly userIndex: number | null }`
  - `interface PadDriver { plug(): VirtualPad }`
  - `interface PlayerInfo { deviceId: string; name: string; slot: number; userIndex: number | null; connected: boolean; lastInputAt: number }`
  - `class PlayerManager` with `constructor(driver: PadDriver, now: () => number = Date.now, opts = { maxPlayers: 4, staleMs: 500, graceMs: 60_000 })` and:
    - `join(deviceId: string, name: string): { slot: number } | { deny: 'full' }`. A known deviceId (connected or in grace) gets its existing pad and slot back and its last seq is reset. Otherwise it gets the lowest free slot 1..4 and a new pad.
    - `input(deviceId: string, data: ArrayBuffer | Uint8Array): void`: decodes, drops on null or `seq <= lastSeq`, calls `pad.update` only when the state changed
    - `disconnect(deviceId: string): void`: pad goes neutral, starts the grace period
    - `leave(deviceId: string): void`: unplugs now, frees the slot
    - `tick(): void`: call every 100 ms. Connected players with no input for >500 ms are set neutral (once). Disconnected players past the grace period are unplugged and removed.
    - `kickAll(): void`: unplugs every pad and clears all players
    - `list(): PlayerInfo[]`
    - `onChange(cb: () => void): void`: fires on join, leave, disconnect, removal and kick
  - `padToVigem(s: PadState): { buttons: Record<string, boolean>; leftX: number; leftY: number; rightX: number; rightY: number; leftTrigger: number; rightTrigger: number; dpadHorz: number; dpadVert: number }`. Axes are normalized to −1…1 (divide by 32767, clamp), triggers to 0…1, dpad to −1/0/1. Button keys follow `vigemclient`'s names (`A,B,X,Y,LEFT_SHOULDER,RIGHT_SHOULDER,START,BACK,LEFT_THUMB,RIGHT_THUMB,GUIDE`). Confirm them against the `vigemclient` README at implementation time.
  - `createVigemDriver(): PadDriver` **[Windows]**: one `ViGEmClient`, `connect()`, `createX360Controller()` per `plug()`, `updateMode = 'manual'`, applies `padToVigem` and then `update()`. `userIndex` is read from the controller.

- [ ] **Step 1: Write failing tests** with a `FakeDriver` that records `plug`, `update` and `unplug` calls:

```ts
test('two devices get slots 1 and 2 and two pads; fifth device denied full', ...);
test('applies newer seq, ignores equal/older seq (out-of-order/duplicate)', () => { /* input seq 5 (A), then seq 4 (B) → last update is A */ });
test('stale: no input for 501 ms → pad updated to NEUTRAL once', ...);
test('disconnect → NEUTRAL immediately; rejoin within 60 s → same slot, same pad, plug called once total; seq restarts at 1 accepted', ...);
test('disconnect + 60 001 ms → unplugged, slot freed', ...);
test('garbage packet (wrong length) ignored, no throw', ...);
test('kickAll unplugs every pad', ...);
// vigem-map.test.ts
test('maps full-left stick, LT, A+DPAD_UP', () => {
  const v = padToVigem({ ...NEUTRAL, buttons: Btn.A | Btn.DPAD_UP, lt: 255, lx: -32768 });
  expect(v.leftX).toBe(-1); expect(v.leftTrigger).toBe(1); expect(v.buttons.A).toBe(true); expect(v.dpadVert).toBe(1);
});
```

- [ ] **Step 2:** Run `npx vitest run apps/host`. Expected: FAIL.
- [ ] **Step 3:** Implement `players.ts` and `padToVigem`. `vigem.ts` must import `vigemclient` lazily inside `createVigemDriver()` so that the tests on the Mac never load it. Add `vigemclient` to `optionalDependencies`.
- [ ] **Step 4:** Run `npx vitest run apps/host`. Expected: PASS.
- [ ] **Step 5:** `git add -A && git commit -m "feat(host): add player manager and ViGEm pad mapping"`

---

### Task 5: Host signaling server (WSS)

**Files:**
- Create: `apps/host/src/main/signaling.ts`
- Test: `apps/host/test/signaling.test.ts`

**Interfaces:**
- Consumes: `PairingStore`, `loadOrCreateCert`, `isLanAddress` (Task 3), `parseClientMsg`, `ClientMsg`, `HostMsg` (Task 2)
- Produces:
  - `interface Session { deviceId: string; name: string; send(m: HostMsg): void; onMessage(cb: (m: ClientMsg) => void): void; onClose(cb: () => void): void; close(): void }`
  - `startSignaling(opts: { port: number; tls: { key: string; cert: string }; pairing: PairingStore; isAllowed?: (ip: string) => boolean; helloTimeoutMs?: number; onSession: (s: Session) => { slot: number } | { deny: DenyReason } }): Promise<{ port: number; setPaused(p: boolean): void; closeAll(): void; close(): Promise<void> }>`
  - Behavior:
    - Closes at once if `!isAllowed(remoteAddress)` (default `isLanAddress`).
    - The first message must arrive within `helloTimeoutMs` (default 5000) and be `pair` or `auth`; otherwise the socket closes.
    - `pair` → `paired` then `authed`. `auth` with a bad token → `denied unknown-device`.
    - While paused → `denied paused`.
    - `maxPayload: 65536`. Unparseable messages after the hello are ignored.
    - A second connection with the same deviceId closes the older one.
    - `onSession` returning `deny` → sends `denied` and closes.

- [ ] **Step 1: Write failing tests**. Start a server on port 0 with a tmp cert and connect with `new WebSocket(url, { rejectUnauthorized: false })`:

```ts
test('pair with right PIN → paired then authed{slot}', ...);
test('pair with wrong PIN → denied bad-pin, socket closed', ...);
test('auth with issued token → authed; with wrong token → denied unknown-device', ...);
test('no hello within helloTimeoutMs=100 → closed', ...);
test('first message garbage → closed', ...);
test('isAllowed=()=>false → closed before any message', ...);
test('setPaused(true) → denied paused', ...);
test('onSession deny full → denied full', ...);
test('same deviceId reconnect closes previous socket', ...);
```

- [ ] **Step 2:** Run `npx vitest run apps/host/test/signaling.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement on `https.createServer({key, cert})` + `new WebSocketServer({ server, maxPayload: 65536 })`.
- [ ] **Step 4:** Run `npx vitest run apps/host`. Expected: PASS.
- [ ] **Step 5:** `git add -A && git commit -m "feat(host): add WSS signaling server with pairing and auth"`

---

### Task 6: Host Electron app: capture, streaming, UI, kill switch **[Windows]**

This is the riskiest task, so do it right after Task 5. Steps 1–2 check the two unknowns (loopback audio and the native `vigemclient` build) before the rest is wired up.

**Files:**
- Create: `apps/host/electron.vite.config.ts`, `apps/host/electron-builder.yml` (target `nsis`, `appId: local.couchstream.host`)
- Create: `apps/host/src/main/index.ts` (app lifecycle, wiring), `apps/host/src/preload/index.ts`
- Create: `apps/host/src/renderer/index.html`, `apps/host/src/renderer/stream.ts`, `apps/host/src/renderer/ui.ts`

**Interfaces:**
- Consumes: everything from Tasks 1–5.
- Produces (preload `window.host`, via `contextBridge`):
  - `onSignal(cb: (deviceId: string, m: ClientMsg) => void)`, `sendSignal(deviceId: string, m: HostMsg)`, `onPeerOpen(cb: (deviceId: string) => void)`, `onPeerClose(cb: (deviceId: string) => void)`
  - `input(deviceId: string, data: ArrayBuffer)`: forwarded to `PlayerManager.input` via `ipcRenderer.send` (no reply)
  - `onState(cb: (s: HostState) => void)` where `HostState = { pin: string; certCode: string; addresses: string[]; players: PlayerInfo[]; paired: { deviceId: string; name: string; pairedAt: number }[]; paused: boolean }`
  - `kick(deviceId)`, `forget(deviceId)`, `stopEverything()`, `resume()`
- `stream.ts`:
  - `getCaptureStream(): Promise<MediaStream>`: `getDisplayMedia({ video: { frameRate: 60 }, audio: true })`, sets `contentHint = 'motion'`
  - `createPeer(deviceId: string, stream: MediaStream): Promise<void>`: one `RTCPeerConnection({ iceServers: [] })` per device. Adds the tracks, puts H.264 first via `setCodecPreferences`, applies the sender params from Global Constraints and creates data channel `input` with `{ ordered: false, maxRetransmits: 0 }` whose messages go to `window.host.input`. Sends `offer` and trickles `ice`. Applies `answer`/`ice` from `onSignal`. On `connectionState` `failed`/`closed` it cleans up and calls `PlayerManager.disconnect` through main.

Main wiring:
- `app.commandLine.appendSwitch('disable-features','WebRtcHideLocalIpsWithMdns')`
- `session.defaultSession.setDisplayMediaRequestHandler` picks the primary screen with `audio: 'loopback'`
- The window has `webPreferences.backgroundThrottling: false`, and `powerSaveBlocker.start('prevent-display-sleep')` runs while anyone is connected
- `PlayerManager.tick` runs every 100 ms
- `globalShortcut.register('Control+Alt+Shift+K', stopEverything)`
- `stopEverything` = `players.kickAll()` + send `kicked` to all + `signaling.closeAll()` + `setPaused(true)`
- `onSession` → `players.join`. A session closing → `players.disconnect`. A `leave` message → `players.leave`.

Steps:
- [ ] **Step 1: Capture probe [Windows].** On the PC: install Node 22, Git, Visual Studio Build Tools ("Desktop development with C++") and ViGEmBus 1.22.0 from its official GitHub releases page, then clone the repo. Build only `main/index.ts` + `stream.ts` with a `<video>` preview of `getCaptureStream()` in the host window. Run `npm run dev -w @couch/host`.
  Expected: the live desktop shows in the preview at ~60 fps (check `track.getSettings().frameRate`), and `stream.getAudioTracks().length === 1` with sound present (meter via `AudioContext` analyser). **If audio fails, stop and report. Don't work around it silently.**
- [ ] **Step 2: ViGEm probe [Windows].** Run `npx @electron/rebuild -w vigemclient -f`, then from main call `createVigemDriver().plug()` twice and hold A on pad 1.
  Expected: `joy.cpl` lists **2 Xbox 360 controllers**, and pad 1 shows button 1 pressed. Unplug both.
- [ ] **Step 3:** Implement the preload, the `ui.ts` status panel and the rest of the main wiring above. The UI shows the PIN in large type, the cert short code, the LAN addresses with port 47800, players (name, slot, XInput index, connected/reconnecting), paired devices with a Forget button, a big **Stop everything** button and Resume.
- [ ] **Step 4:** Run `npx vitest run && npx tsc -b`. Expected: still PASS.
- [ ] **Step 5: Manual check [Windows]** using the Task 5 test client idea: a 20-line Node script `apps/host/scripts/fake-client.ts` that pairs with the PIN and prints the `offer` length.
  Expected: it prints `authed slot 1` and an offer >1000 chars. The host UI lists it, and Ctrl+Alt+Shift+K removes it and shows "Paused".
- [ ] **Step 6:** `git add -A && git commit -m "feat(host): add Electron host with capture, WebRTC peers and kill switch"`

---

### Task 7: Client input: keyboard tracker, key map, gamepad map, sender

**Files:**
- Create: `apps/client/package.json` (name `@couch/client`), `apps/client/tsconfig.json`
- Create: `apps/client/src/renderer/input/keyboard.ts`, `apps/client/src/renderer/input/gamepad.ts`, `apps/client/src/renderer/input/sender.ts`
- Test: `apps/client/test/keyboard.test.ts`, `apps/client/test/gamepad.test.ts`, `apps/client/test/sender.test.ts`

**Interfaces:**
- Consumes: `PadState`, `NEUTRAL`, `Btn`, `clampPad`, `padEquals`, `encodeInput` (Task 1)
- Produces:
  - `type KeyMap = { buttons: Record<string, number>; lt: string[]; rt: string[]; ls: { up: string; down: string; left: string; right: string }; rs: { up: string; down: string; left: string; right: string } }` (keys are `KeyboardEvent.code`)
  - `DEFAULT_KEYMAP`:
    - left stick: W A S D
    - right stick: arrow keys
    - `Space`→A, `KeyC`→B, `KeyR`→X, `KeyF`→Y, `KeyQ`→LB, `KeyE`→RB, `KeyZ`→LT, `KeyX`→RT, `Enter`→START, `Tab`→BACK, `ShiftLeft`→LS, `ControlLeft`→RS
    - `Digit1..4`→DPAD up/down/left/right
  - `class KeyTracker { down(code: string): void; up(code: string): void; clear(): void; readonly pressed: ReadonlySet<string> }`
  - `keysToPad(pressed: ReadonlySet<string>, map: KeyMap): PadState`: full deflection ±32767 (down/left = −32767). Opposite keys held together = 0. Triggers 255.
  - `gamepadToPad(gp: { buttons: readonly { pressed: boolean; value: number }[]; axes: readonly number[] }): PadState`. Uses the W3C "standard" mapping indices 0–16 (12–15 dpad, 16 guide; `value*255` for 6/7 triggers). Y axes are inverted (`ly = -axes[1]`) and scaled by 32767. Missing buttons/axes count as unpressed/0.
  - `class InputSender { constructor(send: (b: Uint8Array) => void, now: () => number = performance.now); tick(state: PadState): void; reset(): void }`. It sends when the state changed or ≥100 ms since the last send. seq starts at 1 and increments per send. `reset()` restarts seq at 1 (call it on reconnect).

- [ ] **Step 1: Write failing tests**

```ts
test('W+D → lx 32767, ly 32767', ...);
test('A and D together → lx 0', ...);
test('Space+KeyZ → A pressed, lt 255', ...);
test('KeyTracker.clear() after down(KeyW) → keysToPad equals NEUTRAL (window blur)', ...);
test('gamepad: axes [0,-1,0.5,0] → ly 32767, rx 16384 (rounded)', ...);
test('gamepad: buttons[6].value 0.5 → lt 128; buttons[12] pressed → DPAD_UP', ...);
test('gamepad with only 4 buttons does not throw', ...);
test('sender: unchanged state sends once, then again after 100 ms heartbeat; changed state sends at once; seq increments; reset → next seq 1', ...);
```

- [ ] **Step 2:** Run `npx vitest run apps/client`. Expected: FAIL.
- [ ] **Step 3:** Implement the three modules.
- [ ] **Step 4:** Run `npx vitest run apps/client`. Expected: PASS.
- [ ] **Step 5:** `git add -A && git commit -m "feat(client): add keyboard and gamepad input mapping and sender"`

---

### Task 8: Client Electron app: pairing, cert pinning, stream, views, stats

**Files:**
- Create: `apps/client/electron.vite.config.ts`, `apps/client/electron-builder.yml` (targets `dmg` for mac arm64+x64 and `nsis` for win, `appId: local.couchstream.client`)
- Create: `apps/client/src/main/index.ts`, `apps/client/src/main/store.ts`, `apps/client/src/preload/index.ts`
- Create: `apps/client/src/renderer/index.html`, `apps/client/src/renderer/connect.ts`, `apps/client/src/renderer/session.ts`, `apps/client/src/renderer/player.ts`, `apps/client/src/renderer/stats.ts`
- Test: `apps/client/test/store.test.ts`

**Interfaces:**
- Consumes: `parseHostMsg`, `ClientMsg`, `videoLayout`, `VIEW_MODES`, `ViewMode`, `shortCode`, `base64ToHex` (Task 2); input modules (Task 7)
- Produces:
  - `store.ts`: `interface HostRecord { address: string; certSha256Hex: string; deviceId: string; token: string; viewMode: ViewMode; fit: 'contain' | 'stretch' }` and `class ClientStore { constructor(file: string, crypto: { encrypt(s: string): Buffer; decrypt(b: Buffer): string }); get(): HostRecord | null; set(r: HostRecord): void; clear(): void }`. The whole record is encrypted with `safeStorage` in production and an identity fake in tests.
  - preload `window.client`: `getRecord()`, `saveRecord(r)`, `clearRecord()`, `onCertSeen(cb: (address: string, sha256Hex: string) => void)`, `trustCert(address: string, sha256Hex: string)`, `toggleFullscreen()`
- Main:
  - mDNS switch
  - `session.defaultSession.setCertificateVerifyProc`: for the stored host address, accept only if `base64ToHex(fingerprint without 'sha256/')` equals the stored `certSha256Hex`. A mismatch is rejected with `-2`. For an address being paired, hold the callback, emit `onCertSeen` and accept (`0`) only after `trustCert`, or reject (`-2`) if the user says the code doesn't match. Every other host gets Chromium's default verdict (`-3`).
- Renderer flow:
  - **Connect screen** (no record): the user enters the host address, their name and the PIN. The client shows "PC code: ABCD-1234 — does it match the code on the PC?" before sending `pair`. On `paired` it saves the record.
  - **Play screen**: `<video>` (with audio) inside a full-window container. On `track`, every receiver gets `jitterBufferTarget = 0`. The layout comes from `videoLayout` and is recomputed on window `resize` and video `resize`.
  - **F1** toggles a menu: the 9 view modes, contain/stretch, fullscreen, "Forget this PC". The choice is saved in the record.
  - **F3** toggles stats (`stats.ts`, every 1 s from `getStats`): RTT ms (candidate-pair `currentRoundTripTime`), fps, Mbps, jitter-buffer ms (`jitterBufferDelay/jitterBufferEmittedCount`), dropped frames.
  - **Input loop** `setInterval(8 ms)`: `mergePads(keysToPad(tracker.pressed, DEFAULT_KEYMAP), gamepadToPad(first standard gamepad) ?? NEUTRAL)` → `sender.tick` → `dc.send` when `dc.readyState === 'open'`. Keyboard events are `preventDefault`'d except F1/F3/F11. The window `blur` event → `tracker.clear()`.
  - **Reconnect**: on WS close or `connectionState === 'failed'`, show "Reconnecting…" and retry `auth` every 2 s, calling `sender.reset()`. On `denied unknown-device` → forget the record and go to the connect screen. On `kicked` → show "The host stopped the session" and don't auto-retry.
  - **Closing the window** sends `leave`.

- [ ] **Step 1:** Write the failing `store.test.ts`: round-trips the record, `clear()` → `get()` null, the file content doesn't contain the token (with an XOR fake cipher).
- [ ] **Step 2:** Run `npx vitest run apps/client`. Expected: FAIL, then implement `store.ts` and re-run. Expected: PASS.
- [ ] **Step 3:** Implement main, preload and the renderer modules as above.
- [ ] **Step 4:** Run `npx vitest run && npx tsc -b`. Expected: PASS.
- [ ] **Step 5: Manual check (Mac client ↔ Windows host).** Run `npm run dev -w @couch/client`, enter the PC's address and PIN, and confirm the PC code matches.
  Expected:
  - the desktop is visible with sound
  - F1 → "left" shows exactly the left half
  - holding W moves the stick up in the `joy.cpl` properties for that controller
  - alt-tab away while holding W → the stick returns to center
  - F3 shows RTT < 10 ms on wired/5 GHz Wi-Fi
- [ ] **Step 6:** `git add -A && git commit -m "feat(client): add Electron client with pairing, cert pinning, views and stats"`

---

### Task 9: Packaging, README, two-laptop acceptance test

**Files:**
- Create: `README.md` (setup for host and client, safety notes, troubleshooting: black screen → borderless windowed; no controller → ViGEmBus installed?; firewall → Private)
- Modify: root `package.json` scripts: `dist:host` = `npm run build -w @couch/host && electron-builder -w --projectDir apps/host`, `dist:client:mac`, `dist:client:win`

- [ ] **Step 1:** Run `npm run dist:client:mac` on the Mac. Expected: a `.dmg` in `apps/client/dist/`. It's unsigned, so the README says right-click → Open the first time.
- [ ] **Step 2:** Run `npm run dist:host` **[Windows]**. Expected: a `Couch Stream Host Setup *.exe` that installs and starts. The firewall prompt appears; allow Private only.
- [ ] **Step 3: Acceptance [Windows + 2 laptops]:**
  - Pair both laptops. The host shows Player 1 and Player 2.
  - Launch a 2-player split-screen game in borderless windowed mode. Each laptop controls its own player. Laptop 1 picks "top", laptop 2 picks "bottom" (or left/right to match the game).
  - Toggle Wi-Fi off/on on laptop 2 for 10 s. It reconnects, and the game didn't drop player 2.
  - Press Ctrl+Alt+Shift+K. Both laptops show "The host stopped the session", and `joy.cpl` lists 0 controllers.
  - Latency: run a millisecond stopwatch web page on the host and photograph the host monitor next to a laptop screen. Record the difference, aiming for < 80 ms, and the F3 stats in the README.
- [ ] **Step 4:** `git add -A && git commit -m "docs: add setup guide and packaging scripts"`

---

## Later (explicitly out of v1)

Rumble (ViGEm notifications → `vibrationActuator`), a key-remap UI, mDNS discovery, internet play via Tailscale (already allowed by `isLanAddress`), a per-client cropped host-side encode, and the Sunshine/Moonlight fallback if the measured latency is too high.
