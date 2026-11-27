import {
  parseServerMessage,
  type ClientMessage,
  type JoinRefusal,
  type ServerMessage,
  type TransferMeta,
} from '@cuecast/protocol';
import { createPeer, type Peer } from './peer';
import { FileReceiver, type ReceivedFile } from './receiver';

export type ViewerState =
  | { kind: 'connecting' }
  /** The sender isn't online. We retry automatically. */
  | { kind: 'offline'; retryInMs: number }
  /** The sender went away mid-transfer. We retry automatically. */
  | { kind: 'sender-left'; retryInMs: number }
  | { kind: 'refused'; reason: Exclude<JoinRefusal, 'offline'>; retryInMs: number | null }
  | { kind: 'negotiating' }
  | { kind: 'receiving'; meta: TransferMeta; received: number }
  | { kind: 'ready'; file: ReceivedFile }
  /** The direct connection couldn't be made (strict firewall, no TURN). */
  | { kind: 'failed' };

export interface ViewerOptions {
  wsUrl: string;
  slug: string;
  getRtcConfig: () => Promise<RTCConfiguration>;
  onState: (state: ViewerState) => void;
  retryMs?: number;
  WebSocketImpl?: typeof WebSocket;
  /** Progressive playback hooks. `resumed` means chunks continue a file we already started. */
  onMeta?: (meta: TransferMeta, resumed: boolean) => void;
  onChunk?: (chunk: ArrayBuffer) => void;
}

/** Joins a link, waits for the sender if needed, and receives the file. */
export class ViewerClient {
  private ws: WebSocket | null = null;
  private peer: Peer | null = null;
  private receiver: FileReceiver;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private meta: TransferMeta | null = null;
  private lastProgressAt = 0;
  private generation = 0;

  constructor(private readonly opts: ViewerOptions) {
    this.receiver = new FileReceiver({
      onMeta: (meta, resumed) => {
        this.meta = meta;
        this.opts.onMeta?.(meta, resumed);
        this.opts.onState({ kind: 'receiving', meta, received: this.receiver.bytesReceived });
      },
      onChunk: (chunk) => this.opts.onChunk?.(chunk),
      onProgress: (received, total) => {
        // Throttle UI updates; a 1 GB file is ~16k chunks.
        const now = Date.now();
        if (this.meta && (now - this.lastProgressAt > 100 || received === total)) {
          this.lastProgressAt = now;
          this.opts.onState({ kind: 'receiving', meta: this.meta, received });
        }
      },
      onDone: (file) => {
        this.teardown();
        this.stopped = true;
        this.opts.onState({ kind: 'ready', file });
      },
    });
  }

  /** Bytes the last transfer skipped because we already had them. */
  get resumedFrom(): number {
    return this.receiver.resumedFrom;
  }

  private get retryMs(): number {
    return this.opts.retryMs ?? 5000;
  }

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.teardown();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.clearRetry();
    this.teardown();
    // Keep what we've received: the sender resumes from there if it's the same file.
    this.opts.onState({ kind: 'connecting' });

    const gen = ++this.generation;
    const config = await this.opts.getRtcConfig();
    // stop() or a newer connect() may have run while we waited; joining now would add a ghost viewer.
    if (this.stopped || gen !== this.generation) return;
    const WS = this.opts.WebSocketImpl ?? WebSocket;
    const ws = new WS(this.opts.wsUrl);
    this.ws = ws;

    ws.onopen = () => this.send({ type: 'join', slug: this.opts.slug });
    ws.onmessage = (ev) => {
      const parsed = parseServerMessage(String(ev.data));
      if (parsed.ok) void this.onMessage(parsed.value, config);
    };
    ws.onclose = () => {
      if (this.ws !== ws || this.stopped || this.receiver.isFinished) return;
      // Lost the signaling server itself. Treat it like the sender going away.
      if (!this.peer || this.peer.pc.connectionState !== 'connected') this.retry('sender-left');
    };
  }

  private async onMessage(msg: ServerMessage, config: RTCConfiguration): Promise<void> {
    switch (msg.type) {
      case 'refused':
        if (msg.reason === 'offline') this.retry('offline');
        else {
          // A full link frees up as viewers finish, so it's worth retrying. The rest are final.
          const retryInMs = msg.reason === 'full' ? this.retryMs * 2 : null;
          this.opts.onState({ kind: 'refused', reason: msg.reason, retryInMs });
          this.teardown();
          if (retryInMs) this.retryTimer = setTimeout(() => void this.connect(), retryInMs);
        }
        break;
      case 'joined': {
        this.opts.onState({ kind: 'negotiating' });
        const peer = createPeer(config, (data) => this.send({ type: 'signal', data }));
        this.peer = peer;
        peer.pc.ondatachannel = (e) => {
          const dc = e.channel;
          dc.binaryType = 'arraybuffer';
          dc.onmessage = (m) => this.receiver.handle(m.data as string | ArrayBuffer);
          // The viewer speaks first: how many bytes it already has (0 for a fresh download).
          const ask = () => dc.send(JSON.stringify(this.receiver.resumeRequest()));
          if (dc.readyState === 'open') ask();
          else dc.onopen = ask;
        };
        peer.pc.onconnectionstatechange = () => {
          if (peer.pc.connectionState === 'failed' && !this.receiver.isFinished) {
            this.teardown();
            this.opts.onState({ kind: 'failed' });
          }
        };
        break;
      }
      case 'signal':
        await this.peer?.handle(msg.data).catch(() => {});
        break;
      case 'host-left':
        if (!this.receiver.isFinished) this.retry('sender-left');
        break;
      case 'revoked':
        // The owner revoked the link mid-transfer. Final: don't retry.
        if (!this.receiver.isFinished) {
          this.teardown();
          this.stopped = true;
          this.opts.onState({ kind: 'refused', reason: 'revoked', retryInMs: null });
        }
        break;
      default:
        break;
    }
  }

  private retry(kind: 'offline' | 'sender-left'): void {
    this.teardown();
    this.opts.onState({ kind, retryInMs: this.retryMs });
    this.clearRetry();
    this.retryTimer = setTimeout(() => void this.connect(), this.retryMs);
  }

  private send(msg: ClientMessage): void {
    if (this.ws?.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private teardown(): void {
    this.peer?.pc.close();
    this.peer = null;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onmessage = null;
      ws.onclose = null;
      ws.close();
    }
  }
}
