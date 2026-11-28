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
