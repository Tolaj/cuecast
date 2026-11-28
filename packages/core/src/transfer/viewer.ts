import { MAX_WAIT_SECONDS, type JoinRefusal, type Sdp, type TransferMeta } from '@cuecast/protocol';
import { localDescription } from './peer';
import { FileReceiver, type ReceivedFile } from './receiver';
import type { ViewerSignaling } from './signaling';

export type ViewerState =
  | { kind: 'connecting' }
  /** The sender's browser isn't open. We keep waiting; `retryInMs` is null once we give up. */
  | { kind: 'offline'; retryInMs: number | null }
  /** The sender went away mid-transfer. We retry automatically. */
  | { kind: 'sender-left'; retryInMs: number }
  | { kind: 'refused'; reason: JoinRefusal; retryInMs: number | null }
  | { kind: 'negotiating' }
  | { kind: 'receiving'; meta: TransferMeta; received: number }
  | { kind: 'ready'; file: ReceivedFile }
  /** The direct connection couldn't be made (strict firewall, no TURN). */
  | { kind: 'failed' };

export interface ViewerOptions {
  signaling: ViewerSignaling;
  slug: string;
  getRtcConfig: () => Promise<RTCConfiguration>;
  onState: (state: ViewerState) => void;
  /** Delay before reconnecting after the sender drops. Doubles up to a minute. */
  retryMs?: number;
  /** Show "offline" if no offer arrives within this long. */
  offlineAfterMs?: number;
  /** Stop waiting for an offline sender after this long. */
  giveUpAfterMs?: number;
  PeerConnection?: typeof RTCPeerConnection;
  /** Progressive playback hooks. `resumed` means chunks continue a file we already started. */
  onMeta?: (meta: TransferMeta, resumed: boolean) => void;
  onChunk?: (chunk: ArrayBuffer) => void;
}

/** Joins a link, waits for the sender if needed, and receives the file. */
export class ViewerClient {
  private pc: RTCPeerConnection | null = null;
  private session: { id: string; key: string } | null = null;
  private receiver: FileReceiver;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private meta: TransferMeta | null = null;
  private lastProgressAt = 0;
  private generation = 0;
  private failures = 0;

  constructor(private readonly opts: ViewerOptions) {
    this.receiver = new FileReceiver({
      onMeta: (meta, resumed) => {
        this.meta = meta;
        this.failures = 0;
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

  start(): void {
    this.stopped = false;
    void this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.generation++;
    this.clearRetry();
    this.teardown();
  }

  private live(gen: number): boolean {
    return !this.stopped && gen === this.generation;
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.clearRetry();
    this.teardown();
    // Keep what we've received: the sender resumes from there if it's the same file.
    this.opts.onState({ kind: 'connecting' });
    const gen = ++this.generation;
    const { signaling } = this.opts;

    try {
      const config = await this.opts.getRtcConfig();
      // stop() or a newer connect() may have run while we waited; joining now would add a ghost viewer.
      if (!this.live(gen)) return;
      const joined = await signaling.join(this.opts.slug);
      if (!this.live(gen)) return;
      if (!joined.ok) return this.refused(joined.reason);
      this.session = { id: joined.sessionId, key: joined.key };

      const offer = await this.waitForOffer(gen, joined.senderOnline);
      if (!offer || !this.live(gen)) return;
      await this.answer(gen, offer, config);
    } catch {
      if (this.live(gen)) this.retry('sender-left');
    }
  }

  /** Long-polls for the sender's offer. Returns null after handling a refusal, retry or timeout. */
  private async waitForOffer(gen: number, senderOnline: boolean): Promise<Sdp | null> {
    const { signaling } = this.opts;
    const session = this.session!;
    const started = Date.now();
    const offlineAfter = this.opts.offlineAfterMs ?? (senderOnline ? 12_000 : 0);
    const giveUpAfter = this.opts.giveUpAfterMs ?? 10 * 60_000;
    let shownOffline = false;
    for (;;) {
      if (!shownOffline && Date.now() - started >= offlineAfter) {
        shownOffline = true;
        this.opts.onState({ kind: 'offline', retryInMs: MAX_WAIT_SECONDS * 1000 });
      }
      const wait = shownOffline ? MAX_WAIT_SECONDS : Math.max(1, Math.ceil(offlineAfter / 1000));
      const res = await signaling.waitOffer(session.id, session.key, wait);
      if (!this.live(gen)) return null;
      if (!res) {
        // The session vanished (the owner deleted their account). Joining again says why.
        this.retry('sender-left');
        return null;
      }
      if (res.state === 'offered' && res.offer) return res.offer;
      if (res.state === 'closed') {
        if (res.reason) this.refused(res.reason);
        else this.retry('sender-left');
        return null;
      }
      if (Date.now() - started > giveUpAfter) {
        signaling.leave(session.id, session.key);
        this.session = null;
        this.opts.onState({ kind: 'offline', retryInMs: null });
        return null;
      }
    }
  }

  private async answer(gen: number, offer: Sdp, config: RTCConfiguration): Promise<void> {
    this.opts.onState({ kind: 'negotiating' });
    const PC = this.opts.PeerConnection ?? RTCPeerConnection;
    const pc = new PC(config);
    this.pc = pc;
    pc.ondatachannel = (e) => {
      const dc = e.channel;
      dc.binaryType = 'arraybuffer';
      dc.onmessage = (m) => this.receiver.handle(m.data as string | ArrayBuffer);
      // The viewer speaks first: how many bytes it already has (0 for a fresh download).
      const ask = () => dc.send(JSON.stringify(this.receiver.resumeRequest()));
      if (dc.readyState === 'open') ask();
      else dc.onopen = ask;
      dc.onclose = () => {
        if (this.pc === pc && !this.receiver.isFinished && !this.stopped) this.retry('sender-left');
      };
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc || this.receiver.isFinished) return;
      if (pc.connectionState === 'failed') {
        // Never connected: a firewall in the way. Connected before: the sender went away.
        if (this.meta) this.retry('sender-left');
        else {
          this.teardown();
          this.opts.onState({ kind: 'failed' });
        }
      }
    };
    await pc.setRemoteDescription(offer);
    const answer = await localDescription(pc, 'answer');
    if (!this.live(gen) || !this.session) return;
    await this.opts.signaling.answer(this.session.id, this.session.key, answer);
  }

  private refused(reason: JoinRefusal): void {
    this.teardown();
    // A full link frees up as viewers finish, so it's worth retrying. The rest are final.
    const retryInMs = reason === 'full' ? this.backoff() : null;
    this.opts.onState({ kind: 'refused', reason, retryInMs });
    if (retryInMs) this.retryTimer = setTimeout(() => void this.connect(), retryInMs);
    else this.stopped = true;
  }

  /** Each retry wakes the sender with a push, so back off instead of hammering. */
  private backoff(): number {
    const ms = Math.min((this.opts.retryMs ?? 5000) * 2 ** this.failures, 60_000);
    this.failures++;
    return ms;
  }

  private retry(kind: 'sender-left'): void {
    this.teardown();
    const retryInMs = this.backoff();
    this.opts.onState({ kind, retryInMs });
    this.clearRetry();
    this.retryTimer = setTimeout(() => void this.connect(), retryInMs);
  }

  private clearRetry(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private teardown(): void {
    const pc = this.pc;
    this.pc = null;
    pc?.close();
    if (this.session && !this.receiver.isFinished) {
      this.opts.signaling.leave(this.session.id, this.session.key);
    }
    this.session = null;
  }
}
