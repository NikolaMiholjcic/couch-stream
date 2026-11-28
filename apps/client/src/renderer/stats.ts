interface Prev {
  t: number;
  bytes: number;
  jbDelay: number;
  jbCount: number;
}

export interface StatsLine {
  label: string;
  value: string;
}

/** Reads the numbers that matter for latency from getStats(). Call once a second. */
export class StatsReader {
  private prev: Prev | null = null;

  async read(pc: RTCPeerConnection): Promise<StatsLine[]> {
    const report = await pc.getStats();
    let rtt: number | undefined;
    let localType = '';
    let localAddr = '';
    let video: Record<string, unknown> | undefined;
    let codec = '';
    const byId = new Map<string, Record<string, unknown>>();
    report.forEach((s: Record<string, unknown>) => byId.set(s.id as string, s));
    report.forEach((s: Record<string, unknown>) => {
      if (s.type === 'candidate-pair' && (s.nominated || s.selected) && s.state === 'succeeded') {
        if (typeof s.currentRoundTripTime === 'number') rtt = s.currentRoundTripTime * 1000;
        const local = byId.get(s.localCandidateId as string);
        if (local) {
          localType = String(local.candidateType ?? '');
          localAddr = String(local.address ?? local.ip ?? '');
        }
      }
      if (s.type === 'inbound-rtp' && s.kind === 'video') video = s;
    });
    const out: StatsLine[] = [];
    out.push({ label: 'RTT', value: rtt === undefined ? '–' : `${rtt.toFixed(1)} ms` });
    if (video) {
      const c = byId.get(video.codecId as string);
      codec = c ? String(c.mimeType ?? '').replace('video/', '') : '';
      const now = performance.now();
      const bytes = Number(video.bytesReceived ?? 0);
      const jbDelay = Number(video.jitterBufferDelay ?? 0);
      const jbCount = Number(video.jitterBufferEmittedCount ?? 0);
      if (this.prev) {
        const dt = (now - this.prev.t) / 1000;
        out.push({ label: 'Bitrate', value: `${(((bytes - this.prev.bytes) * 8) / dt / 1e6).toFixed(1)} Mbps` });
        const dc = jbCount - this.prev.jbCount;
        out.push({ label: 'Jitter buffer', value: dc > 0 ? `${(((jbDelay - this.prev.jbDelay) / dc) * 1000).toFixed(1)} ms` : '–' });
      }
      this.prev = { t: now, bytes, jbDelay, jbCount };
      out.push({ label: 'FPS', value: String(Math.round(Number(video.framesPerSecond ?? 0))) });
      out.push({ label: 'Resolution', value: `${video.frameWidth ?? '?'}×${video.frameHeight ?? '?'}` });
      out.push({ label: 'Dropped', value: String(video.framesDropped ?? 0) });
      out.push({ label: 'Decoder', value: `${codec} ${String(video.decoderImplementation ?? '')}`.trim() });
    }
    const viaTailscale = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(localAddr) || localAddr.toLowerCase().startsWith('fd7a:115c:a1e0');
    out.push({ label: 'Path', value: `${localType || '–'}${viaTailscale ? ' via Tailscale' : ''}` });
    return out;
  }

  reset(): void {
    this.prev = null;
  }
}
