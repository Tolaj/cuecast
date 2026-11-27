import { describe, expect, it, vi } from 'vitest';
import { FileReceiver, type ReceivedFile } from './receiver';
import { ChannelClosedError, sendFile, type SendChannel } from './sender';

/**
 * A fake DataChannel with a send buffer that drains asynchronously, like SCTP does.
 * It records the peak buffered amount so we can assert backpressure works.
 */
class SimChannel implements SendChannel {
  readyState: RTCDataChannelState = 'open';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  peakBuffered = 0;
  messages: (string | ArrayBuffer)[] = [];
  private listeners = new Map<string, Set<() => void>>();

  constructor(
    private readonly drainPerTick: number,
    private readonly onMessage?: (m: string | ArrayBuffer) => void,
  ) {}

  send(data: string | ArrayBuffer): void {
    if (this.readyState !== 'open') throw new Error('send on closed channel');
    const size = typeof data === 'string' ? data.length : data.byteLength;
    this.bufferedAmount += size;
    this.peakBuffered = Math.max(this.peakBuffered, this.bufferedAmount);
    this.messages.push(data);
    this.onMessage?.(data);
    this.scheduleDrain();
  }

  private draining = false;
  private scheduleDrain(): void {
    if (this.draining) return;
    this.draining = true;
    setTimeout(() => {
      this.draining = false;
      const before = this.bufferedAmount;
      this.bufferedAmount = Math.max(0, this.bufferedAmount - this.drainPerTick);
      if (
        before > this.bufferedAmountLowThreshold &&
        this.bufferedAmount <= this.bufferedAmountLowThreshold
      ) {
        this.emit('bufferedamountlow');
      }
      if (this.bufferedAmount > 0) this.scheduleDrain();
    }, 0);
  }

  close(): void {
    this.readyState = 'closed';
    this.emit('close');
  }

  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(fn);
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  private emit(type: string): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn();
  }
}

function randomBlob(size: number, type = 'video/webm'): Blob {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + 7) & 0xff;
  return new Blob([bytes], { type });
}

const META = {
  name: 'Demo',
  mime: 'video/webm',
  durationMs: 1234,
  createdAt: 1,
  markers: [],
  allowDownload: true,
};

async function bytesOf(b: Blob): Promise<Uint8Array> {
  return new Uint8Array(await b.arrayBuffer());
}

describe('sendFile + FileReceiver', () => {
  it('delivers a byte-identical file with meta and done', async () => {
    let result: ReceivedFile | null = null;
    const receiver = new FileReceiver({ onDone: (f) => (result = f) });
    const dc = new SimChannel(Infinity, (m) => receiver.handle(m));
    const blob = randomBlob(3 * 1024 * 1024 + 123);

    const sent = await sendFile(dc, blob, META);

    expect(sent).toBe(blob.size);
    expect(result).not.toBeNull();
    const file = result as unknown as ReceivedFile;
    expect(file.complete).toBe(true);
    expect(file.meta).toMatchObject({ name: 'Demo', size: blob.size, durationMs: 1234 });
    expect(await bytesOf(file.blob)).toEqual(await bytesOf(blob));
  });

  it('never sends binary chunks larger than the chunk size', async () => {
    const dc = new SimChannel(Infinity);
    await sendFile(dc, randomBlob(300_000), META, { chunkSize: 64 * 1024 });
    const binary = dc.messages.filter((m): m is ArrayBuffer => typeof m !== 'string');
    expect(binary.every((b) => b.byteLength <= 64 * 1024)).toBe(true);
    expect(binary.reduce((n, b) => n + b.byteLength, 0)).toBe(300_000);
  });

  it('waits for the buffer to drain past the high-water mark', async () => {
    const highWater = 256 * 1024;
    const chunkSize = 16 * 1024;
    const dc = new SimChannel(32 * 1024);
    await sendFile(dc, randomBlob(2 * 1024 * 1024), META, {
      chunkSize,
      readSize: 128 * 1024,
      highWater,
      lowWater: 64 * 1024,
    });
    // It can overshoot the mark by at most one chunk before pausing.
    expect(dc.peakBuffered).toBeLessThanOrEqual(highWater + chunkSize);
    expect(dc.listenerCount('bufferedamountlow')).toBe(0);
    expect(dc.listenerCount('close')).toBe(0);
  });

  it('fails cleanly when the channel closes mid-transfer', async () => {
    const dc = new SimChannel(1024);
    setTimeout(() => dc.close(), 5);
    await expect(
      sendFile(dc, randomBlob(4 * 1024 * 1024), META, {
        highWater: 64 * 1024,
        chunkSize: 16 * 1024,
      }),
    ).rejects.toBeInstanceOf(ChannelClosedError);
  });

  it('reports progress', async () => {
    const progress = vi.fn();
    const dc = new SimChannel(Infinity);
    await sendFile(dc, randomBlob(2.5 * 1024 * 1024), META, { onProgress: progress });
    expect(progress).toHaveBeenLastCalledWith(2.5 * 1024 * 1024);
  });
});

describe('FileReceiver', () => {
  it('flags size mismatches', () => {
    let file: ReceivedFile | null = null;
    const r = new FileReceiver({ onDone: (f) => (file = f) });
    r.handle(JSON.stringify({ type: 'meta', ...META, size: 10 }));
    r.handle(new Uint8Array(4).buffer);
    r.handle(JSON.stringify({ type: 'done' }));
    expect((file as unknown as ReceivedFile).complete).toBe(false);
  });

  it('restarts when a new meta arrives', () => {
    const r = new FileReceiver();
    r.handle(JSON.stringify({ type: 'meta', ...META, size: 10 }));
    r.handle(new Uint8Array(4).buffer);
    r.handle(JSON.stringify({ type: 'meta', ...META, size: 10 }));
    expect(r.bytesReceived).toBe(0);
  });

  it('reports errors for data before meta and junk control messages', () => {
    const onError = vi.fn();
    const r = new FileReceiver({ onError });
    r.handle(new Uint8Array(4).buffer);
    r.handle('{nope');
    r.handle(JSON.stringify({ type: 'evil' }));
    expect(onError).toHaveBeenCalledTimes(3);
  });
});
