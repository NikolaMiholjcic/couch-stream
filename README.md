# Couch Stream

Play a local split-screen game that runs on one Windows PC, with each player at their own laptop.
The PC streams its screen and sound to up to 4 laptops. Each laptop chooses which part of the screen
it shows (full, a half, or a quarter), and Windows sees each laptop as its own Xbox 360 controller.
The game needs no changes.

## Nothing is hosted

There is no server, cloud account or subscription. All of it runs on the PC and the laptops:

- **Signaling** (pairing, PIN, offers) runs inside the host app on the PC, on port 47800 (TLS).
- **Video, audio and controller input** go straight from the PC to each laptop over WebRTC (encrypted).
  No STUN/TURN servers are used (`iceServers: []`).
- **Same house:** laptops connect over the home network.
- **Different houses:** put the PC and the laptop on the same [Tailscale](https://tailscale.com) tailnet
  (the free personal plan is enough). The host accepts Tailscale addresses (100.64.0.0/10, `fd7a:115c:a1e0::/48`)
  and shows its Tailscale name. Nothing else changes.
- **Installers** are on the repo's [Releases page](https://github.com/NikolaMiholjcic/couch-stream/releases/latest) (private: only people with repo access can download), or can be sent over Tailscale with Taildrop: `npm run share:client -- <laptop-name>`.

## Set up the PC (host, Windows 10/11)

1. Install the **ViGEmBus 1.22.0** driver (it creates the virtual controllers):
   `winget install ViGEm.ViGEmBus`, or the installer from its GitHub releases page.
2. Download `Couch-Stream-Host-Setup-*.exe` from [Releases](https://github.com/NikolaMiholjcic/couch-stream/releases/latest) and run it.
   It is unsigned, so if SmartScreen warns, click **More info → Run anyway**.
3. When Windows Firewall asks, allow **Private networks** only. (The Tailscale adapter counts as Private.)
4. Optional, for play across houses: install Tailscale and sign in (`winget install Tailscale.Tailscale`).

The host window shows the **PIN**, the **PC code** and the addresses laptops can use.

## Set up a laptop (client, Windows or macOS)

1. Get the installer onto the laptop:
   - Windows: download `Couch-Stream-Setup-*.exe` from [Releases](https://github.com/NikolaMiholjcic/couch-stream/releases/latest), or
   - over Tailscale: on the PC run `npm run share:client -- <laptop-tailscale-name>`, or
   - copy it from `apps/client/dist/` with a USB stick.
   - macOS: build the `.dmg` on a Mac (`npm run dist:client:mac`). It is unsigned, so the first time,
     right-click the app → **Open**.
2. Open **Couch Stream** and enter the PC address (shown on the host), your name and the PIN.
3. The laptop shows a **PC code**. Check that it matches the code on the PC, then click **Yes**.
   From then on the laptop reconnects on its own and only trusts that exact PC.

## Playing

- Run the game in **borderless windowed** mode (exclusive fullscreen can capture as black).
- On each laptop press **F1** and choose the part of the screen for that player (left/right, top/bottom, or a quarter).
- **F3** shows the stats: round-trip time, fps, bitrate, jitter buffer, and whether the link goes through Tailscale.
- **F11** toggles fullscreen.

Default keyboard layout (a controller plugged into the laptop works too, and both can be used together):

| Controller | Key | Controller | Key |
|---|---|---|---|
| Left stick | W A S D | Right stick | Arrow keys |
| A / B / X / Y | Space / C / R / F | LB / RB | Q / E |
| LT / RT | Z / X | Start / Back | Enter / Tab |
| Left / right stick click | Left Shift / Left Ctrl | D-pad up/down/left/right | 1 / 2 / 3 / 4 |

## Safety

- Laptops can only send controller state (17-byte packets). Nothing ever moves the PC's mouse or types on its keyboard.
- The PC refuses connections from anything that isn't a home-network, link-local or Tailscale address.
- Pairing needs the 6-digit PIN. After 5 wrong tries pairing locks for 60 s, and the PIN changes after every pairing.
- Each laptop gets a random device token. The PC stores only its hash; the laptop stores it encrypted (Windows DPAPI / macOS Keychain).
- **Kill switch:** the **Stop everything** button or **Ctrl+Alt+Shift+K** on the PC disconnects everyone,
  unplugs all virtual controllers and refuses new connections until you press **Resume**.
- Remove a laptop for good with **Forget** in the host window.

## Troubleshooting

| Problem | Fix |
|---|---|
| Black video | Switch the game to borderless windowed. |
| No controller in the game / host says "Virtual controllers are unavailable" | Install ViGEmBus 1.22.0 and restart the host. Some anti-cheat games block virtual controllers. |
| Laptop says "No answer from the PC" | Is the host running? Firewall allowed on Private? Same Wi-Fi, or both on the tailnet? |
| "Could not find that PC name" | Use the IP address, or check Tailscale is connected on both machines. |
| Stutter on weak Wi-Fi or over the internet | On the host, set **Video quality** to 5 or 10 Mbps. If it persists, start the client with `COUCH_NO_ZERO_DELAY=1` (adds a ~40 ms jitter buffer for smoothness). |
| Codes don't match when pairing | Check the address. If it is right, someone may be impersonating the PC; don't continue. |
| A physical Xbox controller on the PC takes "Player 1" | Unplug it, or pick the matching slot in the game. |

## Measured so far

Loopback on the host PC (RTX 4060, client and host on the same machine, `F3` stats): 1920×1080 at ~57 fps,
H.264, jitter buffer **0.3–0.4 ms** (it was ~39 ms before enabling zero playout delay). Input applied to the virtual pad
within one 8 ms poll; a killed client's pad goes neutral in < 0.7 s and keeps its slot on reconnect.
Still to measure: real laptop over 5 GHz Wi-Fi and over Tailscale from another house (stopwatch photo method in the plan, Task 9).

## Development

Requires Node ≥ 22.12. On the host PC also: Visual Studio 2022 Build Tools with "Desktop development with C++"
(to compile `vigemclient`) and ViGEmBus.

```sh
npm install
npm test               # 120 unit tests (shared logic, pairing, signaling, player manager, input)
npm run typecheck
npm run dev:host       # host with hot reload (Windows)
npm run dev:client     # client with hot reload
npm run dist:host      # apps/host/dist/Couch-Stream-Host-Setup-*.exe
npm run dist:client:win
npm run dist:client:mac   # on a Mac
npm run share:client -- <tailscale-device>   # send the client installer via Taildrop
```

Publishing a new version: bump `version` in `apps/host/package.json` and `apps/client/package.json`, run both `dist`
scripts, then `gh release create vX.Y.Z apps/host/dist/*.exe apps/client/dist/*.exe --title "Couch Stream X.Y.Z"`.
Installers are kept out of git on purpose (each is >100 MB, over GitHub's file limit).

Layout: `packages/shared` (pad state, wire format, signaling messages, view math), `apps/host` (Electron, Windows:
capture, WebRTC, WSS signaling, PIN pairing, ViGEm pads), `apps/client` (Electron: pairing, cert pinning, views,
input). Design: `docs/superpowers/specs/2026-11-27-couch-stream-design.md`. Plan: `docs/superpowers/plans/2026-11-27-couch-stream.md`.

Dev aids: `COUCH_DEV_LOG_PIN=1` prints the host PIN to the terminal; `node apps/host/scripts/fake-client.ts <host> <pin>`
pairs a fake client and prints the offer; `node apps/host/scripts/vigem-probe.cjs` plugs two virtual pads for a few seconds.
