/**
 * Draws the camera as a circle in the bottom left corner of the captured picture. It works frame
 * by frame on Chrome's insertable streams, so it keeps running while its page is in the
 * background, where timers and animation frames are slowed. Every recording passes through it, so
 * the camera can join at any moment; without a camera, frames go through untouched.
 */

interface TrackProcessorClass {
  new (init: { track: MediaStreamTrack }): { readable: ReadableStream<VideoFrame> };
}
interface TrackGeneratorClass {
  new (init: { kind: 'video' }): MediaStreamTrack & { writable: WritableStream<VideoFrame> };
}
const insertable = () =>
  globalThis as unknown as {
    MediaStreamTrackProcessor?: TrackProcessorClass;
    MediaStreamTrackGenerator?: TrackGeneratorClass;
  };

/** Chrome and Edge. Elsewhere there is no camera option. */
export const isCameraSupported = (): boolean =>
  !!insertable().MediaStreamTrackProcessor &&
  !!insertable().MediaStreamTrackGenerator &&
  typeof OffscreenCanvas !== 'undefined';

/** Where the circle goes in a picture of this size. */
export function bubbleRect(width: number, height: number): { x: number; y: number; size: number } {
  const short = Math.min(width, height);
  const size = Math.round(short * 0.24);
  const margin = Math.round(short * 0.03);
  return { x: margin, y: height - margin - size, size };
}

/** A video track's frames, one by one. Chrome and Edge only. */
export function videoFrames(track: MediaStreamTrack): ReadableStreamDefaultReader<VideoFrame> {
  const Processor = insertable().MediaStreamTrackProcessor!;
  return new Processor({ track }).readable.getReader();
}

/** The middle of a camera frame as a ringed circle, mirrored, the way people see themselves. */
export function drawFace(
  g: OffscreenCanvasRenderingContext2D,
  face: VideoFrame,
  x: number,
  y: number,
  size: number,
): void {
  const crop = Math.min(face.displayWidth, face.displayHeight);
  const r = size / 2;
  const ring = Math.max(2, size * 0.025);
  g.save();
  g.beginPath();
  g.arc(x + r, y + r, r, 0, Math.PI * 2);
  g.clip();
  g.translate(x + size, y);
  g.scale(-1, 1);
  g.drawImage(
    face,
    (face.displayWidth - crop) / 2,
    (face.displayHeight - crop) / 2,
    crop,
    crop,
    0,
    0,
    size,
    size,
  );
  g.restore();
  g.beginPath();
  g.arc(x + r, y + r, r - ring / 2, 0, Math.PI * 2);
  g.lineWidth = ring;
  g.strokeStyle = '#fff';
  g.stroke();
}

export class CameraComposite {
  /** The picture with the camera drawn in: this is what gets recorded. */
  readonly track: MediaStreamTrack;
  private readonly canvas = new OffscreenCanvas(2, 2);
  private readonly writer: WritableStreamDefaultWriter<VideoFrame>;
  private readonly screenReader: ReadableStreamDefaultReader<VideoFrame>;
  private camera: { stream: MediaStream; reader: ReadableStreamDefaultReader<VideoFrame> } | null =
    null;
  private screen: VideoFrame | null = null;
  private face: VideoFrame | null = null;
  private lastDrawn = 0;
  private waiting = false;
  private closed = false;

  constructor(
    screenTrack: MediaStreamTrack,
    private readonly frameRate: number,
  ) {
    const Generator = insertable().MediaStreamTrackGenerator!;
    const generator = new Generator({ kind: 'video' });
    this.track = generator;
    this.writer = generator.writable.getWriter();
    this.screenReader = videoFrames(screenTrack);
    void this.pump(this.screenReader, (frame) => {
      this.screen?.close();
      this.screen = frame;
      // With the camera on, its steady frames set the pace; draw() keeps to the frame rate.
      this.draw(!!this.camera);
    });
  }

  get cameraOn(): boolean {
    return !!this.camera;
  }

  /** Shows this camera in the circle, or with null takes the circle away and releases it. */
  setCamera(stream: MediaStream | null): void {
    const old = this.camera;
    this.camera = null;
    if (old) {
      void old.reader.cancel().catch(() => {});
      for (const t of old.stream.getTracks()) t.stop();
    }
    this.face?.close();
    this.face = null;
    const track = stream?.getVideoTracks()[0];
    if (!stream || !track || this.closed) {
      for (const t of stream?.getTracks() ?? []) t.stop();
      // A still screen sends no new frames: draw once so the circle goes away now.
      this.draw(false);
      return;
    }
    const reader = videoFrames(track);
    const camera = { stream, reader };
    this.camera = camera;
    void this.pump(reader, (frame) => {
      if (this.camera !== camera) return frame.close();
      this.face?.close();
      this.face = frame;
      this.draw(true);
    });
  }

  close(): void {
    this.setCamera(null);
    this.closed = true;
    void this.screenReader.cancel().catch(() => {});
    this.screen?.close();
    this.screen = null;
    void this.writer.close().catch(() => {});
    this.track.stop();
  }

  private async pump(
    reader: ReadableStreamDefaultReader<VideoFrame>,
    take: (frame: VideoFrame) => void,
  ): Promise<void> {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        if (this.closed) value.close();
        else take(value);
      }
    } catch {
      // The track ended or the reader was cancelled.
    }
  }

  private draw(paced: boolean): void {
    const screen = this.screen;
    if (this.closed || !screen) return;
    const now = performance.now();
    if (paced && now - this.lastDrawn < 1000 / this.frameRate - 4) return;
    // The encoder is behind: don't queue frames. Draw the latest one when it catches up, since a
    // still screen may not send another.
    if ((this.writer.desiredSize ?? 1) <= 0) {
      if (!this.waiting) {
        this.waiting = true;
        void this.writer.ready.then(
          () => {
            this.waiting = false;
            this.draw(false);
          },
          () => {},
        );
      }
      return;
    }
    const timestamp = Math.round(now * 1000);
    if (!this.face) {
      // Nothing to draw over it: pass the picture on as it is, at full quality.
      this.lastDrawn = now;
      this.write(new VideoFrame(screen, { timestamp }));
      return;
    }
    // Encoders want even sizes.
    const width = screen.displayWidth & ~1;
    const height = screen.displayHeight & ~1;
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const g = this.canvas.getContext('2d');
    if (!g) return;
    g.drawImage(screen, 0, 0, width, height);
    const { x, y, size } = bubbleRect(width, height);
    drawFace(g, this.face, x, y, size);
    this.lastDrawn = now;
    this.write(new VideoFrame(this.canvas, { timestamp }));
  }

  private write(frame: VideoFrame): void {
    void this.writer.write(frame).catch(() => frame.close());
  }
}
