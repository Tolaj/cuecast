import { createHash, randomUUID } from 'node:crypto';
import type { ClientMessage, ServerMessage } from '@cuecast/protocol';

/** The slice of a WebSocket the hub needs. Keeps the room logic testable without sockets. */
export interface Conn {
  readonly id: string;
  send(msg: ServerMessage): void;
}

interface Room {
  host: Conn;
  viewers: Map<string, Conn>;
}

interface ConnState {
  hosted: Set<string>;
  viewing: { slug: string; viewerId: string } | null;
}

export interface HubOptions {
  maxViewersPerLink: number;
  /** Phase 2 replaces this with a DB-backed ownership check. */
  onDelivered?: (slug: string, bytes: number) => void;
}

/**
 * Phase 1 ownership, as in Beam: the slug is a hash of a secret only the sender knows,
 * so a viewer holding the link can't host it.
 */
export function slugForSecret(secret: string): string {
  return createHash('sha256').update(`cuecast:${secret}`).digest('base64url').slice(0, 22);
}

/** Routes signaling between senders and viewers. One sender connection can host many links. */
export class SignalingHub {
  private rooms = new Map<string, Room>();
  private conns = new Map<Conn, ConnState>();

  constructor(private readonly opts: HubOptions) {}

  isOnline(slug: string): boolean {
    return this.rooms.has(slug);
  }

  viewerCount(slug: string): number {
    return this.rooms.get(slug)?.viewers.size ?? 0;
  }

  private state(conn: Conn): ConnState {
    let s = this.conns.get(conn);
    if (!s) {
      s = { hosted: new Set(), viewing: null };
      this.conns.set(conn, s);
    }
    return s;
  }

  handle(conn: Conn, msg: ClientMessage): void {
    const s = this.state(conn);
    switch (msg.type) {
      case 'host':
        return this.host(conn, s, msg.secrets);
      case 'unhost':
        return this.unhost(conn, s, msg.slugs);
      case 'join':
        return this.join(conn, s, msg.slug);
      case 'signal':
        return 'to' in msg
          ? this.signalFromHost(conn, s, msg.to, msg.data)
          : this.signalFromViewer(conn, s, msg.data);
      case 'delivered': {
        const room = this.rooms.get(msg.slug);
        if (room?.host === conn) this.opts.onDelivered?.(msg.slug, msg.bytes);
        return;
      }
    }
  }

  private host(conn: Conn, s: ConnState, secrets: string[]): void {
    if (s.viewing) return this.error(conn, 'not-host', 'A viewer connection cannot host links');
    const slugs = secrets.map(slugForSecret);
    for (const slug of slugs) {
      const existing = this.rooms.get(slug);
      if (existing && existing.host !== conn) {
        // Same secret means same owner, e.g. a second tab. Newest wins so a reload never strands a link.
        existing.host.send({ type: 'taken-over', slug });
        this.conns.get(existing.host)?.hosted.delete(slug);
        this.dropRoom(slug, existing);
      }
      if (!existing || existing.host !== conn)
        this.rooms.set(slug, { host: conn, viewers: new Map() });
      s.hosted.add(slug);
    }
    conn.send({ type: 'hosted', slugs });
  }

  private unhost(conn: Conn, s: ConnState, slugs: string[]): void {
    const removed: string[] = [];
    for (const slug of slugs) {
      const room = this.rooms.get(slug);
      if (room?.host !== conn) continue;
      this.dropRoom(slug, room);
      s.hosted.delete(slug);
      removed.push(slug);
    }
    conn.send({ type: 'unhosted', slugs: removed });
  }

  private join(conn: Conn, s: ConnState, slug: string): void {
    if (s.hosted.size)
      return this.error(conn, 'not-viewer', 'A sender connection cannot join links');
    if (s.viewing) this.leave(conn, s);
    const room = this.rooms.get(slug);
    if (!room) return conn.send({ type: 'refused', reason: 'offline' });
    if (room.viewers.size >= this.opts.maxViewersPerLink)
      return conn.send({ type: 'refused', reason: 'full' });

    const viewerId = randomUUID();
    room.viewers.set(viewerId, conn);
    s.viewing = { slug, viewerId };
    conn.send({ type: 'joined', viewerId });
    room.host.send({ type: 'viewer-joined', slug, viewerId });
  }

  private signalFromHost(
    conn: Conn,
    s: ConnState,
    to: string,
    data: Extract<ClientMessage, { type: 'signal' }>['data'],
  ): void {
    for (const slug of s.hosted) {
      const viewer = this.rooms.get(slug)?.viewers.get(to);
      if (viewer) return viewer.send({ type: 'signal', from: 'host', data });
    }
  }

  private signalFromViewer(
    conn: Conn,
    s: ConnState,
    data: Extract<ClientMessage, { type: 'signal' }>['data'],
  ): void {
    if (!s.viewing) return this.error(conn, 'not-viewer', 'Join a link before signaling');
    const { slug, viewerId } = s.viewing;
    this.rooms.get(slug)?.host.send({ type: 'signal', from: viewerId, slug, data });
  }

  /** Call when a connection closes. */
  disconnect(conn: Conn): void {
    const s = this.conns.get(conn);
    if (!s) return;
    for (const slug of s.hosted) {
      const room = this.rooms.get(slug);
      if (room?.host === conn) this.dropRoom(slug, room);
    }
    if (s.viewing) this.leave(conn, s);
    this.conns.delete(conn);
  }

  private leave(conn: Conn, s: ConnState): void {
    if (!s.viewing) return;
    const { slug, viewerId } = s.viewing;
    s.viewing = null;
    const room = this.rooms.get(slug);
    if (room?.viewers.get(viewerId) === conn) {
      room.viewers.delete(viewerId);
      room.host.send({ type: 'viewer-left', slug, viewerId });
    }
  }

  private dropRoom(slug: string, room: Room): void {
    for (const [, v] of room.viewers) {
      v.send({ type: 'host-left' });
      const vs = this.conns.get(v);
      if (vs) vs.viewing = null;
    }
    this.rooms.delete(slug);
  }

  private error(conn: Conn, code: 'not-host' | 'not-viewer', message: string): void {
    conn.send({ type: 'error', code, message });
  }

  /** Exposed for tests and presence. */
  get stats(): { rooms: number; connections: number } {
    return { rooms: this.rooms.size, connections: this.conns.size };
  }

  static newConnId(): string {
    return randomUUID();
  }
}
