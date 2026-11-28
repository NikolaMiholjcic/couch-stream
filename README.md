# Couch Stream

**Play a split-screen game that runs on one Windows PC, with each player on their own laptop.**

The PC runs the game and streams its picture and sound to up to 4 laptops. Each laptop chooses which part
of the screen it shows (the whole screen, a half or a quarter), and every player shows up on the PC as their
own **Xbox 360 controller**. The game needs no changes and no mods, and the PC needs no extra controllers.

## What it can do

- **Stream one PC to 1–4 laptops** at the same time, in 1080p and up to 60 fps, with sound.
- **Each laptop picks its own view**: whole screen, top half, bottom half, left half, right half, or any quarter.
  Change it any time with **F1** (menu) or **F2** (next view). This matches how games split the screen:
  top/bottom for most 2-player games, left/right for some, quarters for 3–4 players.
- **Every player becomes an Xbox controller on the PC.** The game only ever sees controllers, so this also works for
  games that support **only controllers** (no second keyboard).
- **Play with the keyboard or any controller.** Each laptop's keyboard has a built-in controller layout. A controller
  plugged into a laptop (Xbox, PlayStation, Switch Pro, most USB/Bluetooth pads) works too, and both can be used at once.
- **Several players on one laptop.** Plug two controllers into one laptop and that laptop becomes two players (two Xbox
  controllers on the PC). The keyboard can also be its own player.
- **Mix and match.** For example, laptop A has 2 controllers (players 1 and 2), laptop B uses its keyboard (player 3). Up to 4 in total.
- **Same house or different houses.** On the home Wi-Fi it connects directly. Across the internet it works through
  Tailscale (free) with no port forwarding.
- **Nothing is hosted.** There's no server, account or subscription. The PC and the laptops talk to each other directly, encrypted.
- **Safe by default.** Laptops need a PIN once, can only send controller input (never mouse or keyboard to the PC), and
  the PC has a big **Stop everything** button and a hotkey.
- **Hiccup-proof.** If a laptop's Wi-Fi drops for under a minute, it reconnects by itself and keeps the same controller,
  so the game doesn't drop the player. A frozen laptop's controller lets go within half a second, so nobody keeps running into a wall.

## Downloads

Get the installers from the repo's **[Releases page](https://github.com/NikolaMiholjcic/couch-stream/releases/latest)**
(the repo is private, so you need to be added as a collaborator). Pick the one for your computer:

| Computer | File |
|---|---|
| The **gaming PC** (Windows 10/11) that runs the game | `Couch-Stream-Host-Setup-*.exe` |
| A **Windows laptop** | `Couch-Stream-Setup-*.exe` |
| A **Mac with Apple Silicon** (M1 or newer) | `Couch-Stream-*-arm64.dmg` |
| An **older Intel Mac** | `Couch-Stream-*-x64.dmg` |

Each installer is for one kind of computer. There's no installer that "chooses". The Mac files are built automatically by GitHub when a version is released.

The installers aren't signed with a paid certificate:
- **Windows:** if you see "Windows protected your PC", click **More info → Run anyway**.
- **macOS:** if it says the app can't be opened, right-click the app → **Open** (or System Settings → Privacy & Security → **Open Anyway**).

No access to the repo? The PC owner can send the laptop installer over Tailscale instead: `npm run share:client -- <laptop-name>`.

## Quick start

### 1. On the gaming PC (once)

1. Install the free **ViGEmBus** driver, which creates the virtual Xbox controllers. Run `winget install ViGEm.ViGEmBus` in a
   terminal, or download ViGEmBus 1.22.0 from its GitHub releases page.
2. Install and start **Couch Stream Host**.
3. When Windows Firewall asks, allow **Private networks** (the home network). Public isn't needed.
4. *Only for playing from another house:* install [Tailscale](https://tailscale.com) (`winget install Tailscale.Tailscale`) and sign in.

The host window shows a **PIN**, a **PC code** and the **addresses** laptops can connect to.

### 2. On each laptop (once)

1. Install and open **Couch Stream**.
2. Type the **PC address** from the host window, your **name**, and the **PIN**.
3. The laptop shows a **PC code**. Check it matches the code in the host window and click **Yes, they match**.

That's it. Next time the laptop connects by itself, with no PIN.

### 3. Play

1. Start the game on the PC in **borderless windowed** mode (exclusive fullscreen can show as a black screen).
2. Start the game's split-screen / local co-op mode. Each laptop is a controller, so "press A to join" works from each laptop.
3. On each laptop press **F1** (or **F2** repeatedly) and pick that player's part of the screen.

## Ways to play

| Setup | What to do |
|---|---|
| **2 laptops, 1 player each** | Connect both. Laptop 1 picks *Top half*, laptop 2 picks *Bottom half* (or left/right, depending on how the game splits). |
| **1 laptop, 2 controllers, 2 players** | Plug both controllers into the laptop. The second one joins as player 2 automatically. Keep the view on *Full screen* so both see their halves. |
| **1 laptop, keyboard + 1 controller, 2 players** | F1 → tick **Keyboard is its own player**. The keyboard is player 1 and the controller is player 2. |
| **Game supports only controllers** | Nothing special: every laptop, keyboard and controller already shows up as an Xbox controller on the PC. |
| **3–4 players** | Any mix of laptops and controllers up to 4. Use quarters (*Top-left*, *Top-right*, …) for 4-way split screen. |
| **Friend in another house** | Both the PC and the friend's laptop join the same Tailscale network. The friend uses the PC's **Tailscale** address shown in the host window. On slower internet, set **Video quality** on the PC to 5 or 10 Mbps. |

The host window lists every player with their slot (**P1–P4**). Players from one laptop show as "Name", "Name (2)", and so on.
The laptop's **F1** menu shows which PC player each of its controllers became.

## Laptop controls

| Key | What it does |
|---|---|
| **F1** | Menu: view, players on this laptop, fullscreen, forget this PC |
| **F2** | Next view (full → left → right → top → bottom → quarters) |
| **F3** | Stats: delay (RTT), fps, bitrate, frame buffer, whether it goes through Tailscale |
| **F11** | Fullscreen |

Keyboard → controller layout:

| Controller | Key | Controller | Key |
|---|---|---|---|
| Left stick | W A S D | Right stick | Arrow keys |
| A / B / X / Y | Space / C / R / F | LB / RB | Q / E |
| LT / RT | Z / X | Start / Back | Enter / Tab |
| Left / right stick click | Left Shift / Left Ctrl | D-pad up/down/left/right | 1 / 2 / 3 / 4 |

The mouse is for the laptop's own menu only. Over the game, the pointer hides after 2 seconds and comes back when you move it.
Input only counts while the Couch Stream window is in front, so typing in another app never presses buttons in the game.

## Host window (PC)

- **PIN** (6 digits) and **PC code** for pairing new laptops. The PIN changes after every pairing.
- **Laptops connect to**: home-network and Tailscale addresses.
- **What laptops see**: a live preview, the sound level and the capture resolution and fps.
- **Video quality**: 5 / 10 / 20 (default) / 30 Mbps.
- **Players**: P1–P4, connected or reconnecting, and **Kick laptop**.
- **Paired laptops**: **Forget** removes a laptop for good (it needs the PIN again).
- **Stop everything** (or **Ctrl+Alt+Shift+K**): disconnects everyone, unplugs every virtual controller and blocks new
  connections until you press **Resume**.

## Safety

- Laptops can only send controller state. Nothing a laptop does can move the PC's mouse, type on its keyboard or start programs.
- The PC only accepts connections from the home network and Tailscale. Anything from the open internet is dropped before it can say anything.
- Pairing needs the PIN. After 5 wrong PINs, pairing locks for 60 seconds.
- The PC code check stops another device from pretending to be your PC. After pairing, the laptop only trusts that exact PC.
- Each laptop gets a secret key. The PC stores only a fingerprint of it, and the laptop keeps it encrypted (Windows DPAPI / macOS Keychain).
- Video, sound and input are always encrypted.

## Troubleshooting

| Problem | Fix |
|---|---|
| Black screen on the laptops | Set the game to **borderless windowed**. |
| Host says "Virtual controllers are unavailable", or the game sees no controller | Install ViGEmBus and restart the host. Some anti-cheat games block virtual controllers. |
| Laptop: "No answer from the PC" | Is the host running? Did you allow it on **Private** networks? Same Wi-Fi, or both on Tailscale? |
| Laptop: "Could not find that PC name" | Use the IP address, or check Tailscale is connected on both machines. |
| Laptop: "The PC already has 4 players" | Someone needs to leave or be kicked. Extra controllers wait and join when a slot frees up. |
| A second controller doesn't join | Press a button on it once (browsers only report a controller after a button press), then check F1 → Players. |
| Stutter on weak Wi-Fi or over the internet | Lower **Video quality** on the PC to 5 or 10 Mbps. Still stuttering: start the laptop app with `COUCH_NO_ZERO_DELAY=1` (adds ~40 ms of buffer for smoothness). |
| Codes don't match when pairing | Check the address. If it's right, don't continue: something on the network is pretending to be the PC. |
| A real Xbox controller plugged into the PC takes "Player 1" | Unplug it, or pick the matching player in the game. Windows allows 4 Xbox controllers in total, real and virtual together. |
| Windows/macOS refuses to open the installer | See **Downloads** above (unsigned app warnings). |

## Measured so far

On the host PC itself (RTX 4060, laptop app on the same machine): 1920×1080 at ~57 fps, H.264 hardware encoding, frame
buffer **0.3–0.4 ms**. Controller input reaches the virtual pad within one 8 ms poll. A killed laptop's controller goes neutral
in under 0.7 s and keeps its slot on reconnect. Still to measure: a real laptop on 5 GHz Wi-Fi, and over Tailscale from another house.

## For developers

Requires Node ≥ 22.12. To build the host on Windows you also need Visual Studio 2022 Build Tools with
"Desktop development with C++" (to compile `vigemclient`) and the ViGEmBus driver.

```sh
npm install
npm test                  # unit tests: shared logic, pairing, signaling, player manager, input
npm run typecheck
npm run dev:host          # host with hot reload (Windows)
npm run dev:client        # laptop app with hot reload
npm run dist:host         # apps/host/dist/Couch-Stream-Host-Setup-*.exe
npm run dist:client:win   # apps/client/dist/Couch-Stream-Setup-*.exe
npm run dist:client:mac   # apps/client/dist/*.dmg (on a Mac)
npm run share:client -- <tailscale-device>   # send the laptop installer via Taildrop
```

**Releasing a version:** bump `version` in `apps/host/package.json` and `apps/client/package.json`, commit, then
`git tag vX.Y.Z && git push origin vX.Y.Z`. The `release` GitHub Actions workflow builds the Windows installers and the Mac
`.dmg` files on GitHub's machines and attaches them to the release. Installers are kept out of git on purpose
(each is over 100 MB, GitHub's file limit).

**Layout:** `packages/shared` (pad state, input wire format, signaling messages, view math), `apps/host` (Electron, Windows:
screen capture, WebRTC, WSS signaling, PIN pairing, ViGEm pads), `apps/client` (Electron, Windows/macOS: pairing, certificate
pinning, views, keyboard/controller input, several players per laptop). Design: `docs/superpowers/specs/2026-11-27-couch-stream-design.md`.

**Input format:** every 8 ms (and at least every 100 ms) the laptop sends one packet with the full state of each of its players:
`u8 version=2 | u32 seq | u8 count | count × (u16 buttons, u8 LT, u8 RT, i16 LX, LY, RX, RY)`. The host plugs or unplugs
virtual pads to match `count`, up to 4 in total. The old 17-byte v1 packet is still accepted.

**Dev aids:** `COUCH_DEV_LOG_PIN=1` prints the host PIN to the terminal; `node apps/host/scripts/fake-client.ts <host> <pin>`
pairs a fake laptop and prints the offer; `node apps/host/scripts/vigem-probe.cjs` plugs two virtual pads for a few seconds.
In the laptop app's DevTools, `couchDebug.pc` is the live WebRTC connection.
