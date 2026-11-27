import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WS_MAX_PAYLOAD, parseClientMessage, type ServerMessage } from '@cuecast/protocol';
import { WebSocketServer, type WebSocket } from 'ws';
import type { Env } from '../env';
import { SignalingHub, type Conn } from './hub';
import { RateLimiter } from './rate-limit';

interface Logger {
  warn(obj: object, msg: string): void;
}

const HEARTBEAT_MS = 30_000;

/** Attaches `/ws` to the HTTP server, with Origin checks, a frame size cap and join rate limits. */
export function attachSignaling(
  server: Server,
  env: Env,
  log: Logger,
): { hub: SignalingHub; close: () => void } {
  const hub = new SignalingHub({ maxViewersPerLink: env.MAX_VIEWERS_PER_LINK });
  const joinLimiter = new RateLimiter(env.JOIN_RATE_PER_MINUTE);
  const allowed = new Set(env.WEB_ORIGINS);
  const wss = new WebSocketServer({ noServer: true, maxPayload: WS_MAX_PAYLOAD });
  const alive = new WeakMap<WebSocket, boolean>();

  const onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (pathname !== '/ws') return;
    // Browsers always send Origin on WebSocket upgrades. Reject cross-site pages and unknown clients.
    const origin = req.headers.origin;
    if (!origin || !allowed.has(origin)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  };
  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: WebSocket, req: IncomingMessage) => {
    const ip = clientIp(req);
    const conn: Conn = {
      id: SignalingHub.newConnId(),
      send: (msg: ServerMessage) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    ws.on('message', (raw, isBinary) => {
      if (isBinary)
        return conn.send({ type: 'error', code: 'bad-message', message: 'Text frames only' });
      const parsed = parseClientMessage(raw.toString());
      if (!parsed.ok)
        return conn.send({ type: 'error', code: 'bad-message', message: parsed.error });
      if (parsed.value.type === 'join' && !joinLimiter.take(ip)) {
        return conn.send({
          type: 'error',
          code: 'rate-limited',
          message: 'Too many attempts. Wait a minute.',
        });
      }
      try {
        hub.handle(conn, parsed.value);
      } catch (err) {
        log.warn({ err }, 'signaling handler failed');
        conn.send({ type: 'error', code: 'internal', message: 'Something went wrong' });
      }
    });
    ws.on('close', () => hub.disconnect(conn));
    ws.on('error', () => hub.disconnect(conn));
  });

  // Drop dead connections so stale links don't look online.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!alive.get(ws)) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, HEARTBEAT_MS);

  return {
    hub,
    close: () => {
      clearInterval(heartbeat);
      server.off('upgrade', onUpgrade);
      for (const ws of wss.clients) ws.terminate();
      wss.close();
    },
  };
}

/** Uses the first X-Forwarded-For hop behind a proxy. Only used as an in-memory rate-limit key. */
function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}
