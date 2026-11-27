import {
  DATA_CHANNEL_LABEL,
  parseServerMessage,
  type ClientMessage,
  type HostRefusal,
  type ServerMessage,
  transferRequestSchema,
  type TransferMeta,
  type TransferRequest,
} from '@cuecast/protocol';
import { createPeer, type Peer } from './peer';
import { sendFile } from './sender';

export interface ShareableFile {
  blob: Blob;
  meta: Omit<TransferMeta, 'type' | 'size' | 'offset'>;
}

export interface ShareStatus {
  slug: string;
  /** The server confirmed this connection hosts the link. */
  hosted: boolean;
  /** Viewers currently receiving the file. */
  sending: number;
  /** Completed transfers since this tab started hosting the link. */
  delivered: number;
}

export type LinkError = HostRefusal | 'taken-over';

export interface ShareHostOptions {
  wsUrl: string;
  getRtcConfig: () => Promise<RTCConfiguration>;
  /**
   * For clients without cookies (the extension): returns a bearer token sent as an `auth` message.
   * Web clients omit it and are authenticated by the access cookie on the upgrade.
   */
  getAuthToken?: () => Promise<string | null>;
  /** Called when the server says we're not signed in. Return true after refreshing the session to reconnect. */
  onUnauthenticated?: () => Promise<boolean>;
  onStatus?: (status: ShareStatus) => void;
  onConnectionChange?: (online: boolean) => void;
  /** The link can't be hosted from here any more (revoked, expired, another tab took over...). */
  onLinkError?: (slug: string, error: LinkError) => void;
  WebSocketImpl?: typeof WebSocket;
}

interface Entry {
  slug: string;
  load: () => Promise<ShareableFile | null>;
  hosted: boolean;
  sending: number;
  delivered: number;
}

interface ViewerPeer extends Peer {
  slug: string;
}

const MAX_BACKOFF_MS = 15_000;
const REQUEST_TIMEOUT_MS = 5000;

/** Waits for the viewer's `request`. Older or silent viewers get a fresh transfer from byte 0. */
function waitForRequest(dc: RTCDataChannel): Promise<TransferRequest> {
  return new Promise((resolve) => {
    const fallback: TransferRequest = { type: 'request', resumeFrom: 0 };
    const timer = setTimeout(() => done(fallback), REQUEST_TIMEOUT_MS);
    const done = (r: TransferRequest) => {
      clearTimeout(timer);
      dc.removeEventListener('message', onMessage);
      resolve(r);
    };
    const onMessage = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return;
      try {
        const parsed = transferRequestSchema.safeParse(JSON.parse(e.data));
        done(parsed.success ? parsed.data : fallback);
      } catch {
        done(fallback);
      }
    };
    dc.addEventListener('message', onMessage);
  });
}

/**
 * Keeps one WebSocket to the signaling server and serves any number of links over it.
 * Each viewer gets its own RTCPeerConnection and receives the file over a DataChannel.
 */
export class ShareHost {
  private ws: WebSocket | null = null;
  private entries = new Map<string, Entry>(); // slug -> entry
  private peers = new Map<string, ViewerPeer>(); // viewerId -> peer
  private stopped = false;
  private backoff = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private rtcConfig: RTCConfiguration | null = null;

  constructor(private readonly opts: ShareHostOptions) {}

  get online(): boolean {
    return this.ws?.readyState === 1;
  }

  get slugs(): string[] {
    return [...this.entries.keys()];
  }

  /** Starts serving a link. `load` is called for each viewer so renames and deletions take effect. */
  share(slug: string, load: Entry['load']): void {
    if (this.entries.has(slug)) return;
    this.entries.set(slug, { slug, load, hosted: false, sending: 0, delivered: 0 });
    this.stopped = false;
    if (this.online) this.send({ type: 'host', slugs: [slug] });
    else this.connect();
  }

  unshare(slug: string): void {
    const entry = this.entries.get(slug);
    if (!entry) return;
    this.entries.delete(slug);
    for (const [id, p] of this.peers) if (p.slug === slug) this.closePeer(id);
    if (entry.hosted) this.send({ type: 'unhost', slugs: [slug] });
    if (this.entries.size === 0) this.stop();
  }

  status(slug: string): ShareStatus | null {
    const e = this.entries.get(slug);
    return e ? this.toStatus(e) : null;
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    const ws = this.ws;
    this.ws = null;
    ws?.close();
    this.entries.clear();
  }

  // ---------- Connection ----------

  private connect(): void {
    if (this.ws && this.ws.readyState <= 1) return;
    const WS = this.opts.WebSocketImpl ?? WebSocket;
    const ws = new WS(this.opts.wsUrl);
    this.ws = ws;

    ws.onopen = async () => {
      this.backoff = 1000;
      const token = await this.opts.getAuthToken?.();
      if (token) this.send({ type: 'auth', token });
      this.opts.onConnectionChange?.(true);
      const slugs = [...this.entries.keys()];
      if (slugs.length) this.send({ type: 'host', slugs });
    };
    ws.onmessage = (ev) => {
      const parsed = parseServerMessage(String(ev.data));
      if (parsed.ok) void this.onMessage(parsed.value);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const id of [...this.peers.keys()]) this.closePeer(id);
      for (const e of this.entries.values()) {
        e.hosted = false;
        this.emit(e);
      }
      this.opts.onConnectionChange?.(false);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(delay = this.backoff): void {
    if (this.stopped || this.entries.size === 0) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => this.connect(), delay);
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
  }

  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  /** Drops a link the server won't let us host and tells the app why. */
  private fail(slug: string, error: LinkError): void {
    if (!this.entries.has(slug)) return;
    for (const [id, p] of this.peers) if (p.slug === slug) this.closePeer(id);
    this.entries.delete(slug);
    this.opts.onLinkError?.(slug, error);
  }

  // ---------- Messages ----------

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'hosted':
        for (const slug of msg.slugs) {
          const e = this.entries.get(slug);
          if (e) {
            e.hosted = true;
            this.emit(e);
          }
        }
        for (const { slug, reason } of msg.rejected) this.fail(slug, reason);
        break;
      case 'unhosted':
        // Server-initiated (the owner revoked, expired or deleted the link elsewhere).
        for (const slug of msg.slugs)
          if (this.entries.get(slug)?.hosted) this.fail(slug, 'revoked');
        break;
      case 'taken-over':
        this.fail(msg.slug, 'taken-over');
        break;
      case 'error':
        if (msg.code === 'unauthenticated') {
          // Access token expired: refresh, then reconnect so the new cookie or token is used.
          const ok = (await this.opts.onUnauthenticated?.()) ?? false;
          const ws = this.ws;
          this.ws = null;
          ws?.close();
          if (ok) this.scheduleReconnect(0);
        }
        break;
      case 'viewer-joined':
        await this.connectViewer(msg.slug, msg.viewerId);
        break;
      case 'viewer-left':
        this.closePeer(msg.viewerId);
        break;
      case 'signal':
        await this.peers
          .get(msg.from)
          ?.handle(msg.data)
          .catch(() => {});
        break;
      default:
        break;
    }
  }

  private async connectViewer(slug: string, viewerId: string): Promise<void> {
    const entry = this.entries.get(slug);
    if (!entry) return;
    this.rtcConfig ??= await this.opts.getRtcConfig();
    const peer = createPeer(this.rtcConfig, (data) =>
      this.send({ type: 'signal', to: viewerId, data }),
    );
    const viewerPeer: ViewerPeer = Object.assign(peer, { slug });
    this.peers.set(viewerId, viewerPeer);

    const dc = peer.pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
    dc.binaryType = 'arraybuffer';
    dc.onopen = async () => {
      // The viewer speaks first, saying how much it already has.
      const request = await waitForRequest(dc);
      const file = await entry.load();
      if (!file) {
        dc.close();
        return;
      }
      const offset =
        request.fingerprint && request.fingerprint === file.meta.fingerprint
          ? request.resumeFrom
          : 0;
      entry.sending++;
      this.emit(entry);
      try {
        await sendFile(dc, file.blob, file.meta, { offset });
        entry.delivered++;
        // One view per completed delivery, however many reconnects it took.
        this.send({ type: 'delivered', slug, viewerId, bytes: file.blob.size });
      } catch {
        // The viewer left or the connection dropped. It resumes from where it stopped next time.
      } finally {
        entry.sending--;
        this.emit(entry);
      }
    };
    peer.pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(peer.pc.connectionState)) this.closePeer(viewerId);
    };

    await peer.pc.setLocalDescription(await peer.pc.createOffer());
    const local = peer.pc.localDescription;
    if (local)
      this.send({
        type: 'signal',
        to: viewerId,
        data: { sdp: { type: local.type, sdp: local.sdp } },
      });
  }

  private closePeer(viewerId: string): void {
    const p = this.peers.get(viewerId);
    if (!p) return;
    this.peers.delete(viewerId);
    p.pc.close();
  }

  private toStatus(e: Entry): ShareStatus {
    return { slug: e.slug, hosted: e.hosted, sending: e.sending, delivered: e.delivered };
  }

  private emit(e: Entry): void {
    this.opts.onStatus?.(this.toStatus(e));
  }
}
