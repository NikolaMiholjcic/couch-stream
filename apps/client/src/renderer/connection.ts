import { parseHostMsg, type ClientMsg, type DenyReason, type GameInfo, type GameState, type HostMsg, type IceCandidate, type ViewMode } from '@couch/shared';

export interface ConnectionEvents {
  onPaired(deviceId: string, token: string): void;
  onAuthed(slot: number): void;
  /** PC player slot for each local player (0 = waiting for a free slot). */
  onSlots(slots: number[]): void;
  onDenied(reason: DenyReason): void;
  onKicked(): void;
  onStream(stream: MediaStream): void;
  onInputChannel(dc: RTCDataChannel): void;
  /** The PC now sends only this part of the screen ('full' = all of it). */
  onHostView(mode: ViewMode): void;
  /** The PC's game library (names and icons). */
  onLibrary(games: GameInfo[]): void;
  /** Which library game runs on the PC. */
  onGame(state: GameState): void;
  /** A short message from the PC for the player. */
  onNotice(text: string): void;
  /** The socket or the peer connection died without a deny/kick. The caller decides whether to retry. */
  onLost(): void;
}

/**
 * One attempt: a WSS signaling socket plus the WebRTC peer the host offers over it.
 * It never retries itself; the app controller creates a new Connection to reconnect.
 */
export class Connection {
  private ws: WebSocket;
  private pc: RTCPeerConnection | null = null;
  private finished = false;
  private pendingIce: IceCandidate[] = [];
  private media: MediaStream | null = null;

  constructor(
    url: string,
    private readonly hello: ClientMsg,
    private readonly ev: ConnectionEvents,
    /** 'lowest': ask WebRTC to show frames the moment they decode. */
    private readonly lowLatency = true,
  ) {
    this.ws = new WebSocket(url);
    this.ws.onopen = () => this.send(this.hello);
    this.ws.onmessage = (e) => {
      if (typeof e.data !== 'string') return;
      const m = parseHostMsg(e.data);
      if (m) void this.handle(m);
    };
    this.ws.onclose = () => this.lost();
    this.ws.onerror = () => {
      /* onclose follows */
    };
  }

  get peer(): RTCPeerConnection | null {
    return this.pc;
  }

  /** Ends the attempt. With leave=true the host frees the controller right away. */
  close(leave = false): void {
    if (this.finished) return;
    this.finished = true;
    if (leave) this.send({ t: 'leave' });
    this.ws.close();
    this.pc?.close();
  }

  send(m: ClientMsg): void {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private lost(): void {
    if (this.finished) return;
    this.finished = true;
    this.ws.close();
    this.pc?.close();
    this.ev.onLost();
  }

  private end(): void {
    this.finished = true;
    this.ws.close();
    this.pc?.close();
  }

  private async handle(m: HostMsg): Promise<void> {
    if (this.finished) return;
    switch (m.t) {
      case 'paired':
        return this.ev.onPaired(m.deviceId, m.token);
      case 'authed':
        return this.ev.onAuthed(m.slot);
      case 'slots':
        return this.ev.onSlots(m.slots);
      case 'denied':
        this.end();
        return this.ev.onDenied(m.reason);
      case 'kicked':
        this.end();
        return this.ev.onKicked();
      case 'view':
        return this.ev.onHostView(m.mode);
      case 'library':
        return this.ev.onLibrary(m.games);
      case 'game':
        return this.ev.onGame(m.state);
      case 'notice':
        return this.ev.onNotice(m.text);
      case 'offer':
        return this.answer(m.sdp);
      case 'ice':
        if (!this.pc?.remoteDescription) this.pendingIce.push(m.candidate);
        else await this.pc.addIceCandidate(m.candidate).catch(() => {});
        return;
    }
  }

  private async answer(sdp: string): Promise<void> {
    this.pc?.close();
    const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    this.pc = pc;
    pc.ontrack = (e) => {
      // Lowest-delay mode: play frames as soon as they decode, no extra jitter buffering. Smooth mode leaves
      // Chromium's adaptive buffer alone so internet hiccups do not drop frames.
      const r = e.receiver as RTCRtpReceiver & { jitterBufferTarget?: number | null; playoutDelayHint?: number };
      if (this.lowLatency) {
        try {
          r.jitterBufferTarget = 0;
        } catch {
          /* older Chromium */
        }
        try {
          r.playoutDelayHint = 0;
        } catch {
          /* not supported */
        }
      }
      // The host sends audio and video as separate streams (no lip-sync delay). Play both in one element.
      if (!this.media) this.media = new MediaStream();
      for (const old of this.media.getTracks()) if (old.kind === e.track.kind) this.media.removeTrack(old);
      this.media.addTrack(e.track);
      this.ev.onStream(this.media);
    };
    pc.ondatachannel = (e) => {
      if (e.channel.label !== 'input') return;
      e.channel.binaryType = 'arraybuffer';
      this.ev.onInputChannel(e.channel);
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) this.send({ t: 'ice', candidate: e.candidate.toJSON() as IceCandidate });
    };
    pc.onconnectionstatechange = () => {
      if (pc === this.pc && pc.connectionState === 'failed') this.lost();
    };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp });
      for (const c of this.pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      const ans = await pc.createAnswer();
      const munged = { type: ans.type, sdp: preferStereoOpus(ans.sdp ?? '') };
      await pc.setLocalDescription(munged);
      this.send({ t: 'answer', sdp: pc.localDescription?.sdp ?? munged.sdp });
    } catch (e) {
      console.warn('[couch] could not answer offer', e);
      this.lost();
    }
  }
}

/** Ask for stereo Opus so game audio keeps its left/right channels. */
export function preferStereoOpus(sdp: string): string {
  const pt = /a=rtpmap:(\d+) opus\/48000\/2/i.exec(sdp)?.[1];
  if (!pt) return sdp;
  return sdp.replace(new RegExp(`(a=fmtp:${pt} [^\\r\\n]*)`), (line) => (/stereo=1/.test(line) ? line : `${line};stereo=1;sprop-stereo=1`));
}
