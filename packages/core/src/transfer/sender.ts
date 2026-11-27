import {
  TRANSFER_CHUNK,
  TRANSFER_HIGH_WATER,
  TRANSFER_LOW_WATER,
  TRANSFER_READ_SIZE,
  type TransferMeta,
} from '@cuecast/protocol';

/** The slice of RTCDataChannel the sender needs, so tests can use a simulated channel. */
export interface SendChannel {
  readonly readyState: RTCDataChannelState;
  readonly bufferedAmount: number;
  bufferedAmountLowThreshold: number;
  send(data: string | ArrayBuffer): void;
  addEventListener(type: 'bufferedamountlow' | 'close', listener: () => void): void;
  removeEventListener(type: 'bufferedamountlow' | 'close', listener: () => void): void;
}

export interface SendOptions {
  chunkSize?: number;
  readSize?: number;
  highWater?: number;
  lowWater?: number;
  onProgress?: (sentBytes: number) => void;
  /** Start from this byte (resume). Clamped to the file size. */
  offset?: number;
}

export class ChannelClosedError extends Error {
  constructor() {
    super('Data channel closed');
    this.name = 'ChannelClosedError';
  }
}

function waitForDrain(dc: SendChannel): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      dc.removeEventListener('bufferedamountlow', onLow);
      dc.removeEventListener('close', onClose);
    };
    const onLow = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(new ChannelClosedError());
    };
    dc.addEventListener('bufferedamountlow', onLow);
    dc.addEventListener('close', onClose);
  });
}

/**
 * Sends `meta`, then the blob (from `opts.offset`) as binary chunks, then `done`. Returns bytes sent.
 * Reads the blob 1 MB at a time and pauses when the channel buffer passes the high-water mark,
 * so a multi-GB file never sits in memory or overflows the SCTP send buffer.
 */
export async function sendFile(
  dc: SendChannel,
  blob: Blob,
  meta: Omit<TransferMeta, 'type' | 'size' | 'offset'>,
  opts: SendOptions = {},
): Promise<number> {
  const chunkSize = opts.chunkSize ?? TRANSFER_CHUNK;
  const readSize = opts.readSize ?? TRANSFER_READ_SIZE;
  const highWater = opts.highWater ?? TRANSFER_HIGH_WATER;
  dc.bufferedAmountLowThreshold = opts.lowWater ?? TRANSFER_LOW_WATER;

  const start = Math.min(Math.max(0, opts.offset ?? 0), blob.size);
  const header: TransferMeta = { type: 'meta', ...meta, size: blob.size, offset: start };
  dc.send(JSON.stringify(header));

  let sent = 0;
  for (let offset = start; offset < blob.size; offset += readSize) {
    const buf = await blob.slice(offset, offset + readSize).arrayBuffer();
    for (let i = 0; i < buf.byteLength; i += chunkSize) {
      if (dc.readyState !== 'open') throw new ChannelClosedError();
      if (dc.bufferedAmount > highWater) await waitForDrain(dc);
      const chunk = buf.slice(i, i + chunkSize);
      dc.send(chunk);
      sent += chunk.byteLength;
    }
    opts.onProgress?.(sent);
  }
  dc.send(JSON.stringify({ type: 'done' }));
  return sent;
}
