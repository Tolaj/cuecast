import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WS_MAX_PAYLOAD, parseClientMessage, type ServerMessage } from '@cuecast/protocol';
import { WebSocketServer, type WebSocket } from 'ws';
import { ACCESS_COOKIE } from '../auth/session';
import type { Env } from '../env';
import { SignalingHub, type Conn, type LinkAccess } from './hub';
import { RateLimiter } from './rate-limit';

interface Logger {
  warn(obj: object, msg: string): void;
}

const HEARTBEAT_MS = 30_000;

/**
 * Attaches `/ws` to the HTTP server: Origin allowlist, 64 KB frames, per-IP join limits,
 * and cookie authentication on upgrade (the extension authenticates with an `auth` message instead).
 */
export function attachSignaling(
  server: Server,
  env: Env,
  access: LinkAccess,
  log: Logger,
): { hub: SignalingHub; close: () => void } {
  const hub = new SignalingHub({ maxViewersPerLink: env.MAX_VIEWERS_PER_LINK, access });
  const joinLimiter = new RateLimiter(env.JOIN_RATE_PER_MINUTE);
  const allowed = new Set(env.ALLOWED_ORIGINS);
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
    const token = readCookie(req.headers.cookie, ACCESS_COOKIE);
    void (token ? access.authenticate(token) : Promise.resolve(null))
      .catch(() => null)
      .then((userId) => {
        wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req, userId));
      });
  };
  server.on('upgrade', onUpgrade);

  wss.on('connection', (ws: WebSocket, req: IncomingMessage, userId: string | null) => {
    const ip = clientIp(req);
    const conn: Conn = {
      id: SignalingHub.newConnId(),
      userId,
      countryCode: countryFrom(req),
      send: (msg: ServerMessage) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
      },
    };
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    // Handlers await the database, so run each connection's messages strictly in order.
    let queue = Promise.resolve();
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
      const msg = parsed.value;
      queue = queue
        .then(() => hub.handle(conn, msg))
        .catch((err: unknown) => {
          log.warn({ err }, 'signaling handler failed');
          conn.send({ type: 'error', code: 'internal', message: 'Something went wrong' });
        });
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

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Uses the first X-Forwarded-For hop behind a proxy. Only used as an in-memory rate-limit key. */
function clientIp(req: IncomingMessage): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(',')[0]?.trim();
  return first || req.socket.remoteAddress || 'unknown';
}

/** Country from a CDN header (Cloudflare, Vercel, Fly), never from the IP. */
function countryFrom(req: IncomingMessage): string | undefined {
  for (const h of ['cf-ipcountry', 'x-vercel-ip-country', 'fly-client-country', 'x-country-code']) {
    const v = req.headers[h];
    const code = (Array.isArray(v) ? v[0] : v)?.toUpperCase();
    if (code && /^[A-Z]{2}$/.test(code) && code !== 'XX') return code;
  }
  return undefined;
}
