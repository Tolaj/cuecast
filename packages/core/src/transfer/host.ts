import {
  DATA_CHANNEL_LABEL,
  MAX_WAIT_SECONDS,
  transferRequestSchema,
  type HostRefusal,
  type InboxSession,
  type PushSubscriptionJson,
  type TransferMeta,
  type TransferRequest,
} from '@cuecast/protocol';
import { localDescription } from './peer';
import { sendFile } from './sender';
import { SignalingError, type SenderSignaling } from './signaling';

export interface ShareableFile {
  blob: Blob;
  meta: Omit<TransferMeta, 'type' | 'size' | 'offset'>;
}

export interface ShareStatus {
  slug: string;
  /** The server knows this device is serving the link. */
  hosted: boolean;
  /** Viewers currently receiving the file. */
  sending: number;
  /** Completed transfers since this tab started serving the link. */
  delivered: number;
}

export type LinkError = HostRefusal | 'taken-over';

/** How the server reaches us when a viewer arrives. */
export type WakeMode = 'push' | 'poll';

export interface ShareHostOptions {
  signaling: SenderSignaling;
  deviceId: string;
  getRtcConfig: () => Promise<RTCConfiguration>;
  /**
   * Returns a push subscription for the server's VAPID key, or null if push isn't available
   * (blocked notifications, no service worker). With one, this device makes no requests while
   * nobody is watching: the server pushes, and the app calls `wake()`. Without, it long-polls.
   */
  subscribePush?: (vapidKey: string) => Promise<PushSubscriptionJson | null>;
  /** The session expired. Return true after refreshing it so the request is retried. */
  onUnauthenticated?: () => Promise<boolean>;
  onStatus?: (status: ShareStatus) => void;
  onConnectionChange?: (online: boolean) => void;
  onModeChange?: (mode: WakeMode) => void;
  /** The link can't be served from here any more (revoked, expired, deleted...). */
  onLinkError?: (slug: string, error: LinkError) => void;
  /**
   * Someone is waiting on a link this host doesn't know yet, such as the private link another of
   * your devices just made to ask for a video. Load your links, `share` it, then `wake()`.
   */
  onUnknownSlug?: (slug: string) => void;
  PeerConnection?: typeof RTCPeerConnection;
}

interface Entry {
  slug: string;
  load: () => Promise<ShareableFile | null>;
  sending: number;
  delivered: number;
}

const REQUEST_TIMEOUT_MS = 5000;
/** How long the sender waits for a viewer's answer before giving the session up. */
const ANSWER_ROUNDS = 2;
const MAX_BACKOFF_MS = 30_000;
/** Pause before asking again when the inbox only repeats viewers we're already connecting. */
const REPEAT_PAUSE_MS = 1000;
/** How often a host asks the app about the same link it doesn't know. */
const UNKNOWN_EVERY_MS = 2000;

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

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Serves any number of links from this device. The server tells us about viewers either with a
 * Web Push (then `wake()` runs) or through a long-polled inbox; each viewer gets its own
 * RTCPeerConnection and receives the file over a DataChannel. Video never touches the server.
 */
export class ShareHost {
  private entries = new Map<string, Entry>();
  private peers = new Map<string, { pc: RTCPeerConnection; slug: string }>();
  private seen = new Set<string>();
  /** Seen viewers the server may still list as waiting, because we haven't offered yet. */
  private connecting = new Set<string>();
  private running = false;
  private online = false;
  private mode: WakeMode = 'poll';
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  /** Stay reachable with no link served, for the owner's other devices asking for a video. */
  private standing = false;
  private unknownAt = new Map<string, number>();
  private loop: Promise<void> | null = null;
  private generation = 0;

  constructor(private readonly opts: ShareHostOptions) {}

  get slugs(): string[] {
    return [...this.entries.keys()];
  }

  get wakeMode(): WakeMode {
    return this.mode;
  }

  /** Starts serving a link. `load` is called for each viewer so renames and deletions take effect. */
  share(slug: string, load: Entry['load']): void {
    if (this.entries.has(slug)) return;
    this.entries.set(slug, { slug, load, sending: 0, delivered: 0 });
    if (this.running) {
      this.emit(this.entries.get(slug)!);
      void this.wake();
    } else void this.start();
  }

  unshare(slug: string): void {
    if (!this.entries.delete(slug)) return;
    for (const [id, p] of this.peers) if (p.slug === slug) this.closePeer(id);
    if (this.entries.size === 0 && !this.standing) this.stop();
  }

  /**
   * Stay online (and reachable by push or long-poll) even with no link to serve, so the owner's
   * other devices can ask this one for a video. Turning it off with nothing served goes offline.
   */
  setStandby(on: boolean): void {
    this.standing = on;
    if (on && !this.running) void this.start();
    else if (!on && this.running && this.entries.size === 0) this.stop();
  }

  status(slug: string): ShareStatus | null {
    const e = this.entries.get(slug);
    return e ? this.toStatus(e) : null;
  }

  /** Stops serving everything and tells the server this device is gone. */
  stop(): void {
    const wasRunning = this.running;
    this.running = false;
    this.standing = false;
    this.generation++;
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.heartbeat = null;
    for (const id of [...this.peers.keys()]) this.closePeer(id);
    this.entries.clear();
    if (wasRunning) {
      void this.opts.signaling
        .presence({ deviceId: this.opts.deviceId, online: false })
        .catch(() => {});
    }
    this.setOnline(false);
  }

  /** A push said a viewer is waiting (or the app woke up): check the inbox right away. */
  async wake(): Promise<void> {
    if (!this.running) return;
    try {
      const sessions = await this.call(() =>
        this.opts.signaling.inbox(this.opts.deviceId, this.slugs, 0),
      );
      this.handle(sessions);
    } catch {
      // The next push or heartbeat tries again.
    }
  }

  // ---------- Presence and wake-ups ----------

  private async start(): Promise<void> {
    this.running = true;
    const gen = ++this.generation;
    const { signaling, deviceId } = this.opts;
    let backoff = 1000;
    for (;;) {
      if (gen !== this.generation) return;
      try {
        const res = await this.call(() => signaling.presence({ deviceId, online: true }));
        let push: PushSubscriptionJson | null = null;
        if (res.pushKey && this.opts.subscribePush) {
          push = await this.opts.subscribePush(res.pushKey).catch(() => null);
        }
        // Tell the server where to push, or forget an old subscription we no longer have.
        await this.call(() => signaling.presence({ deviceId, online: true, push }));
        if (gen !== this.generation) return;
        this.setMode(push ? 'push' : 'poll');
        this.setOnline(true);
        this.heartbeat = setInterval(() => {
          void this.call(() => signaling.presence({ deviceId, online: true }))
            .then(() => this.setOnline(true))
            .catch(() => this.setOnline(false));
          // Pushes can be lost; this catches any viewer one missed.
          if (this.mode === 'push') void this.wake();
        }, res.heartbeatSeconds * 1000);
        break;
      } catch {
        this.setOnline(false);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      }
    }
    // Viewers who arrived while we were away are already waiting.
    await this.wake();
    if (this.mode === 'poll') this.loop ??= this.pollLoop(gen).finally(() => (this.loop = null));
  }

  /** Fallback without push: one long-poll at a time, each waiting up to 25 s on the server. */
  private async pollLoop(gen: number): Promise<void> {
    let backoff = 1000;
    while (gen === this.generation && this.running && (this.entries.size || this.standing)) {
      try {
        const sessions = await this.call(() =>
          this.opts.signaling.inbox(this.opts.deviceId, this.slugs, MAX_WAIT_SECONDS, [
            ...this.connecting,
          ]),
        );
        this.setOnline(true);
        backoff = 1000;
        // Nothing new, yet it answered at once: never spin on that.
        if (!this.handle(sessions) && sessions.length) await sleep(REPEAT_PAUSE_MS);
      } catch {
        this.setOnline(false);
        await sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      }
    }
  }

  /** Runs a request, refreshing the session once if it expired. */
  private async call<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof SignalingError && err.status === 401 && this.opts.onUnauthenticated) {
        if (await this.opts.onUnauthenticated()) return fn();
      }
      throw err;
    }
  }

  private setOnline(online: boolean): void {
    if (online === this.online) return;
    this.online = online;
    this.opts.onConnectionChange?.(online);
    for (const e of this.entries.values()) this.emit(e);
  }

  private setMode(mode: WakeMode): void {
    this.mode = mode;
    this.opts.onModeChange?.(mode);
  }

  // ---------- Viewers ----------

  /** Starts connecting any new viewers and says how many there were. */
  private handle(sessions: InboxSession[]): number {
    let started = 0;
    for (const s of sessions) {
      // An inbox check can return a session we're already connecting.
      if (this.seen.has(s.id)) continue;
      if (!this.entries.has(s.slug)) {
        // Not ours to serve yet: let the app learn about the link first, and ask again.
        const last = this.unknownAt.get(s.slug) ?? 0;
        if (Date.now() - last > UNKNOWN_EVERY_MS) {
          this.unknownAt.set(s.slug, Date.now());
          this.opts.onUnknownSlug?.(s.slug);
        }
        continue;
      }
      this.seen.add(s.id);
      this.connecting.add(s.id);
      started++;
      void this.connectViewer(s).catch(() => this.closePeer(s.id, true));
    }
    return started;
  }

  /** Drops a link the server won't let us serve and tells the app why. */
  private fail(slug: string, error: LinkError): void {
    if (!this.entries.has(slug)) return;
    this.unshare(slug);
    this.opts.onLinkError?.(slug, error);
  }

  private async connectViewer({ id, slug }: InboxSession): Promise<void> {
    const entry = this.entries.get(slug);
    if (!entry) return;
    const { signaling } = this.opts;
    // Ask every time: the provider caches, and TURN credentials expire.
    const PC = this.opts.PeerConnection ?? RTCPeerConnection;
    const pc = new PC(await this.opts.getRtcConfig());
    this.peers.set(id, { pc, slug });

    const dc = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
    dc.binaryType = 'arraybuffer';
    let finished = false;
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
        finished = true;
        // One view per completed delivery, however many reconnects it took.
        await this.call(() => signaling.delivered(id, file.blob.size)).catch(() => {});
      } catch {
        // The viewer left or the connection dropped. It resumes from where it stopped next time.
      } finally {
        entry.sending--;
        this.emit(entry);
      }
    };
    pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(pc.connectionState)) this.closePeer(id, !finished);
    };

    const offer = await localDescription(pc, 'offer');
    const result = await this.call(() => signaling.offer(id, offer));
    // The server no longer lists it as waiting.
    this.connecting.delete(id);
    if (result === 'gone') return this.closePeer(id);
    if (result !== 'ok') return this.fail(slug, result);

    for (let round = 0; round < ANSWER_ROUNDS; round++) {
      if (!this.peers.has(id)) return;
      const res = await this.call(() => signaling.waitAnswer(id, MAX_WAIT_SECONDS));
      if (res.state === 'answered' && res.answer) {
        await pc.setRemoteDescription(res.answer);
        return;
      }
      if (res.state === 'closed') return this.closePeer(id);
    }
    this.closePeer(id, true);
  }

  private closePeer(id: string, tellServer = false): void {
    const p = this.peers.get(id);
    if (!p) return;
    this.peers.delete(id);
    p.pc.close();
    if (tellServer) void this.opts.signaling.close(id);
  }

  private toStatus(e: Entry): ShareStatus {
    return { slug: e.slug, hosted: this.online, sending: e.sending, delivered: e.delivered };
  }

  private emit(e: Entry): void {
    this.opts.onStatus?.(this.toStatus(e));
  }
}
