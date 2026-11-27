import { transferControlSchema, type TransferMeta } from '@cuecast/protocol';

export interface ReceivedFile {
  blob: Blob;
  meta: TransferMeta;
  /** False when the byte count doesn't match what the sender announced. */
  complete: boolean;
}

export interface ReceiverEvents {
  onMeta?: (meta: TransferMeta) => void;
  onProgress?: (received: number, total: number) => void;
  onDone?: (file: ReceivedFile) => void;
  onError?: (error: Error) => void;
}

/** Reassembles a file sent by `sendFile`. Feed it every DataChannel message in order. */
export class FileReceiver {
  private meta: TransferMeta | null = null;
  private chunks: ArrayBuffer[] = [];
  private received = 0;
  private finished = false;

  constructor(private readonly events: ReceiverEvents = {}) {}

  get bytesReceived(): number {
    return this.received;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  handle(data: string | ArrayBuffer): void {
    if (this.finished) return;
    if (typeof data !== 'string') {
      if (!this.meta) return this.events.onError?.(new Error('Received data before metadata'));
      this.chunks.push(data);
      this.received += data.byteLength;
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
      // A fresh meta restarts the transfer, e.g. after the sender reconnects.
      this.meta = msg;
      this.chunks = [];
      this.received = 0;
      this.events.onMeta?.(msg);
      this.events.onProgress?.(0, msg.size);
    } else if (msg.type === 'done') {
      if (!this.meta) return this.events.onError?.(new Error('Received done before metadata'));
      this.finished = true;
      const blob = new Blob(this.chunks, { type: this.meta.mime || 'video/webm' });
      this.chunks = [];
      this.events.onDone?.({ blob, meta: this.meta, complete: blob.size === this.meta.size });
    }
  }

  reset(): void {
    this.meta = null;
    this.chunks = [];
    this.received = 0;
    this.finished = false;
  }
}
