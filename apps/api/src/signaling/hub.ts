import { randomUUID } from 'node:crypto';
import type { ClientMessage, HostRefusal, JoinRefusal, ServerMessage } from '@cuecast/protocol';

/** The slice of a WebSocket the hub needs. Keeps the room logic testable without sockets. */
export interface Conn {
  readonly id: string;
  /** Set from the access cookie on upgrade, or by an `auth` message (extension). */
  userId: string | null;
  /** Viewer's country from a CDN header, if any. Never the IP. */
  readonly countryCode?: string | undefined;
  send(msg: ServerMessage): void;
}

/** Database-backed checks, injected so the hub stays pure. */
export interface LinkAccess {
  authenticate(token: string): Promise<string | null>;
  checkHost(
    userId: string,
    slugs: string[],
  ): Promise<{ slug: string; reason: HostRefusal | null }[]>;
  checkJoin(slug: string): Promise<Exclude<JoinRefusal, 'offline' | 'full'> | 'ok'>;
  delivered(slug: string, bytes: number, countryCode: string | undefined): Promise<void>;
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
  access: LinkAccess;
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

  /** Callers must serialize calls per connection (the ws layer chains them). */
  async handle(conn: Conn, msg: ClientMessage): Promise<void> {
    const s = this.state(conn);
    switch (msg.type) {
      case 'auth': {
        const userId = await this.opts.access.authenticate(msg.token);
        if (!userId) return this.error(conn, 'unauthenticated', 'Sign in again');
        conn.userId = userId;
        return conn.send({ type: 'authed', userId });
      }
      case 'host':
        return this.host(conn, s, msg.slugs);
      case 'unhost':
        return this.unhost(conn, s, msg.slugs);
      case 'join':
        return this.join(conn, s, msg.slug);
      case 'signal':
        return 'to' in msg
          ? this.signalFromHost(s, msg.to, msg.data)
          : this.signalFromViewer(conn, s, msg.data);
      case 'delivered': {
        const room = this.rooms.get(msg.slug);
        if (room?.host !== conn) return;
        // Country belongs to the viewer who received the file, not the sender.
        const viewer = room.viewers.get(msg.viewerId);
        await this.opts.access.delivered(msg.slug, msg.bytes, viewer?.countryCode);
        return;
      }
    }
  }

  private async host(conn: Conn, s: ConnState, slugs: string[]): Promise<void> {
    if (!conn.userId) return this.error(conn, 'unauthenticated', 'Sign in to share links');
    if (s.viewing) return this.error(conn, 'not-host', 'A viewer connection cannot host links');

    const checks = await this.opts.access.checkHost(conn.userId, [...new Set(slugs)]);
    const hosted: string[] = [];
    const rejected: { slug: string; reason: HostRefusal }[] = [];
    for (const { slug, reason } of checks) {
      if (reason) {
        rejected.push({ slug, reason });
        continue;
      }
      const existing = this.rooms.get(slug);
      if (existing && existing.host !== conn) {
        // Same owner on another tab or device. Newest wins so a reload never strands a link.
        existing.host.send({ type: 'taken-over', slug });
        this.conns.get(existing.host)?.hosted.delete(slug);
        this.dropRoom(slug, existing, { type: 'host-left' });
      }
      if (!existing || existing.host !== conn)
        this.rooms.set(slug, { host: conn, viewers: new Map() });
      s.hosted.add(slug);
      hosted.push(slug);
    }
    conn.send({ type: 'hosted', slugs: hosted, rejected });
  }

  private unhost(conn: Conn, s: ConnState, slugs: string[]): void {
    const removed: string[] = [];
    for (const slug of slugs) {
      const room = this.rooms.get(slug);
      if (room?.host !== conn) continue;
      this.dropRoom(slug, room, { type: 'host-left' });
      s.hosted.delete(slug);
      removed.push(slug);
    }
    conn.send({ type: 'unhosted', slugs: removed });
  }

  private async join(conn: Conn, s: ConnState, slug: string): Promise<void> {
    if (s.hosted.size)
      return this.error(conn, 'not-viewer', 'A sender connection cannot join links');
    if (s.viewing) this.leave(conn, s);

    const status = await this.opts.access.checkJoin(slug);
    if (status !== 'ok') return conn.send({ type: 'refused', reason: status });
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

  /**
   * The owner revoked, expired or deleted a link: stop hosting it now and tell anyone watching.
   * Viewers mid-transfer lose the connection; that's the point of revoking.
   */
  closeLink(slug: string, reason: 'revoked' | 'expired' | 'not-found'): void {
    const room = this.rooms.get(slug);
    if (!room) return;
    room.host.send({ type: 'unhosted', slugs: [slug] });
    this.conns.get(room.host)?.hosted.delete(slug);
    this.dropRoom(
      slug,
      room,
      reason === 'revoked' ? { type: 'revoked' } : { type: 'refused', reason },
    );
  }

  /** Call when a connection closes. */
  disconnect(conn: Conn): void {
    const s = this.conns.get(conn);
    if (!s) return;
    for (const slug of s.hosted) {
      const room = this.rooms.get(slug);
      if (room?.host === conn) this.dropRoom(slug, room, { type: 'host-left' });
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

  private dropRoom(slug: string, room: Room, notice: ServerMessage): void {
    for (const [, v] of room.viewers) {
      v.send(notice);
      const vs = this.conns.get(v);
      if (vs) vs.viewing = null;
    }
    this.rooms.delete(slug);
  }

  private error(
    conn: Conn,
    code: 'unauthenticated' | 'not-host' | 'not-viewer',
    message: string,
  ): void {
    conn.send({ type: 'error', code, message });
  }

  get stats(): { rooms: number; connections: number } {
    return { rooms: this.rooms.size, connections: this.conns.size };
  }

  static newConnId(): string {
    return randomUUID();
  }
}
