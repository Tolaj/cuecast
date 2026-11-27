/**
 * Progressive playback: feed the file into Media Source Extensions as chunks arrive, so viewers can
 * start watching before the download finishes. MediaRecorder output (WebM, fragmented MP4) is
 * appendable as-is. When a type isn't supported or an append fails, callers fall back to playing
 * the finished blob.
 */

/**
 * MSE wants full codec strings. MediaRecorder reports bare "avc1", which MSE rejects, so try common
 * H.264 profiles in its place. The decoder reads the real profile from the stream either way.
 */
export function msePlayableType(codecMime: string | undefined): string | null {
  if (!codecMime || typeof MediaSource === 'undefined') return null;
  const candidates = [codecMime];
  if (/codecs=[^;]*\bavc1(?!\.)/.test(codecMime)) {
    for (const p of ['avc1.640028', 'avc1.4D401F', 'avc1.42E01E']) {
      candidates.push(codecMime.replace(/\bavc1(?!\.)/, p));
    }
  }
  return candidates.find((t) => MediaSource.isTypeSupported(t)) ?? null;
}

export class ProgressivePlayback {
  readonly url: string;
  private readonly ms = new MediaSource();
  private sb: SourceBuffer | null = null;
  private queue: ArrayBuffer[] = [];
  private ended = false;
  private _failed = false;
  private destroyed = false;

  constructor(
    private readonly type: string,
    private readonly durationMs: number,
    private readonly onFail?: (err: Error) => void,
  ) {
    this.url = URL.createObjectURL(this.ms);
    this.ms.addEventListener(
      'sourceopen',
      () => {
        try {
          // MediaRecorder WebM has no duration header; telling MSE gives a usable seek bar.
          if (durationMs > 0) this.ms.duration = durationMs / 1000;
          this.sb = this.ms.addSourceBuffer(type);
          this.sb.mode = 'sequence';
          this.sb.addEventListener('updateend', () => this.pump());
          this.sb.addEventListener('error', () =>
            this.fail(new Error('Could not decode the stream')),
          );
          this.pump();
        } catch (e) {
          this.fail(e as Error);
        }
      },
      { once: true },
    );
  }

  get failed(): boolean {
    return this._failed;
  }

  get mimeType(): string {
    return this.type;
  }

  append(chunk: ArrayBuffer): void {
    if (this._failed || this.destroyed || this.ended) return;
    this.queue.push(chunk);
    this.pump();
  }

  /** The whole file has arrived. */
  end(): void {
    this.ended = true;
    this.pump();
  }

  destroy(): void {
    this.destroyed = true;
    this.queue = [];
    URL.revokeObjectURL(this.url);
  }

  private fail(err: Error): void {
    if (this._failed) return;
    this._failed = true;
    this.queue = [];
    this.onFail?.(err);
  }

  private pump(): void {
    const sb = this.sb;
    if (!sb || sb.updating || this._failed || this.destroyed || this.ms.readyState !== 'open')
      return;
    if (this.queue.length) {
      // Batch small DataChannel chunks: fewer appends decode faster.
      let size = 0;
      let n = 0;
      while (n < this.queue.length && size < 1024 * 1024) size += this.queue[n++]!.byteLength;
      const batch = new Uint8Array(size);
      let o = 0;
      for (const c of this.queue.splice(0, n)) {
        batch.set(new Uint8Array(c), o);
        o += c.byteLength;
      }
      try {
        sb.appendBuffer(batch);
      } catch (e) {
        if ((e as DOMException).name === 'QuotaExceededError' && this.evict()) {
          this.queue.unshift(batch.buffer);
          return;
        }
        this.fail(e as Error);
      }
      return;
    }
    if (this.ended) {
      try {
        this.ms.endOfStream();
      } catch {
        // Already ended or closed; nothing to do.
      }
    }
  }

  /** Long recordings can exceed the buffer quota: drop what's well behind the playhead. */
  private evict(): boolean {
    const sb = this.sb;
    const video = document.querySelector<HTMLVideoElement>(`video[src="${this.url}"]`);
    if (!sb || !video || !sb.buffered.length) return false;
    const behind = video.currentTime - 30;
    if (behind <= sb.buffered.start(0)) return false;
    sb.remove(sb.buffered.start(0), behind);
    return true;
  }
}
