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
- **Each laptop gets only its part.** The PC cuts each laptop's half or quarter out of the picture before sending it,
  so the picture is sharper and it uses about half the internet (a quarter for quarters).
- **Any game resolution.** The host can add a free virtual screen (1920×1080, 1920×2160, 3840×1080, 3840×2160 or any
  size) and run the game on it: with a top/bottom split at 1920×2160, each half is a full 1920×1080 for its player.
  See [Virtual screen](#virtual-screen-custom-resolution-eg-19202160).
- **Game library: nobody has to sit at the PC.** Drag games (or their Steam/Epic/desktop shortcuts) onto the host window.
  Laptops see the list with icons, and any player can start a game, see when it runs, and close it when you're done.
- **Every player becomes an Xbox controller on the PC.** The game only ever sees controllers, so this also works for
  games that support **only controllers** (no second keyboard).
- **Mouse and keyboard like on a PC.** On the laptop, click the game and the mouse (or trackpad) aims, WASD moves, left
  click fires, right click aims down sights. It's turned into the controller's right stick, so it works in every
  split-screen game. Every key can be changed, and you can save your setups as **profiles** (one click to switch). A controller plugged into a laptop (Xbox, PlayStation, Switch Pro, most
  USB/Bluetooth pads) works too, and both can be used at once.
- **Play on the PC too.** The PC can be a player with a real controller, or with its own keyboard and mouse turned into
  one more controller. **Play here** shows the PC player's half full size on the PC's monitor (**F1**/**F2** to pick).
- **Several players on one laptop.** Plug two controllers into one laptop and that laptop becomes two players (two Xbox
  controllers on the PC). The keyboard can also be its own player.
- **Mix and match.** For example, laptop A has 2 controllers (players 1 and 2), laptop B uses its keyboard (player 3). Up to 4 in total.
- **Same house or different houses.** On the home Wi-Fi it connects directly. Across the internet it works through
  Tailscale (free) with no port forwarding, and the laptop switches to a **smooth** mode that rides out internet hiccups.
- **Nothing is hosted.** There's no server, account or subscription. The PC and the laptops talk to each other directly, encrypted.
- **Safe by default.** Laptops need a PIN once and can only send controller input (never mouse or keyboard to the PC).
  The only programs they can start are the games you put in the host's list, and you can switch that off. The PC has a
  big **Stop everything** button and a hotkey.
- **Hiccup-proof.** If a laptop's Wi-Fi drops for under a minute, it reconnects by itself and keeps the same controller,
  so the game doesn't drop the player. A frozen laptop's controller lets go within half a second, so nobody keeps running into a wall.

## Downloads

Get the installers from the **[Releases page](https://github.com/NikolaMiholjcic/couch-stream/releases/latest)**
(free, no account needed). Pick the one for your computer:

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

The PC owner can also send the laptop installer over Tailscale instead: `npm run share:client -- <laptop-name>`.

## Quick start

### 1. On the gaming PC (once)

1. Install the free **ViGEmBus** driver, which creates the virtual Xbox controllers. Run `winget install ViGEm.ViGEmBus` in a
   terminal, or download ViGEmBus 1.22.0 from its GitHub releases page.
2. Install and start **Couch Stream Host**.
3. When Windows Firewall asks, allow **Private networks** (the home network). Public isn't needed.
4. *Only for playing from another house:* install [Tailscale](https://tailscale.com) (`winget install Tailscale.Tailscale`) and sign in.

The host window shows a **PIN**, a **PC code** and the **addresses** laptops can connect to. Under **What laptops see**,
**Capture** picks what is streamed: a whole screen (real or virtual) or one window.

### 2. On each laptop (once)

1. Install and open **Couch Stream**.
2. Type the **PC address** from the host window, your **name**, and the **PIN**.
3. The laptop shows a **PC code**. Check it matches the code in the host window and click **Yes, they match**.

That's it. Next time the laptop connects by itself, with no PIN.

### 3. Play

1. Start the game on the PC in **borderless windowed** mode (exclusive fullscreen can show as a black screen). Or add it
   to **Games** in the host window once, and then any laptop can start it: the laptop shows the game list whenever
   nothing is running (**F4** shows it any time).
2. Start the game's split-screen / local co-op mode. Each laptop is a controller, so "press A to join" works from each laptop.
3. On each laptop press **F1** (or **F2** repeatedly) and pick that player's part of the screen.
4. Click the game on the laptop to aim with the mouse. **F1** frees the pointer again.

On a Mac keyboard, hold **fn** for F1, F2, F3 and F11.

## Ways to play

| Setup | What to do |
|---|---|
| **2 laptops, 1 player each** | Connect both. Laptop 1 picks *Top half*, laptop 2 picks *Bottom half* (or left/right, depending on how the game splits). |
| **1 laptop, 2 controllers, 2 players** | Plug both controllers into the laptop. The second one joins as player 2 automatically. Keep the view on *Full screen* so both see their halves. |
| **1 laptop, keyboard + 1 controller, 2 players** | F1 → tick **Keyboard is its own player**. The keyboard is player 1 and the controller is player 2. |
| **Game supports only controllers** | Nothing special: every laptop, keyboard and controller already shows up as an Xbox controller on the PC. |
| **3–4 players** | Any mix of laptops and controllers up to 4. Use quarters (*Top-left*, *Top-right*, …) for 4-way split screen. |
| **Friend in another house** | The PC and the friend's laptop join Tailscale (same account, or share the PC with the friend's account). The friend uses the PC's **Tailscale** address shown in the host window. The laptop picks **Smooth** mode by itself. On slower internet, set **Video quality** on the PC to 5 or 10 Mbps. |
| **Nobody at the PC** | Add the games to **Games** in the host window. Make the virtual screen the **main screen** so games open on it. The laptops then pick, start and close games themselves. |
| **PC + 1 laptop (2 players)** | On the PC, play with a controller, or tick **Add this PC as a player** to use its keyboard and mouse (press **F8** in the game). Open **Play here** and pick *Top half*; the laptop picks *Bottom half*. |

The host window lists every player with their slot (**P1–P4**). Players from one laptop show as "Name", "Name (2)", and so on.
The laptop's **F1** menu shows which PC player each of its controllers became.

## Laptop controls

| Key | What it does |
|---|---|
| **F1** | Menu: view, players on this laptop, controls, connection mode, fullscreen, forget this PC. Also frees the mouse. |
| **F2** | Next view (full → left → right → top → bottom → quarters) |
| **F3** | Stats: delay (RTT), fps, bitrate, frame buffer, mode, which part the PC sends, whether it goes through Tailscale |
| **F4** | Games on the PC: start one (it starts on the PC for everyone). The list also opens by itself while no game runs. |
| **F11** | Fullscreen |

**Shooter layout** (the default). Click the game first so the mouse aims:

| Controller | Keyboard / mouse | Controller | Keyboard / mouse |
|---|---|---|---|
| Left stick (move) | W A S D | Right stick (aim) | Mouse or trackpad (arrow keys too) |
| RT (fire) | Left click | LT (aim down sights) | Right click |
| A (jump) | Space | B (crouch) | Ctrl / C |
| X (reload / use) | R / E | Y (switch weapon) | F / mouse wheel |
| LB / RB | Q / G (or mouse back / forward) | Stick clicks (sprint / melee) | Shift / V (or middle click) |
| Start / Back | Esc or Enter / Tab | D-pad up/down/left/right | 1 / 2 / 3 / 4 |

**Keyboard only** (the old layout, no mouse): WASD moves, arrows aim, Z/X are LT/RT, Space/C/R/F are A/B/X/Y, Q/E are
LB/RB, Enter/Tab are Start/Back, Shift/Ctrl are the stick clicks, 1–4 the d-pad.

**F1 → Controls** switches layouts, sets **mouse sensitivity**, the **game dead zone** (raise it if slow mouse moves do
nothing in the game) and **invert Y**. **Change keys** lets you put any control on any key or mouse button.

**Profiles:** set up the keys and mouse the way you like for a game, type a name (e.g. *Black Ops*) and click **Save
current keys as profile**. Your profiles appear as buttons above the layouts: one click switches every key and mouse
setting. Saving with an existing name updates that profile, ✕ deletes it. Profiles stay on that laptop.

**F1 → Games on the PC** shows the game list too, which game runs, and **Close game** (click twice to confirm). If a
game doesn't close (no window, stuck), **Force close** appears after 10 seconds; it ends the game without saving.

The mouse becomes the controller's right stick, so aiming feels like a controller with very fast thumbs rather than a
real mouse (the game decides the top turning speed). Games with controller aim assist help.

Input only counts while the Couch Stream window is in front, so typing in another app never presses buttons in the game.

**Connection** (F1): *Auto* uses **Lowest delay** for a home-network address and **Smooth** for Tailscale or any other
address. Lowest delay shows every frame the moment it arrives; Smooth keeps a small buffer so internet hiccups don't drop
frames. Changing it restarts the app (it reconnects by itself).

## Host window (PC)

- **PIN** (6 digits) and **PC code** for pairing new laptops. The PIN changes after every pairing.
- **Laptops connect to**: home-network and Tailscale addresses.
- **What laptops see**: a live preview, the sound level and the capture resolution and fps.
- **Capture**: a whole screen (real or virtual) or one window. A window can be captured even when it is covered.
- **Video quality**: 5 / 10 / 20 (default) / 30 Mbps, per laptop.
- **Send each laptop only its part of the screen** (on by default).
- **Players**: P1–P4, connected or reconnecting, and **Kick laptop**. Under each laptop, live stats: picture size, fps,
  Mbps, delay, packet loss, and what holds quality back (for example *held back by bandwidth · upload ≈ 6 Mbps*:
  the PC's internet upload is the limit, so lower **Video quality**).
- **Games**: the game library (below).
- **Virtual screen**: install it, turn it on/off, pick its size, make it the main screen (below).
- **Play on this PC too**: **Play here** and the PC's **keyboard and mouse as a controller** (below).
- **Paired laptops**: **Forget** removes a laptop for good (it needs the PIN again).
- **Stop everything** (or **Ctrl+Alt+Shift+K**): disconnects everyone, unplugs every virtual controller and blocks new
  connections until you press **Resume**.

## Playing on the PC too

**With a controller:** plug it into the PC. The game sees it next to the laptops' virtual controllers.

**With the PC's keyboard and mouse:** tick **Add this PC as a player**. That plugs in one more virtual Xbox controller.
In the game press **F8**: the keyboard and mouse now drive that controller (same shooter layout as the laptops) and the
game itself no longer sees them. **F8** again gives them back. They are also given back by themselves when another
window comes to the front, and **Ctrl+Alt+Shift+K** still stops everything. The host's sliders set mouse sensitivity,
dead zone and invert Y.

**Play here:** opens a window that covers a monitor and shows just the PC player's part of the game, scaled to the full
monitor. It never takes the game's keyboard focus, and the laptops never see it. While it is open, **F1** shows a menu
(**1–9** pick the view, **S** keep shape / stretch, **D** next monitor, **X** closes Play here) and **F2** cycles the view.
On one monitor it covers the game (you see your own half full size); with a virtual screen it goes on your real monitor
while the game runs on the virtual one.

## Game library

Drag games onto the host window (anywhere), or click **Browse…**. It takes:

- a game's **.exe**,
- a desktop shortcut (**.lnk**), including its extra settings (for example `+set fs_game mp_with_bots`, or an emulator
  command line that opens a specific game),
- a **Steam** or **Epic** desktop shortcut (**.url**).

Each game gets its icon and a name (click the name to rename it; ↑/↓ reorder; ✕ removes it from the list, the game stays
installed). The list holds up to 30 games.

Laptops get the list (names and icons only, never paths). While no game runs, each laptop shows it by itself; **F4**
shows it any time. Clicking a game starts it on the PC. The PC watches the game's folder, so it knows when the game is
running (even if someone started it from the desktop) and when it has closed, and can close it: first politely (like
clicking its ✕, so it can save), then by force if a player asks. For a launcher shortcut where the PC can't find the
game's folder, it says so in the list; such a game counts as running until someone marks it as closed.

While a game runs, starting another one is refused until the first is closed, so two games never fight over the controllers.
Untick **Laptops can start and close games** to keep the list visible but let only the PC start and close games.

Games open on Windows' **main screen**. To have them open on the virtual screen, use **Make the virtual screen the main screen**.

## Virtual screen (custom resolution, e.g. 1920×2160)

Your monitor can't show 1920×2160, but a **virtual screen** can. The game runs there and Couch Stream captures it.
With a top/bottom split, each player then gets a full 1920×1080 picture.

1. In the host window, under **Virtual screen**, click **Install it**. The host downloads the free, open-source
   [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) installer and its 24.12.24 driver
   from the project's GitHub releases, checks both are exactly the expected files, and installs them (the driver inside
   the newest installer shows no screen on Windows 10, so the 24.12.24 one goes on top). Windows asks for admin
   (**Yes**) and then *"Would you like to install this device software?"* (**Install**). This is needed only once.
2. Click a size: **1920×1080** (one player), **1920×2160** (2 players, top/bottom), **3840×1080** (2 players, side by
   side), **3840×2160** (4 players), or type a **custom size**. The virtual screen switches to it, and the host starts
   capturing it. No admin needed for these; a custom size the driver doesn't have yet asks for admin once (the host adds
   it and restarts the virtual screen).
3. Optional: **Make the virtual screen the main screen**, so games (and games started from a laptop) open there.
   **Make my real monitor the main screen again** undoes it.
4. Run the game on the virtual screen, borderless, at that size (or move it there with **Win+Shift+←/→**).
5. Laptops pick *Top half* / *Bottom half*. On the PC, open **Play here** to see your half on your real monitor.

**Turn off** takes the virtual screen off the desktop until you turn it on again (at the same size); if it was the main
screen, your real monitor becomes the main screen first. The mouse can wander onto the
virtual screen; if the game cares, use the PC keyboard/mouse player (F8), which holds the pointer still. Remove the
driver from Windows Settings → Apps → *Virtual Display Driver*. Without the host window, the same is possible from an
admin PowerShell: `powershell -ExecutionPolicy Bypass -File scripts\setup-virtual-display.ps1 -Width 1920 -Height 2160`.

## Safety

- Laptops can only send controller state. Nothing a laptop does can move the PC's mouse or type on its keyboard.
- The only programs a laptop can start are the games in the host's **Games** list, by the list's own id (a laptop never
  sends a path or a command), and only while **Laptops can start and close games** is ticked. It can only close a game
  from that list, and only the programs inside that game's own folder (never Windows, Program Files or a launcher's folder).
- The PC keyboard/mouse player only grabs input after **F8** is pressed on the PC itself, and lets go on F8, when another
  window comes to the front, on the kill switch, and when the host closes. Its helper (`couch-kbm.exe`) only talks to
  the host app over a pipe.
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
| Low fps, stutter or torn-looking frames over the internet | Check the stats under the player in the host window. *held back by bandwidth* or *loss* means the PC's upload is too small: lower **Video quality** to 10 or 5 Mbps (sending only each laptop's part already halves it). On the laptop, F1 → Connection → **Smooth**. |
| Slow mouse moves do nothing in the game | Raise **Game dead zone** (F1 → Controls on the laptop, or the slider in the host for the PC player). |
| Aiming too fast or too slow | **Mouse sensitivity**, and the game's own controller sensitivity. |
| Mouse doesn't aim on the laptop | Click the game picture once (the pointer disappears). F1 or switching apps frees it. |
| "The keyboard/mouse helper stopped" | Antivirus may block `couch-kbm.exe` (it reads the keyboard while you play). Allow it, then untick and tick **Add this PC as a player**. |
| F1/F2 don't open the Play here menu | Another app owns those keys. Use the host window's view list instead. |
| The virtual screen isn't in the Capture list | Open the list again (it refreshes). Check **Virtual screen** says *On*. |
| Virtual screen card shows **Repair** | The driver is on the PC but Windows shows no virtual screen: its device prompt was declined, or it is the driver version that doesn't work on Windows 10. Click **Repair**, then **Yes** and **Install** in the Windows prompts. If it still shows Repair, restart the PC once. |
| Virtual screen: install seems stuck | Look for the Windows *"Would you like to install this device software?"* box (it can hide behind other windows or blink in the taskbar) and click **Install**. |
| A game started from a laptop opens on the real monitor | Make the virtual screen the main screen, or move the game there once (many games remember the screen). |
| "has no window to close" | The game runs without a window the PC can ask to close: use **Force close** (unsaved progress is lost). |
| A Steam game shows "can't see when it runs" | Steam didn't report its folder. Drag the game's .exe in instead (from Steam: right-click → Manage → Browse local files). |
| Codes don't match when pairing | Check the address. If it's right, don't continue: something on the network is pretending to be the PC. |
| A real Xbox controller plugged into the PC takes "Player 1" | Unplug it, or pick the matching player in the game. Windows allows 4 Xbox controllers in total, real and virtual together. |
| Windows/macOS refuses to open the installer | See **Downloads** above (unsigned app warnings). |

## Measured so far

v0.3, PC and laptop app on the same machine: the laptop showing *Top half* receives exactly the top half (1920×540 of a
1080p screen) at 57 fps, switching views takes under a second without reconnecting, and the capture source can be changed
while a laptop is connected.

v0.2: on the host PC itself (RTX 4060, laptop app on the same machine): 1920×1080 at ~57 fps, H.264 hardware encoding, frame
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
npm run build:kbm         # rebuild couch-kbm.exe and couch-helper.exe (C# compiler that ships with Windows; dev:host/dist:host do it too)
```

**Releasing a version:** bump `version` in `apps/host/package.json` and `apps/client/package.json`, commit, then
`git tag vX.Y.Z && git push origin vX.Y.Z`. The `release` GitHub Actions workflow builds the Windows installers and the Mac
`.dmg` files on GitHub's machines and attaches them to the release. Installers are kept out of git on purpose
(each is over 100 MB, GitHub's file limit).

**Layout:** `packages/shared` (pad state, input wire format, signaling messages, view math, keyboard/mouse bindings and
mouse-to-stick), `apps/host` (Electron, Windows: capture, per-laptop cropping, WebRTC, WSS signaling, PIN pairing, ViGEm
pads, Play here window, game library, virtual screen, `native/couch-kbm.cs` keyboard/mouse helper, `native/couch-helper.cs`
display modes / virtual display driver pipe / finding and closing game processes), `apps/client` (Electron, Windows/macOS: pairing,
certificate pinning, views, keyboard/mouse/controller input, several players per laptop, latency mode). Design: `docs/superpowers/specs/2026-11-27-couch-stream-design.md`.

**Input format:** every 8 ms (and at least every 100 ms) the laptop sends one packet with the full state of each of its players:
`u8 version=2 | u32 seq | u8 count | count × (u16 buttons, u8 LT, u8 RT, i16 LX, LY, RX, RY)`. The host plugs or unplugs
virtual pads to match `count`, up to 4 in total. The old 17-byte v1 packet is still accepted.

**Signaling:** besides pairing and WebRTC negotiation, the laptop sends `{t:'view', mode}` whenever its view changes and
the host answers `{t:'view', mode}` once it sends only that part (`'full'` = the whole screen). Older hosts and laptops
ignore the message, so mixed versions still work (the laptop then cuts the picture itself).

**Dev aids:** `COUCH_DATA_DIR`, `COUCH_PORT` and `COUCH_DEBUG_PORT` (dev builds only) give a dev copy its own data
folder, port and DevTools port so it can run next to the installed host. `COUCH_DEV_LOG_PIN=1` prints the host PIN to the terminal; `node apps/host/scripts/fake-client.ts <host> <pin>`
pairs a fake laptop and prints the offer; `node apps/host/scripts/vigem-probe.cjs` plugs two virtual pads for a few seconds.
In the laptop app's DevTools, `couchDebug.pc` is the live WebRTC connection.
