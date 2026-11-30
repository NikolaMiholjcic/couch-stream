import { cropRect, isInputPacketSize, type ClientMsg, type IceCandidate, type ViewMode } from '@couch/shared';
import type { HostApi } from '../common/ipc';

export const DEFAULT_BITRATE = 20_000_000;
const MAX_FRAMERATE = 60;

export async function getCaptureStream(): Promise<MediaStream> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: MAX_FRAMERATE, max: MAX_FRAMERATE } },
    audio: true,
  });
  for (const t of stream.getVideoTracks()) t.contentHint = 'motion';
  return stream;
}

// Chromium's "breakout box" (MediaStreamTrackProcessor / MediaStreamTrackGenerator) is not in lib.dom yet.
interface TrackProcessor {
  readonly readable: ReadableStream<VideoFrame>;
}
interface TrackGenerator extends MediaStreamTrack {
  readonly writable: WritableStream<VideoFrame>;
}
const G = globalThis as unknown as {
  MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => TrackProcessor;
  MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => TrackGenerator;
};
export const canCrop = (): boolean => typeof G.MediaStreamTrackProcessor === 'function' && typeof G.MediaStreamTrackGenerator === 'function';

interface Crop {
  track: MediaStreamTrack;
  users: number;
  stop(): void;
}

/**
 * Cuts views out of the captured screen before encoding, so a laptop that shows the top half only gets
 * (and only pays bandwidth for) the top half. One cut per view, shared by every laptop that shows it.
 * The cut is a VideoFrame visibleRect: no pixel copy.
 */
export class Cropper {
  private crops = new Map<ViewMode, Crop>();

  constructor(readonly base: MediaStreamTrack) {}

  acquire(mode: ViewMode): MediaStreamTrack {
    if (mode === 'full' || !canCrop()) return this.base;
    let c = this.crops.get(mode);
    if (!c) {
      c = makeCrop(this.base, mode);
      this.crops.set(mode, c);
    }
    c.users++;
    return c.track;
  }

  release(mode: ViewMode): void {
    const c = this.crops.get(mode);
    if (!c) return;
    if (--c.users <= 0) {
      c.stop();
      this.crops.delete(mode);
    }
  }

  dispose(): void {
    for (const c of this.crops.values()) c.stop();
    this.crops.clear();
  }
}

function makeCrop(base: MediaStreamTrack, mode: ViewMode): Crop {
  const src = base.clone();
  const proc = new G.MediaStreamTrackProcessor!({ track: src, maxBufferSize: 1 });
  const gen = new G.MediaStreamTrackGenerator!({ kind: 'video' });
  gen.contentHint = 'motion';
  const abort = new AbortController();
  const cut = new TransformStream<VideoFrame, VideoFrame>({
    transform(frame, ctl) {
      try {
        const vr = frame.visibleRect ?? { x: 0, y: 0, width: frame.codedWidth, height: frame.codedHeight };
        const r = cropRect(mode, vr.width, vr.height);
        ctl.enqueue(
          new VideoFrame(frame, {
            visibleRect: { x: vr.x + r.x, y: vr.y + r.y, width: r.w, height: r.h },
            displayWidth: r.w,
            displayHeight: r.h,
          }),
        );
      } catch (e) {
        console.warn('[couch] crop failed', e);
      } finally {
        frame.close();
      }
    },
  });
  proc.readable
    .pipeThrough(cut, { signal: abort.signal })
    .pipeTo(gen.writable, { signal: abort.signal })
    .catch(() => {
      /* stopped */
    });
  return {
    track: gen,
    users: 0,
    stop: () => {
      abort.abort();
      src.stop();
      gen.stop();
    },
  };
}

interface Peer {
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  pendingIce: IceCandidate[];
  remoteSet: boolean;
  closedByUs: boolean;
  video: RTCRtpSender | null;
  audio: RTCRtpSender | null;
  /** What this peer's video sender carries right now. */
  sent: ViewMode;
  stats: PeerStatsReader;
}

export interface PeerStats {
  width: number;
  height: number;
  fps: number;
  mbps: number;
  /** Packet loss the laptop reports, 0..1. */
  loss: number;
  rttMs: number | null;
  /** What holds quality back: "bandwidth", "cpu" or "" (nothing). */
  limit: string;
  encoder: string;
  /** Upload the connection thinks it has, Mbps. */
  availableMbps: number | null;
}

class PeerStatsReader {
  private prevBytes = 0;
  private prevT = 0;

  async read(pc: RTCPeerConnection): Promise<PeerStats | null> {
    const report = await pc.getStats();
    let out: Record<string, unknown> | undefined;
    let remote: Record<string, unknown> | undefined;
    let pair: Record<string, unknown> | undefined;
    report.forEach((s: Record<string, unknown>) => {
      if (s.type === 'outbound-rtp' && s.kind === 'video') out = s;
      if (s.type === 'remote-inbound-rtp' && s.kind === 'video') remote = s;
      if (s.type === 'candidate-pair' && (s.nominated || s.selected) && s.state === 'succeeded') pair = s;
    });
    if (!out) return null;
    const now = performance.now();
    const bytes = Number(out.bytesSent ?? 0);
    const mbps = this.prevT ? ((bytes - this.prevBytes) * 8) / ((now - this.prevT) / 1000) / 1e6 : 0;
    this.prevBytes = bytes;
    this.prevT = now;
    const rtt = remote?.roundTripTime ?? pair?.currentRoundTripTime;
    return {
      width: Number(out.frameWidth ?? 0),
      height: Number(out.frameHeight ?? 0),
      fps: Math.round(Number(out.framesPerSecond ?? 0)),
      mbps,
      loss: Math.max(0, Number(remote?.fractionLost ?? 0)),
      rttMs: typeof rtt === 'number' ? rtt * 1000 : null,
      limit: String(out.qualityLimitationReason ?? 'none') === 'none' ? '' : String(out.qualityLimitationReason),
      encoder: String(out.encoderImplementation ?? ''),
      availableMbps: typeof pair?.availableOutgoingBitrate === 'number' ? pair.availableOutgoingBitrate / 1e6 : null,
    };
  }
}

/**
 * One RTCPeerConnection per laptop, all fed by the same capture. The host always makes the offer.
 * Input arrives on an unordered, no-retransmit data channel and goes straight to main.
 */
export class PeerHub {
  private peers = new Map<string, Peer>();
  /** The view each laptop asked for (kept across reconnects of the peer). */
  private views = new Map<string, ViewMode>();
  private bitrate = DEFAULT_BITRATE;
  private crop = true;
  private stream: MediaStream | null = null;
  private cropper: Cropper | null = null;

  constructor(
    private readonly api: HostApi,
    private readonly getStream: () => Promise<MediaStream>,
    private readonly onChange: () => void = () => {},
  ) {}

  count(): number {
    return this.peers.size;
  }

  pcs(): Map<string, RTCPeerConnection> {
    return new Map([...this.peers].map(([id, p]) => [id, p.pc]));
  }

  async stats(deviceId: string): Promise<PeerStats | null> {
    const p = this.peers.get(deviceId);
    if (!p || p.pc.connectionState !== 'connected') return null;
    try {
      return await p.stats.read(p.pc);
    } catch {
      return null;
    }
  }

  /** What part of the screen each laptop currently receives. */
  sentView(deviceId: string): ViewMode | null {
    return this.peers.get(deviceId)?.sent ?? null;
  }

  private async ensureStream(): Promise<MediaStream> {
    const s = await this.getStream();
    if (s !== this.stream) await this.setStream(s);
    return s;
  }

  /** A new capture (other screen or window, or the old one ended): move every laptop over to it. */
  async setStream(s: MediaStream): Promise<void> {
    if (s === this.stream) return;
    const old = this.cropper;
    this.stream = s;
    const base = s.getVideoTracks()[0];
    this.cropper = base ? new Cropper(base) : null;
    const audio = s.getAudioTracks()[0] ?? null;
    await Promise.all(
      [...this.peers.values()].map(async (p) => {
        const want = this.effectiveView(p);
        const track = this.cropper?.acquire(want) ?? null;
        p.sent = want;
        await p.video?.replaceTrack(track).catch(() => {});
        await p.audio?.replaceTrack(audio).catch(() => {});
      }),
    );
    old?.dispose();
  }

  async open(deviceId: string): Promise<void> {
    this.close(deviceId);
    const stream = await this.ensureStream();
    const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    const dc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    dc.binaryType = 'arraybuffer';
    const peer: Peer = {
      pc,
      dc,
      pendingIce: [],
      remoteSet: false,
      closedByUs: false,
      video: null,
      audio: null,
      sent: 'full',
      stats: new PeerStatsReader(),
    };
    this.peers.set(deviceId, peer);

    dc.onmessage = (e: MessageEvent) => {
      if (e.data instanceof ArrayBuffer && isInputPacketSize(e.data.byteLength)) this.api.input(deviceId, e.data);
    };

    // Audio and video go out as separate streams on purpose: WebRTC lip-sync only applies within one
    // stream, and it would hold video back to match audio's (larger) jitter buffer.
    const audio = stream.getAudioTracks()[0];
    if (audio) peer.audio = pc.addTransceiver(audio, { direction: 'sendonly', streams: [new MediaStream([audio])] }).sender;
    if (this.cropper) {
      const want = this.views.get(deviceId) ?? 'full';
      const view = this.crop && canCrop() ? want : 'full';
      const track = this.cropper.acquire(view);
      peer.sent = view;
      const tr = pc.addTransceiver(track, { direction: 'sendonly', streams: [new MediaStream([track])] });
      preferH264(tr);
      peer.video = tr.sender;
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) this.api.sendSignal(deviceId, { t: 'ice', candidate: e.candidate.toJSON() as IceCandidate });
    };
    pc.onconnectionstatechange = () => {
      this.onChange();
      const s = pc.connectionState;
      if ((s === 'failed' || s === 'closed') && this.peers.get(deviceId) === peer) {
        this.dropPeer(deviceId, peer);
        if (!peer.closedByUs) this.api.peerFailed(deviceId);
        pc.close();
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.applySenderParams(pc);
    if (this.peers.get(deviceId) !== peer) return;
    this.api.sendSignal(deviceId, { t: 'offer', sdp: pc.localDescription?.sdp ?? offer.sdp ?? '' });
    if (this.views.has(deviceId)) this.api.sendSignal(deviceId, { t: 'view', mode: peer.sent });
    this.onChange();
  }

  async signal(deviceId: string, m: ClientMsg): Promise<void> {
    if (m.t === 'view') return this.setView(deviceId, m.mode);
    const peer = this.peers.get(deviceId);
    if (!peer) return;
    try {
      if (m.t === 'answer') {
        await peer.pc.setRemoteDescription({ type: 'answer', sdp: m.sdp });
        peer.remoteSet = true;
        for (const c of peer.pendingIce.splice(0)) await peer.pc.addIceCandidate(c);
      } else if (m.t === 'ice') {
        if (peer.remoteSet) await peer.pc.addIceCandidate(m.candidate);
        else peer.pendingIce.push(m.candidate);
      }
    } catch (e) {
      console.warn('[couch] bad signal from', deviceId, e);
    }
  }

  /** The laptop changed what it shows: send it only that part (when cropping is on). */
  async setView(deviceId: string, mode: ViewMode): Promise<void> {
    this.views.set(deviceId, mode);
    const p = this.peers.get(deviceId);
    if (p) await this.retarget(deviceId, p);
  }

  async setCrop(on: boolean): Promise<void> {
    if (on === this.crop) return;
    this.crop = on;
    await Promise.all([...this.peers].map(([id, p]) => this.retarget(id, p)));
  }

  private effectiveView(p: Peer): ViewMode {
    const id = [...this.peers].find(([, x]) => x === p)?.[0];
    const want = (id && this.views.get(id)) || 'full';
    return this.crop && canCrop() ? want : 'full';
  }

  private async retarget(deviceId: string, p: Peer): Promise<void> {
    const want = this.effectiveView(p);
    if (!this.cropper || !p.video) return;
    if (want !== p.sent) {
      const old = p.sent;
      const track = this.cropper.acquire(want);
      p.sent = want;
      try {
        await p.video.replaceTrack(track);
      } catch (e) {
        console.warn('[couch] replaceTrack failed', e);
      }
      this.cropper.release(old);
    }
    this.api.sendSignal(deviceId, { t: 'view', mode: p.sent });
  }

  private dropPeer(deviceId: string, p: Peer): void {
    this.peers.delete(deviceId);
    this.cropper?.release(p.sent);
  }

  close(deviceId: string): void {
    const peer = this.peers.get(deviceId);
    if (!peer) return;
    peer.closedByUs = true;
    this.dropPeer(deviceId, peer);
    peer.pc.close();
    this.onChange();
  }

  /** Forget the laptop's view too (it left for good). */
  forget(deviceId: string): void {
    this.close(deviceId);
    this.views.delete(deviceId);
  }

  closeAll(): void {
    for (const id of [...this.peers.keys()]) this.close(id);
  }

  async setBitrate(bps: number): Promise<void> {
    this.bitrate = bps;
    await Promise.all([...this.peers.values()].map((p) => this.applySenderParams(p.pc)));
  }

  private async applySenderParams(pc: RTCPeerConnection): Promise<void> {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind !== 'video') continue;
      const params = sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
      if (!params.encodings || params.encodings.length === 0) params.encodings = [{}];
      for (const enc of params.encodings) {
        enc.maxBitrate = this.bitrate;
        enc.maxFramerate = MAX_FRAMERATE;
        enc.priority = 'high';
        enc.networkPriority = 'high';
      }
      // When the internet upload is short, drop resolution before frame rate: smooth motion matters more.
      params.degradationPreference = 'maintain-framerate';
      try {
        await sender.setParameters(params);
      } catch (e) {
        console.warn('[couch] setParameters failed', e);
      }
    }
  }
}

function preferH264(tr: RTCRtpTransceiver): void {
  const caps = RTCRtpSender.getCapabilities('video');
  if (!caps || typeof tr.setCodecPreferences !== 'function') return;
  const isH264 = (c: RTCRtpCodec) => c.mimeType.toLowerCase() === 'video/h264';
  // Within H.264, prefer packetization-mode=1 (what hardware decoders expect).
  const h264 = caps.codecs
    .filter(isH264)
    .sort((a, b) => Number(/packetization-mode=1/.test(b.sdpFmtpLine ?? '')) - Number(/packetization-mode=1/.test(a.sdpFmtpLine ?? '')));
  if (h264.length === 0) return;
  tr.setCodecPreferences([...h264, ...caps.codecs.filter((c) => !isH264(c))]);
}
