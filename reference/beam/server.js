// Beam server: serves the static app and relays WebRTC signaling messages.
// Video data never passes through here. It goes browser to browser.
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const MAX_VIEWERS = Number(process.env.MAX_VIEWERS) || 20;

// ICE servers. Add a TURN server in production so viewers behind strict NATs can connect:
// ICE_SERVERS='[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]'
const ICE_SERVERS = process.env.ICE_SERVERS
  ? JSON.parse(process.env.ICE_SERVERS)
  : [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');

  if (pathname === '/config.json') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ iceServers: ICE_SERVERS }));
  }

  let rel = pathname;
  if (rel === '/') rel = '/index.html';
  else if (/^\/v\/[A-Za-z0-9_-]+$/.test(rel)) rel = '/watch.html';

  const file = path.join(PUBLIC, path.normalize(rel));
  if (!file.startsWith(PUBLIC + path.sep)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  }
});

// ---- Signaling ----
// rooms: roomId -> { host: ws, viewers: Map<viewerId, ws> }
const rooms = new Map();
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

// The room id in the share link is a hash of a secret only the sender's browser knows,
// so someone holding the link can watch but can't pretend to be the sender.
const roomIdFor = (secret) =>
  crypto.createHash('sha256').update(`beam:${secret}`).digest('base64url').slice(0, 22);

const send = (ws, msg) => ws && ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => (ws.isAlive = true));

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    if (msg.type === 'host') {
      if (typeof msg.secret !== 'string' || !/^[A-Za-z0-9_-]{16,128}$/.test(msg.secret)) {
        return send(ws, { type: 'error', error: 'bad-secret' });
      }
      const roomId = roomIdFor(msg.secret);
      const existing = rooms.get(roomId);
      if (existing) {
        // Same secret means same owner (e.g. a reconnect or a second tab). Newest tab wins.
        send(existing.host, { type: 'error', error: 'taken-over' });
        existing.viewers.forEach((v) => send(v, { type: 'host-left' }));
        existing.host.room = null;
        existing.host.close();
      }
      rooms.set(roomId, { host: ws, viewers: new Map() });
      ws.role = 'host';
      ws.room = roomId;
      return send(ws, { type: 'hosted', room: roomId });
    }

    if (msg.type === 'join') {
      const room = rooms.get(msg.room);
      if (!room) return send(ws, { type: 'no-host' });
      if (room.viewers.size >= MAX_VIEWERS) return send(ws, { type: 'error', error: 'full' });
      const viewerId = crypto.randomUUID();
      room.viewers.set(viewerId, ws);
      ws.role = 'viewer';
      ws.room = msg.room;
      ws.viewerId = viewerId;
      send(ws, { type: 'joined', viewerId });
      return send(room.host, { type: 'viewer-joined', viewerId });
    }

    if (msg.type === 'signal' && ws.room) {
      const room = rooms.get(ws.room);
      if (!room) return;
      if (ws.role === 'host') send(room.viewers.get(msg.to), { type: 'signal', from: 'host', data: msg.data });
      else if (ws.role === 'viewer') send(room.host, { type: 'signal', from: ws.viewerId, data: msg.data });
    }
  });

  ws.on('close', () => {
    const room = ws.room && rooms.get(ws.room);
    if (!room) return;
    if (ws.role === 'host' && room.host === ws) {
      room.viewers.forEach((v) => send(v, { type: 'host-left' }));
      rooms.delete(ws.room);
    } else if (ws.role === 'viewer') {
      room.viewers.delete(ws.viewerId);
      send(room.host, { type: 'viewer-left', viewerId: ws.viewerId });
    }
  });
});

// Drop dead connections so stale rooms don't linger.
const heartbeat = setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30_000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => console.log(`Beam running at http://localhost:${PORT}`));
