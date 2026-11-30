# Couch Stream: Design

## Intent

Two people play a local split-screen game that is running on one Windows PC at home. Each person sits at their own laptop: they see the game streamed to the laptop and play with the laptop keyboard or a controller plugged into it. The PC sees each laptop as a separate Xbox controller, so the game needs no changes and no physical controllers at the PC.

## Goals

- One host PC streams its screen and audio to 1–4 laptops on the home network.
- Each laptop picks what it sees: full screen, a half (left / right / top / bottom), or a quarter. It can change this at any time.
- Each laptop appears on the PC as its own virtual Xbox 360 controller.
- Input comes from the laptop keyboard (built-in default mapping) or from any controller connected to the laptop. If both are used, they are merged.
- Latency is low enough for casual co-op on a home network: target under 80 ms added, measured.
- Safe by default (see Security).

## Non-goals (for v1)

- Playing over the internet. Nothing in the design prevents it later: Tailscale addresses are already accepted (see Security). But v1 is not tuned or tested for it.
- Mouse-and-keyboard passthrough to the PC.
- Rumble, a key-remapping UI, automatic host discovery, code signing, auto-update.
- Host on macOS or Linux.

## Anti-goals (failure even if it "works")

- A guest can control the Windows desktop (mouse, keyboard, launching apps).
- Anyone on the Wi-Fi can connect without the PIN.
- A dropped packet or a frozen laptop leaves a controller stuck holding a direction.
- A brief Wi-Fi hiccup unplugs a controller, so the game drops that player.

## Approaches considered

| | What | Trade-off |
|---|---|---|
| **A (chosen)** | Electron host app (Chromium does capture, hardware video encode and WebRTC) plus an Electron client app on each laptop | Fastest to build, one language (TypeScript), encrypted by default. Expected ~40–80 ms added on LAN. |
| B | Fork Sunshine + Moonlight and add cropping | ~15–30 ms, but a large C++ codebase and uncertain support for multiple simultaneous clients. Weeks more work. |
| C | Custom native streamer | Best control, months of work. |

The user chose to go ahead without settling the latency question. A is my call: it's the cheapest way to get a working system, and the stats overlay (Task 8) will measure the real latency. If it turns out too high for the games they play, B is the fallback.

**Why the client is an app, not a web page (my call):** Safari on Mac doesn't support the low-latency jitter-buffer setting, and Chrome may require HTTPS with a trusted certificate for the Gamepad API. An Electron client avoids both and allows pinning the host's certificate.

## Architecture

```
Laptop (Electron client)                      Windows PC (Electron host)
  video <- WebRTC (H.264 + Opus, DTLS-SRTP) <-  screen + loopback-audio capture
  crop/scale locally (view mode)                 one capture, one peer connection per laptop
  keyboard + Gamepad API -> PadState ->          data channel "input" (unordered, no retransmit)
     17-byte packet @ change / 100 ms heartbeat  -> PlayerManager -> ViGEmBus virtual X360 pad
  WSS signaling (TLS, pinned cert)       <->     signaling server, PIN pairing, device tokens
```

- The client crops the picture, so the host encodes the full screen once per client. Players can switch views instantly, and player order inside the game doesn't matter.
- Input is sent as **state snapshots** (the whole controller state), not as button events. A lost packet is fixed by the next one, so buttons can't get stuck.

## Security (home network threat model)

- The host only accepts connections from private, link-local or Tailscale (100.64.0.0/10) addresses. It suggests allowing the app on Private networks only in the Windows Firewall prompt.
- **Pairing:** the host shows a 6-digit PIN and a short certificate code. On the first connection the client shows the certificate code it sees, and the user confirms it matches the one on the PC. The client then remembers that certificate and rejects any other.
- After 5 wrong PINs, pairing locks for 60 s. The PIN changes after each successful pairing.
- Each paired device gets a random 32-byte token. The host stores only its SHA-256 hash; the client stores it encrypted with Electron `safeStorage`. Devices can be removed from the host UI.
- WebRTC media and data are always encrypted (DTLS-SRTP). Signaling uses WSS.
- Guests can send only 17-byte controller packets. Anything else is dropped. Nothing ever injects mouse or keyboard input on the host.
- **Kill switch:** a "Stop everything" button plus the global hotkey Ctrl+Alt+Shift+K disconnect everyone, unplug all virtual pads and pause new connections until the user clicks Resume.

## Constraints

- Host: Windows 10/11 with ViGEmBus 1.22.0 installed (official GitHub release). Games should run in borderless windowed mode, because exclusive fullscreen may capture as black.
- ViGEmBus is retired but still works. Some anti-cheat games block virtual controllers.
- Up to 4 players, which is XInput's limit.
- Development happens on a Mac (shared + client code) and the Windows PC (host).

## Left to the builder

Host UI styling, client menu styling, the exact default bitrate (start at 20 Mbps), and the installer settings.

## No hosting (added 2026-11-28)

The user asked that nothing be hosted. The design already needs no server: the host PC runs signaling itself and media goes peer-to-peer with `iceServers: []`. Play across houses uses Tailscale: both machines join one tailnet, the host lists its Tailscale name and 100.x address, and ICE uses the Tailscale interface's host candidates. The client installer is sent to laptops with Taildrop (`npm run share:client -- <device>`). No GitHub Releases or download server is needed.

## Decisions made during implementation

- **Cert check before pairing:** the client reads the host certificate with a throwaway TLS connection (`probeCert`), the user confirms the short code, and the hash is pinned *before* the WSS connection opens. This replaces holding Chromium's verify callback while the user decides. Same security, with no race and no stalled socket.
- **Audio and video as separate streams:** WebRTC lip-sync only applies within one MediaStream, and it delays video to match audio's jitter buffer.
- **Zero playout delay on the client** (`WebRTC-ForcePlayoutDelay/min_ms:0,max_ms:0/`): the measured video jitter buffer dropped from ~39 ms to ~0.4 ms. `COUCH_NO_ZERO_DELAY=1` turns it off if Wi-Fi stutters.
- **ViGEm neutral on plug:** a fresh virtual pad reports stick drift (lx≈-3356) until a real report is sent, and vigemclient skips "unchanged" reports. The driver nudges the sticks and sends a true neutral right after plugging.
- **`loadOrCreateCert` is async** (selfsigned 5 is promise-only).
- Host UI has a bitrate selector (5/10/20/30 Mbps, default 20) for weak Wi-Fi or remote play.

## v0.2: several players per laptop (added 2026-11-28)

- A laptop can be 1–4 players. Default: player 1 = keyboard + first controller, and each further controller becomes the next player. With "Keyboard is its own player", the keyboard is player 1 alone. Every player is its own virtual Xbox 360 pad on the PC, and the 4-player limit is shared across all laptops.
- Input packet v2: `u8 version=2 | u32 seq | u8 count | count × 12-byte pad`. It carries the whole laptop's state in one packet, so a lost packet still can't leave anything stuck. The host plugs or unplugs pads to match `count`. Pads that find no free slot wait (slot 0) and are plugged when one frees up. v1 (17 bytes) is still accepted.
- New host message `{t:'slots', slots:number[]}` tells the laptop which PC player each local player became.
- A controller that disconnects keeps its player (neutral), so a dead battery doesn't make the game drop someone. A returning controller takes that seat. Players are only removed on purpose (F1 → Remove last player).
- Disconnect, grace and kick apply to the whole laptop.
- The laptop's mouse is never forwarded (anti-goal). Over the game the pointer auto-hides after 2 s. F2 cycles views.
- Releases are built on GitHub Actions: Windows host and laptop `.exe`, and a macOS laptop `.dmg` (arm64 and x64, ad-hoc signed).

## v0.3: play anywhere, any size, mouse aim (added 2026-11-30)

First remote test (PC and a Mac laptop in different houses over Tailscale) showed ~10 fps, torn-looking frames and a
keyboard-only layout the players disliked. Changes:

- **Each laptop gets only its part.** The laptop sends `{t:'view', mode}`; the host cuts that region out of the capture
  before encoding (MediaStreamTrackProcessor → `VideoFrame` with a `visibleRect` → MediaStreamTrackGenerator, no pixel
  copy, one cut per view shared by laptops) and answers `{t:'view', mode}`. The laptop then shows the whole received
  frame. Half the pixels means about half the upload for the same quality. Old peers ignore the message.
- **Lowest delay vs smooth.** Zero playout delay is ideal on a LAN but drops frames when internet packets arrive in
  bursts. The laptop now picks per run: `lowest` for home-network addresses, `smooth` (Chromium's adaptive buffer) for
  Tailscale or anything else; changing it relaunches the app because field trials are fixed at start-up.
- **Host stats per laptop** (outbound-rtp + remote-inbound-rtp): size, fps, Mbps, RTT, loss, quality limitation reason
  and estimated upload, so a bandwidth limit is visible on the PC.
- **Capture source:** any screen (including a virtual one) or one window. Changing it swaps tracks on every peer
  (`replaceTrack`), and an ended track (resolution change) re-captures by itself.
- **Custom resolution** through a virtual monitor (Virtual Display Driver, `scripts/setup-virtual-display.ps1`), e.g.
  1920×2160 so each half of a top/bottom split is 1920×1080.
- **Play here** (host): a frameless window over a monitor showing the PC player's region of a local capture. It is
  non-focusable (the game keeps focus), click-through and excluded from capture (`WDA_EXCLUDEFROMCAPTURE`). Windows
  ignores the capture exclusion if the window is made click-through while hidden, so all of that is applied after
  showing. F1/F2 are global shortcuts only while it is open.
- **Mouse aim.** Shared bindings (keys and mouse buttons → pad targets, rebindable) and a mouse-to-stick converter:
  smoothed mouse velocity → right stick, with an anti-dead-zone so small moves get past the game's own dead zone. The
  laptop uses pointer lock (`unadjustedMovement`). Still only controller state leaves the laptop: the anti-goal of
  forwarding the laptop's mouse/keyboard to the PC stands.
- **The PC as a keyboard/mouse player.** `native/couch-kbm.cs` (compiled with the .NET Framework `csc` that ships with
  Windows) installs low-level keyboard/mouse hooks. Only after F8 on the PC does it swallow input and report it over
  stdout; F8, focus change, the kill-switch combo or the host exiting give it back. The host turns that into one more
  virtual pad ("This PC").

## v0.4: game library, virtual screen in the host, control profiles (added 2026-11-30)

- **Game library.** The host keeps `games.json` (up to 30 entries: name, launch = exe + args + cwd or a URL, watch
  folder, 64 px PNG icon). Entries come only from files the person at the PC drops or picks: `.exe`, `.lnk` (target,
  arguments and working folder are read with `shell.readShortcutLink`), `.url` (Steam `steam://rungameid/N`, Epic
  `com.epicgames.launcher://apps/…`; `file:`, `javascript:` and similar are refused). The watch folder is the exe's game
  folder (Unreal `<game>\<Project>\Binaries\Win64` → `<game>`), the Steam install dir (libraryfolders.vdf +
  appmanifest) or the Epic install location; folders that are not one game's (drive roots, Windows, Program Files,
  user folders, Steam's own folders) are refused, so "close" can never reach other programs.
- **Protocol.** Host → laptop: `{t:'library', games:[{id,name,icon}]}` on connect and on change (host messages may be up
  to 1 MB for icons; laptop messages keep the 32 KB limit), `{t:'game', state:{phase,id,tracked,canLaunch}}`,
  `{t:'notice', text}`. Laptop → host: `{t:'launch', id}` (an id from the list, never a path) and
  `{t:'close-game', force}`. Older peers ignore these.
- **Runner.** idle → starting (launched) → running (a process inside the watch folder is seen; polled every 3 s through
  `couch-helper.exe procs`) → closing → idle. Starting times out after 3 minutes. A second game is refused while a tracked
  one runs. Untracked games (no folder) count as running until replaced or marked closed. Close first sends WM_CLOSE to
  the folder's windows (`CloseMainWindow`), force terminates them. A library game started from the desktop is picked up too.
- **Virtual screen in the host.** `couch-helper.exe` (C#, built like couch-kbm) lists display outputs and modes, sets a
  mode (`ChangeDisplaySettingsEx`), moves the primary display, and talks to the Virtual Display Driver's named pipe
  (`MTTVirtualDisplayPipe`, UTF-16 commands; its ACL allows everyone). A new size is appended to `vdd_settings.xml`
  (writable by all users) followed by `RELOAD_DRIVER`; on/off is `SETDISPLAYCOUNT 1/0`. So only the first install needs
  admin: the host downloads the release installer, checks its SHA-256 and runs it elevated. The capture source
  `screen:virtual` follows the virtual screen even when its display id changes.
- **Control profiles** (laptop): named copies of {layout, bindings, aim} in localStorage, up to 20.
