/**
 * Draws the camera as a circle on the captured picture, bottom left unless moved. It works frame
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
/**
 * How every part opens the camera, the same everywhere: Chrome shares one camera between pages and
 * extensions only while they ask for the same picture, and reopens it (with a stutter for all)
 * when one asks for another.
 */
export const CAMERA_VIDEO: MediaTrackConstraints = {
  width: { ideal: 640 },
  height: { ideal: 480 },
  frameRate: { ideal: 30 },
};

export const isCameraSupported = (): boolean =>
  !!insertable().MediaStreamTrackProcessor &&
  !!insertable().MediaStreamTrackGenerator &&
  typeof OffscreenCanvas !== 'undefined';

/**
 * Where the circle is, as a share of the room it has to move in: 0 is against the left or top
 * edge, 1 against the right or bottom. It means the same in a picture of any size.
 */
export interface BubblePosition {
  x: number;
  y: number;
  /** Its diameter as a share of the picture's shorter side. The usual size when not given. */
  size?: number;
}

export const BOTTOM_LEFT: BubblePosition = { x: 0, y: 1 };

const share = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** The usual diameter, as a share of the picture's shorter side. */
const USUAL_SIZE = 0.24;

/** The circle keeps this far from the edges, as a share of its own diameter. */
const EDGE = 0.125;

function bubbleSize(
  width: number,
  height: number,
  share = USUAL_SIZE,
): { size: number; margin: number } {
  const size = Math.round(Math.min(width, height) * share);
  return { size, margin: Math.round(size * EDGE) };
}

/** The circle's square in a picture of this size. */
export function bubbleRect(
  width: number,
  height: number,
  at: BubblePosition = BOTTOM_LEFT,
): { x: number; y: number; size: number } {
  const { size, margin } = bubbleSize(width, height, at.size);
  return {
    x: margin + Math.round(share(at.x) * (width - size - 2 * margin)),
    y: margin + Math.round(share(at.y) * (height - size - 2 * margin)),
    size,
  };
}

/** The other way round: the position of a circle whose square starts at `x`, `y`. */
export function bubblePosition(
  width: number,
  height: number,
  x: number,
  y: number,
  diameter?: number,
): { x: number; y: number } {
  const { size, margin } = bubbleSize(width, height, diameter);
  return {
    x: share((x - margin) / (width - size - 2 * margin)),
    y: share((y - margin) / (height - size - 2 * margin)),
  };
}

/** A web page's window as it sees itself. Window and screen sizes are in screen pixels. */
export interface PageView {
  innerWidth: number;
  innerHeight: number;
  outerWidth: number;
  outerHeight: number;
  screenX: number;
  screenY: number;
  screen: { width: number; height: number; availLeft?: number };
}

export interface Stage {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * Shapes this close are the same picture. Screens get more room: what a browser says about one
 * doesn't always match its capture to the pixel, and other screens differ by more than this.
 */
const SAME_SHAPE = { monitor: 0.08, window: 0.02 };

/**
 * Where the recorded picture lies, in the page's own pixels, so something put on the page can sit
 * exactly where the recording draws it. A recorded tab is the page itself. A recorded screen or
 * window reaches beyond it. When the picture's shape shows it is some other screen or window, the
 * page is all there is to go by.
 */
export function captureStage(
  surface: string | null | undefined,
  video: { width: number; height: number } | null | undefined,
  view: PageView,
  zoom = 1,
): Stage {
  const page = { left: 0, top: 0, width: view.innerWidth, height: view.innerHeight };
  if (!video?.height || (surface !== 'monitor' && surface !== 'window')) return page;
  const whole =
    surface === 'monitor' ? view.screen : { width: view.outerWidth, height: view.outerHeight };
  if (Math.abs(video.width / video.height / (whole.width / whole.height) - 1) > SAME_SHAPE[surface])
    return page;
  // The browser's own bars are above the page, and any frame is split between its sides.
  const side = (view.outerWidth - view.innerWidth * zoom) / 2;
  const above = view.outerHeight - view.innerHeight * zoom;
  // The main screen starts at 0. Another one is taken to start where its usable area does.
  const screenLeft =
    view.screenX >= 0 && view.screenX < view.screen.width ? 0 : (view.screen.availLeft ?? 0);
  const x = side + (surface === 'monitor' ? view.screenX - screenLeft : 0);
  const y = above + (surface === 'monitor' ? view.screenY : 0);
  return {
    left: (0 - x) / zoom,
    top: (0 - y) / zoom,
    width: whole.width / zoom,
    height: whole.height / zoom,
  };
}

/**
 * The video's circle is this much larger than one on the page in the same place, so the page's
 * can't peek out from under it where the page is what's recorded.
 */
export const COVER = 1.015;

/** Where a page showed the circle, in its own pixels, and where the page was. */
export interface PageSpot {
  circle: { left: number; top: number; size: number };
  view: PageView;
}

/** The position that records the circle where, and as large as, a page showed it. */
export function placeCircle(
  picture: { width: number; height: number; surface: string | null },
  spot: PageSpot,
  zoom = 1,
): BubblePosition {
  const stage = captureStage(picture.surface, picture, spot.view, zoom);
  const drawn = spot.circle.size * COVER;
  const size = Math.min(1, drawn / Math.min(stage.width, stage.height));
  const grow = (drawn - spot.circle.size) / 2;
  const at = bubblePosition(
    stage.width,
    stage.height,
    spot.circle.left - grow - stage.left,
    spot.circle.top - grow - stage.top,
    size,
  );
  return { ...at, size };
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

/** The soft shadow under the circle, as it has on a page. Made once for each size. */
function shadowFor(size: number): { image: OffscreenCanvas; pad: number } {
  const pad = Math.ceil(size * 0.3);
  const image = new OffscreenCanvas(size + 2 * pad, size + 2 * pad);
  const g = image.getContext('2d')!;
  // Only the shadow is wanted: what casts it stays off the canvas.
  const away = image.width * 2;
  g.shadowColor = 'rgb(0 0 0 / 0.55)';
  g.shadowBlur = size * 0.2;
  g.shadowOffsetX = away;
  g.shadowOffsetY = size * 0.09;
  g.beginPath();
  g.arc(pad + size / 2 - away, pad + size / 2, size * 0.43, 0, Math.PI * 2);
  g.fill();
  return { image, pad };
}

/** Draws the captured picture with your circle on it, and says which canvas holds the result. */
interface Painter {
  paint(
    screen: VideoFrame,
    face: VideoFrame,
    at: BubblePosition,
    width: number,
    height: number,
  ): OffscreenCanvas | null;
}

/** The circle with its ring and shadow on a small canvas of its own, `pad` wider all round. */
class Bubble {
  readonly canvas = new OffscreenCanvas(2, 2);
  pad = 0;
  private shadow: ReturnType<typeof shadowFor> | null = null;

  draw(face: VideoFrame, size: number): OffscreenCanvas {
    if (this.shadow?.image.width !== size + 2 * Math.ceil(size * 0.3)) {
      this.shadow = shadowFor(size);
      this.canvas.width = this.canvas.height = this.shadow.image.width;
      this.pad = this.shadow.pad;
    }
    const g = this.canvas.getContext('2d')!;
    g.clearRect(0, 0, this.canvas.width, this.canvas.height);
    g.drawImage(this.shadow.image, 0, 0);
    drawFace(g, face, this.pad, this.pad, size);
    return this.canvas;
  }
}

const VERTEX = `#version 300 es
uniform vec4 box;
out vec2 at;
void main() {
  at = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 p = box.xy + at * box.zw;
  gl_Position = vec4(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
}`;
const FRAGMENT = `#version 300 es
precision mediump float;
uniform sampler2D picture;
in vec2 at;
out vec4 color;
void main() {
  color = texture(picture, at);
}`;

/**
 * The same picture put together on the graphics chip. Drawing a whole screen on a 2D canvas thirty
 * times a second keeps the processor busy; here it only draws the small circle.
 */
class ChipPainter implements Painter {
  private readonly canvas = new OffscreenCanvas(2, 2);
  private readonly bubble = new Bubble();
  private readonly gl: WebGL2RenderingContext;
  private readonly box: WebGLUniformLocation;
  private readonly screenTexture: WebGLTexture;
  private readonly bubbleTexture: WebGLTexture;
  private shown: VideoFrame | null = null;

  /** Throws where the graphics chip can't be used. */
  constructor() {
    const gl = this.canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
    });
    if (!gl) throw new Error('No WebGL');
    this.gl = gl;
    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VERTEX],
      [gl.FRAGMENT_SHADER, FRAGMENT],
    ] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('No WebGL program');
    gl.useProgram(program);
    this.box = gl.getUniformLocation(program, 'box')!;
    const texture = () => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    };
    this.screenTexture = texture();
    this.bubbleTexture = texture();
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  paint(
    screen: VideoFrame,
    face: VideoFrame,
    at: BubblePosition,
    width: number,
    height: number,
  ): OffscreenCanvas | null {
    const { gl, canvas } = this;
    if (gl.isContextLost()) return null;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.screenTexture);
    // The camera sets the pace: the screen is often the same frame as before.
    if (this.shown !== screen) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, screen);
      this.shown = screen;
    }
    gl.disable(gl.BLEND);
    // A screen of odd size is a pixel larger than the picture: that pixel falls outside.
    gl.uniform4f(this.box, 0, 0, screen.displayWidth / width, screen.displayHeight / height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const { x, y, size } = bubbleRect(width, height, at);
    const bubble = this.bubble.draw(face, size);
    const { pad } = this.bubble;
    gl.bindTexture(gl.TEXTURE_2D, this.bubbleTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bubble);
    gl.enable(gl.BLEND);
    gl.uniform4f(
      this.box,
      (x - pad) / width,
      (y - pad) / height,
      bubble.width / width,
      bubble.height / height,
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return canvas;
  }
}

/** On a 2D canvas, where there is no graphics chip to use. */
class CanvasPainter implements Painter {
  private readonly canvas = new OffscreenCanvas(2, 2);
  private readonly bubble = new Bubble();

  paint(
    screen: VideoFrame,
    face: VideoFrame,
    at: BubblePosition,
    width: number,
    height: number,
  ): OffscreenCanvas | null {
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    const g = this.canvas.getContext('2d');
    if (!g) return null;
    g.drawImage(screen, 0, 0, width, height);
    const { x, y, size } = bubbleRect(width, height, at);
    const bubble = this.bubble.draw(face, size);
    g.drawImage(bubble, x - this.bubble.pad, y - this.bubble.pad);
    return this.canvas;
  }
}

function makePainter(): Painter {
  try {
    return new ChipPainter();
  } catch {
    return new CanvasPainter();
  }
}

export class CameraComposite {
  /** The picture with the camera drawn in: this is what gets recorded. */
  readonly track: MediaStreamTrack;
  /** Made when the camera first draws: recordings without it need none. */
  private painter: Painter | null = null;
  private readonly writer: WritableStreamDefaultWriter<VideoFrame>;
  private readonly screenReader: ReadableStreamDefaultReader<VideoFrame>;
  private camera: { stream: MediaStream; reader: ReadableStreamDefaultReader<VideoFrame> } | null =
    null;
  private screen: VideoFrame | null = null;
  private face: VideoFrame | null = null;
  private lastDrawn = 0;
  private waiting = false;
  private closed = false;
  /** Where the circle is drawn. The next frame uses it. */
  position: BubblePosition = BOTTOM_LEFT;

  /** The size of the captured picture's latest frame. Null before the first. */
  get size(): { width: number; height: number } | null {
    const s = this.screen;
    return s ? { width: s.displayWidth, height: s.displayHeight } : null;
  }

  /**
   * The captured picture without the camera, drawn small onto `canvas`. False before the first
   * frame.
   */
  drawScreen(canvas: OffscreenCanvas, width: number): boolean {
    const screen = this.screen;
    if (!screen) return false;
    const height = Math.max(1, Math.round((width * screen.displayHeight) / screen.displayWidth));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    canvas.getContext('2d')?.drawImage(screen, 0, 0, width, height);
    return true;
  }

  constructor(
    screenTrack: MediaStreamTrack,
    private readonly frameRate: number,
    /** Told when the first frame arrives, and whenever the picture changes size. */
    private readonly onResize: () => void = () => {},
  ) {
    const Generator = insertable().MediaStreamTrackGenerator!;
    const generator = new Generator({ kind: 'video' });
    this.track = generator;
    this.writer = generator.writable.getWriter();
    this.screenReader = videoFrames(screenTrack);
    void this.pump(this.screenReader, (frame) => {
      const was = this.size;
      this.screen?.close();
      this.screen = frame;
      if (was?.width !== frame.displayWidth || was.height !== frame.displayHeight) this.onResize();
      // With the camera on, its steady frames set the pace; draw() keeps to the frame rate.
      this.draw(!!this.camera);
    });
  }

  get cameraOn(): boolean {
    return !!this.camera;
  }

  /** The camera as it comes in, for showing the person their own face. */
  get cameraTrack(): MediaStreamTrack | null {
    return this.camera?.stream.getVideoTracks()[0] ?? null;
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
    this.painter ??= makePainter();
    let canvas = this.painter.paint(screen, this.face, this.position, width, height);
    if (!canvas) {
      // The graphics chip was taken away: carry on without it.
      this.painter = new CanvasPainter();
      canvas = this.painter.paint(screen, this.face, this.position, width, height);
    }
    if (!canvas) return;
    this.lastDrawn = now;
    this.write(new VideoFrame(canvas, { timestamp }));
  }

  private write(frame: VideoFrame): void {
    void this.writer.write(frame).catch(() => frame.close());
  }
}
