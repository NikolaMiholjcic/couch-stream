import { createServer } from 'node:https';
import type { AddressInfo, Socket } from 'node:net';
import { WebSocketServer, WebSocket, type RawData } from 'ws';
import { parseClientMsg, type ClientMsg, type DenyReason, type HostMsg } from '@couch/shared';
import type { PairingStore } from './pairing';
import { isLanAddress } from './net';

export const SIGNALING_PORT = 47800;
const MAX_PENDING = 16;

export interface Session {
  readonly deviceId: string;
  readonly name: string;
  readonly address: string;
  send(m: HostMsg): void;
  onMessage(cb: (m: ClientMsg) => void): void;
  /** Fires once when the socket closes. Never fires for a session replaced by a newer one from the same device. */
  onClose(cb: () => void): void;
  close(): void;
}

export interface SignalingOptions {
  port: number;
  host?: string;
  tls: { key: string; cert: string };
  pairing: PairingStore;
  isAllowed?: (ip: string | undefined) => boolean;
  helloTimeoutMs?: number;
  onSession: (s: Session) => { slot: number } | { deny: DenyReason };
}

export interface SignalingServer {
  port: number;
  setPaused(p: boolean): void;
  isPaused(): boolean;
  closeAll(): void;
  close(): Promise<void>;
}

const rawToString = (data: RawData): string =>
  Array.isArray(data) ? Buffer.concat(data).toString('utf8') : Buffer.from(data as ArrayBuffer).toString('utf8');

export async function startSignaling(opts: SignalingOptions): Promise<SignalingServer> {
  const isAllowed = opts.isAllowed ?? isLanAddress;
  const helloTimeoutMs = opts.helloTimeoutMs ?? 5000;
  let paused = false;
  let pending = 0;
  const sessions = new Map<string, { ws: WebSocket; superseded: boolean }>();

  const server = createServer({ key: opts.tls.key, cert: opts.tls.cert, minVersion: 'TLSv1.2' }, (_req, res) => {
    // Plain HTTPS requests get nothing: the only thing served here is the WebSocket.
    res.writeHead(404).end();
  });

  // Refuse non-LAN peers at the TCP level, before the TLS handshake.
  server.on('connection', (sock: Socket) => {
    if (!isAllowed(sock.remoteAddress)) sock.destroy();
  });
  server.on('tlsClientError', () => {
    /* bad handshakes are expected noise */
  });

  const wss = new WebSocketServer({ server, maxPayload: 65_536, perMessageDeflate: false });

  wss.on('connection', (ws, req) => {
    const address = req.socket.remoteAddress ?? '';
    if (!isAllowed(address)) {
      ws.terminate();
      return;
    }
    if (pending >= MAX_PENDING) {
      ws.terminate();
      return;
    }
    pending++;
    let helloDone = false;
    const deny = (reason: DenyReason) => {
      sendRaw(ws, { t: 'denied', reason });
      ws.close();
    };
    const timer = setTimeout(() => ws.terminate(), helloTimeoutMs);
    const endPending = () => {
      if (!helloDone) {
        helloDone = true;
        pending--;
        clearTimeout(timer);
      }
    };
    ws.once('close', endPending);
    ws.on('error', () => ws.terminate());

    ws.once('message', (data) => {
      const msg = parseClientMsg(rawToString(data));
      endPending();
      if (!msg || (msg.t !== 'pair' && msg.t !== 'auth')) {
        ws.terminate();
        return;
      }
      if (paused) return deny('paused');

      let deviceId: string;
      let name: string;
      if (msg.t === 'pair') {
        const r = opts.pairing.pair(msg.pin, msg.name);
        if ('error' in r) return deny(r.error);
        sendRaw(ws, { t: 'paired', deviceId: r.deviceId, token: r.token });
        deviceId = r.deviceId;
        name = msg.name;
      } else {
        const v = opts.pairing.verify(msg.deviceId, msg.token);
        if (!v) return deny('unknown-device');
        deviceId = msg.deviceId;
        name = v.name;
      }

      // A device reconnecting replaces its old socket. The old one closes silently.
      const prev = sessions.get(deviceId);
      if (prev) {
        prev.superseded = true;
        prev.ws.terminate();
      }
      const entry = { ws, superseded: false };
      sessions.set(deviceId, entry);

      const msgListeners: ((m: ClientMsg) => void)[] = [];
      const closeListeners: (() => void)[] = [];
      const session: Session = {
        deviceId,
        name,
        address,
        send: (m) => sendRaw(ws, m),
        onMessage: (cb) => void msgListeners.push(cb),
        onClose: (cb) => void closeListeners.push(cb),
        close: () => ws.close(),
      };

      ws.on('message', (d) => {
        const m = parseClientMsg(rawToString(d));
        if (!m || m.t === 'pair' || m.t === 'auth') return;
        for (const cb of msgListeners) {
          try {
            cb(m);
          } catch {
            /* keep the socket alive */
          }
        }
      });
      ws.on('close', () => {
        if (sessions.get(deviceId) === entry) sessions.delete(deviceId);
        if (entry.superseded) return;
        for (const cb of closeListeners) {
          try {
            cb();
          } catch {
            /* ignore */
          }
        }
      });

      let result: { slot: number } | { deny: DenyReason };
      try {
        result = opts.onSession(session);
      } catch {
        result = { deny: 'full' };
      }
      if ('deny' in result) {
        entry.superseded = true; // never joined, so nothing to tear down
        return deny(result.deny);
      }
      sendRaw(ws, { t: 'authed', slot: result.slot });
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, opts.host ?? '::', () => {
      server.off('error', reject);
      resolve();
    });
  });

  return {
    port: (server.address() as AddressInfo).port,
    setPaused: (p) => {
      paused = p;
    },
    isPaused: () => paused,
    closeAll: () => {
      for (const client of wss.clients) client.close();
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        wss.close();
        server.close(() => resolve());
      }),
  };
}

function sendRaw(ws: WebSocket, m: HostMsg): void {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m));
}
