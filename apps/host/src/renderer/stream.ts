import { isInputPacketSize, type ClientMsg, type IceCandidate } from '@couch/shared';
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

interface Peer {
  pc: RTCPeerConnection;
  dc: RTCDataChannel;
  pendingIce: IceCandidate[];
  remoteSet: boolean;
  closedByUs: boolean;
}

/**
 * One RTCPeerConnection per laptop, all fed by the same capture. The host always makes the offer.
 * Input arrives on an unordered, no-retransmit data channel and goes straight to main.
 */
export class PeerHub {
  private peers = new Map<string, Peer>();
  private bitrate = DEFAULT_BITRATE;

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

  async open(deviceId: string): Promise<void> {
    this.close(deviceId);
    const stream = await this.getStream();
    const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
    const dc = pc.createDataChannel('input', { ordered: false, maxRetransmits: 0 });
    dc.binaryType = 'arraybuffer';
    const peer: Peer = { pc, dc, pendingIce: [], remoteSet: false, closedByUs: false };
    this.peers.set(deviceId, peer);

    dc.onmessage = (e: MessageEvent) => {
      if (e.data instanceof ArrayBuffer && isInputPacketSize(e.data.byteLength)) this.api.input(deviceId, e.data);
    };

    // Audio and video go out as separate streams on purpose: WebRTC lip-sync only applies within one
    // stream, and it would hold video back to match audio's (larger) jitter buffer.
    for (const track of stream.getTracks()) {
      const tr = pc.addTransceiver(track, { direction: 'sendonly', streams: [new MediaStream([track])] });
      if (track.kind === 'video') preferH264(tr);
    }

    pc.onicecandidate = (e) => {
      if (e.candidate) this.api.sendSignal(deviceId, { t: 'ice', candidate: e.candidate.toJSON() as IceCandidate });
    };
    pc.onconnectionstatechange = () => {
      this.onChange();
      const s = pc.connectionState;
      if ((s === 'failed' || s === 'closed') && this.peers.get(deviceId) === peer) {
        this.peers.delete(deviceId);
        if (!peer.closedByUs) this.api.peerFailed(deviceId);
        pc.close();
      }
    };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.applySenderParams(pc);
    if (this.peers.get(deviceId) !== peer) return;
    this.api.sendSignal(deviceId, { t: 'offer', sdp: pc.localDescription?.sdp ?? offer.sdp ?? '' });
    this.onChange();
  }

  async signal(deviceId: string, m: ClientMsg): Promise<void> {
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

  close(deviceId: string): void {
    const peer = this.peers.get(deviceId);
    if (!peer) return;
    peer.closedByUs = true;
    this.peers.delete(deviceId);
    peer.pc.close();
    this.onChange();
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
