import { transferControlSchema, type TransferMeta, type TransferRequest } from '@cuecast/protocol';

export interface ReceivedFile {
  blob: Blob;
  meta: TransferMeta;
  /** False when the byte count doesn't match what the sender announced. */
  complete: boolean;
}

export interface ReceiverEvents {
  /** `resumed` is true when the sender continued from bytes we already had. */
  onMeta?: (meta: TransferMeta, resumed: boolean) => void;
  /** Every binary chunk in order, for progressive playback. Not replayed after a resume. */
  onChunk?: (chunk: ArrayBuffer) => void;
  onProgress?: (received: number, total: number) => void;
  onDone?: (file: ReceivedFile) => void;
  onError?: (error: Error) => void;
}

/**
 * Reassembles a file sent by `sendFile`. Feed it every DataChannel message in order.
 * It survives reconnects: after the channel drops, a new channel can call `resumeRequest()` and the
 * sender continues from where we stopped, as long as it's still the same file.
 */
export class FileReceiver {
  private meta: TransferMeta | null = null;
  private chunks: ArrayBuffer[] = [];
  private received = 0;
  private finished = false;
  /** Bytes the sender skipped thanks to a resume, for diagnostics and tests. */
  resumedFrom = 0;

  constructor(private readonly events: ReceiverEvents = {}) {}

  get bytesReceived(): number {
    return this.received;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  /** First message on every new channel: what we already have. */
  resumeRequest(): TransferRequest {
    if (!this.meta || this.received === 0) return { type: 'request', resumeFrom: 0 };
    return { type: 'request', resumeFrom: this.received, fingerprint: this.meta.fingerprint };
  }

  handle(data: string | ArrayBuffer): void {
    if (this.finished) return;
    if (typeof data !== 'string') {
      if (!this.meta) return this.events.onError?.(new Error('Received data before metadata'));
      this.chunks.push(data);
      this.received += data.byteLength;
      this.events.onChunk?.(data);
      this.events.onProgress?.(this.received, this.meta.size);
      return;
    }

    let parsed;
    try {
      parsed = transferControlSchema.safeParse(JSON.parse(data));
    } catch {
      return this.events.onError?.(new Error('Malformed control message'));
    }
    if (!parsed.success) return this.events.onError?.(new Error('Unknown control message'));

    const msg = parsed.data;
    if (msg.type === 'meta') {
      const resumed =
        msg.offset > 0 &&
        !!this.meta &&
        this.meta.fingerprint === msg.fingerprint &&
        msg.offset === this.received;
      if (!resumed) {
        if (msg.offset !== 0)
          return this.events.onError?.(new Error('Sender resumed at an unexpected offset'));
        // A new or different file: start over.
        this.chunks = [];
        this.received = 0;
      } else {
        this.resumedFrom = msg.offset;
      }
      this.meta = msg;
      this.events.onMeta?.(msg, resumed);
      this.events.onProgress?.(this.received, msg.size);
    } else if (msg.type === 'done') {
      if (!this.meta) return this.events.onError?.(new Error('Received done before metadata'));
      this.finished = true;
      const blob = new Blob(this.chunks, { type: this.meta.mime || 'video/webm' });
      this.chunks = [];
      this.events.onDone?.({ blob, meta: this.meta, complete: blob.size === this.meta.size });
    }
    // `request` is the viewer's own message; a receiver never acts on one.
  }

  reset(): void {
    this.meta = null;
    this.chunks = [];
    this.received = 0;
    this.finished = false;
    this.resumedFrom = 0;
  }
}
