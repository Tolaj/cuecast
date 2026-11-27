import {
  DATA_CHANNEL_LABEL,
  parseServerMessage,
  type ClientMessage,
  type ServerMessage,
  type TransferMeta,
} from '@cuecast/protocol';
import { createPeer, type Peer } from './peer';
import { sendFile } from './sender';

export interface ShareableFile {
  blob: Blob;
  meta: Omit<TransferMeta, 'type' | 'size'>;
}

export interface ShareStatus {
  recordingId: string;
  slug: string | null;
  /** Viewers currently receiving the file. */
  sending: number;
  /** Completed transfers since this link started hosting. */
  delivered: number;
}

export interface ShareHostOptions {
  wsUrl: string;
  getRtcConfig: () => Promise<RTCConfiguration>;
  onStatus?: (status: ShareStatus) => void;
  onConnectionChange?: (online: boolean) => void;
  /** Fatal per-link problems, e.g. another tab took over the link. */
  onLinkError?: (recordingId: string, error: 'taken-over') => void;
  WebSocketImpl?: typeof WebSocket;
}

interface Entry {
  recordingId: string;
  secret: string;
  slug: string | null;
  load: () => Promise<ShareableFile | null>;
  sending: number;
  delivered: number;
}

interface ViewerPeer extends Peer {
  slug: string;
}

const MAX_BACKOFF_MS = 15_000;

/**
 * Keeps one WebSocket to the signaling server and serves any number of links over it.
 * Each viewer gets its own RTCPeerConnection and receives the file over a DataChannel.
 */
export class ShareHost {
  private ws: WebSocket | null = null;
  private entries = new Map<string, Entry>(); // recordingId -> entry
  private peers = new Map<string, ViewerPeer>(); // viewerId -> peer
  private pendingHosts: string[][] = []; // secrets awaiting a `hosted` reply, in send order
  private stopped = false;
  private backoff = 1000;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private rtcConfig: RTCConfiguration | null = null;

  constructor(private readonly opts: ShareHostOptions) {}

  get online(): boolean {
    return this.ws?.readyState === 1;
  }

  /** Starts serving a recording. Resolves once the server confirms its slug. */
  share(recordingId: string, secret: string, load: Entry['load']): void {
    if (this.entries.has(recordingId)) return;
    this.entries.set(recordingId, {
      recordingId,
      secret,
      slug: null,
      load,
      sending: 0,
      delivered: 0,
    });
    this.stopped = false;
    if (this.online) this.sendHost([secret]);
    else this.connect();
  }

  unshare(recordingId: string): void {
    const entry = this.entries.get(recordingId);
    if (!entry) return;
    this.entries.delete(recordingId);
    if (entry.slug) {
      for (const [id, p] of this.peers) if (p.slug === entry.slug) this.closePeer(id);
      this.send({ type: 'unhost', slugs: [entry.slug] });
    }
    if (this.entries.size === 0) this.stop();
  }

  status(recordingId: string): ShareStatus | null {
    const e = this.entries.get(recordingId);
    return e ? this.toStatus(e) : null;
  }

  get sharedIds(): string[] {
    return [...this.entries.keys()];
  }

  stop(): void {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.ws?.close();
    this.ws = null;
    this.entries.clear();
  }

  // ---------- Connection ----------

  private connect(): void {
    if (this.ws && this.ws.readyState <= 1) return;
    const WS = this.opts.WebSocketImpl ?? WebSocket;
    const ws = new WS(this.opts.wsUrl);
    this.ws = ws;

    ws.onopen = () => {
      this.backoff = 1000;
      this.pendingHosts = [];
      this.opts.onConnectionChange?.(true);
      const secrets = [...this.entries.values()].map((e) => e.secret);
      if (secrets.length) this.sendHost(secrets);
    };
    ws.onmessage = (ev) => {
      const parsed = parseServerMessage(String(ev.data));
      if (parsed.ok) void this.onMessage(parsed.value);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const id of [...this.peers.keys()]) this.closePeer(id);
      for (const e of this.entries.values()) e.slug = null;
      this.opts.onConnectionChange?.(false);
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.entries.size === 0) return;
    this.reconnectTimer = setTimeout(() => this.connect(), this.backoff);
    this.backoff = Math.min(this.backoff * 2, MAX_BACKOFF_MS);
  }

  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  private sendHost(secrets: string[]): void {
    this.pendingHosts.push(secrets);
    this.send({ type: 'host', secrets });
  }

  private entryBySlug(slug: string): Entry | undefined {
    for (const e of this.entries.values()) if (e.slug === slug) return e;
    return undefined;
  }

  // ---------- Messages ----------

  private async onMessage(msg: ServerMessage): Promise<void> {
    switch (msg.type) {
      case 'hosted': {
        // The server answers each `host` in order with slugs in the same order as the secrets.
        const secrets = this.pendingHosts.shift() ?? [];
        secrets.forEach((secret, i) => {
          const entry = [...this.entries.values()].find((e) => e.secret === secret);
          const slug = msg.slugs[i];
          if (entry && slug) {
            entry.slug = slug;
            this.emit(entry);
          }
        });
        break;
      }
      case 'taken-over': {
        const entry = this.entryBySlug(msg.slug);
        if (entry) {
          this.entries.delete(entry.recordingId);
          this.opts.onLinkError?.(entry.recordingId, 'taken-over');
        }
        break;
      }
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
    const entry = this.entryBySlug(slug);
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
      const file = await entry.load();
      if (!file) {
        dc.close();
        return;
      }
      entry.sending++;
      this.emit(entry);
      try {
        const bytes = await sendFile(dc, file.blob, file.meta);
        entry.delivered++;
        this.send({ type: 'delivered', slug, viewerId, bytes });
      } catch {
        // The viewer left or the connection dropped. They'll retry from the start.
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
    return { recordingId: e.recordingId, slug: e.slug, sending: e.sending, delivered: e.delivered };
  }

  private emit(e: Entry): void {
    this.opts.onStatus?.(this.toStatus(e));
  }
}
