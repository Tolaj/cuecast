import { drawFace, videoFrames } from '@cuecast/core';

/**
 * Your own camera, on the page and in the floating controls: before recording from a camera
 * opened for it, and during one from the camera being recorded. It goes to them as live video
 * (feed.ts). Where that doesn't connect, small still pictures are sent instead.
 */
/** Enough for the large circle in the floating window. */
const SIZE = 480;
/** About 15 pictures a second, in the camera's microseconds. */
const EVERY_US = 62_000;
/** The toolbar asks again while it shows the preview. If it stops asking, so does the camera. */
const GIVE_UP_MS = 25_000;

let wanted = false;
let onPreviewTrack: (track: MediaStreamTrack | null) => void = () => {};

/** Told the preview's camera when it opens, and null when it closes. */
export function onPreviewCamera(fn: (track: MediaStreamTrack | null) => void): void {
  onPreviewTrack = fn;
}
let live: { stream: MediaStream; reader: ReadableStreamDefaultReader<VideoFrame> } | null = null;
let opening: Promise<void> | null = null;
let giveUp: ReturnType<typeof setTimeout> | null = null;

/** The camera of a running recording, shown to the person while it records. */
let mirrored: { source: MediaStreamTrack; reader: ReadableStreamDefaultReader<VideoFrame> } | null =
  null;

/** Until when somebody is looking at the camera being recorded. */
let faceUntil = 0;

/** Someone shows your face for a few seconds from now: keep its pictures coming. */
export function watchCamera(): void {
  faceUntil = Date.now() + WATCHED_FOR_MS;
}

/**
 * Sends pictures of the camera being recorded while somebody looks at them, or with null stops.
 * Making them takes processing, so none are made for nobody.
 */
export function mirrorCamera(
  track: MediaStreamTrack | null,
  send: (jpegBase64: string) => void,
): void {
  if ((mirrored?.source ?? null) === track) return;
  void mirrored?.reader.cancel().catch(() => {});
  mirrored = null;
  if (!track) return;
  // A copy, so that stopping to watch never stops the camera being recorded.
  const copy = track.clone();
  const reader = videoFrames(copy);
  mirrored = { source: track, reader };
  void pump(
    reader,
    send,
    () => mirrored?.reader === reader,
    () => Date.now() < faceUntil,
  )
    .catch(() => {})
    .finally(() => copy.stop());
}

/** Whoever shows pictures asks again while they do. If they stop asking, the pictures stop. */
const WATCHED_FOR_MS = 5_000;
/** Enough for the frame in the floating controls on a sharp screen. */
const SCREEN_WIDTH = 448;
/** About six small pictures a second: enough to see where things are. */
const SCREEN_EVERY_MS = 160;

let screenUntil = 0;
let screenTimer: ReturnType<typeof setInterval> | null = null;

/** Sends small pictures of the screen being recorded for a few seconds, or keeps sending. */
export function previewScreen(
  draw: (canvas: OffscreenCanvas, width: number) => boolean,
  send: (jpegBase64: string) => void,
): void {
  screenUntil = Date.now() + WATCHED_FOR_MS;
  if (screenTimer) return;
  const canvas = new OffscreenCanvas(SCREEN_WIDTH, 1);
  let busy = false;
  const tick = async () => {
    if (Date.now() > screenUntil) {
      if (screenTimer) clearInterval(screenTimer);
      screenTimer = null;
      return;
    }
    if (busy || !draw(canvas, SCREEN_WIDTH)) return;
    busy = true;
    try {
      send(await toJpeg(canvas, 0.7));
    } finally {
      busy = false;
    }
  };
  screenTimer = setInterval(() => void tick().catch(() => {}), SCREEN_EVERY_MS);
  void tick().catch(() => {});
}

async function toJpeg(canvas: OffscreenCanvas, quality: number): Promise<string> {
  const jpeg = await canvas.convertToBlob({ type: 'image/jpeg', quality });
  const bytes = new Uint8Array(await jpeg.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function stopPreview(): void {
  wanted = false;
  if (giveUp) clearTimeout(giveUp);
  giveUp = null;
  const old = live;
  live = null;
  if (!old) return;
  onPreviewTrack(null);
  void old.reader.cancel().catch(() => {});
  for (const t of old.stream.getTracks()) t.stop();
}

/** Starts the preview, or keeps it going. Rejects if the camera can't be opened. */
export function startPreview(send: (jpegBase64: string) => void): Promise<void> {
  wanted = true;
  if (giveUp) clearTimeout(giveUp);
  giveUp = setTimeout(stopPreview, GIVE_UP_MS);
  if (live) return Promise.resolve();
  opening ??= open(send).finally(() => {
    opening = null;
  });
  return opening;
}

async function open(send: (jpegBase64: string) => void): Promise<void> {
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
  });
  const track = stream.getVideoTracks()[0];
  // Switched off while Chrome was opening the camera.
  if (!wanted || !track) {
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  const reader = videoFrames(track);
  live = { stream, reader };
  onPreviewTrack(track);
  void pump(
    reader,
    send,
    () => live?.reader === reader,
    () => Date.now() < faceUntil,
  ).catch(() => {});
}

async function pump(
  reader: ReadableStreamDefaultReader<VideoFrame>,
  send: (jpegBase64: string) => void,
  wantedStill: () => boolean,
  watched: () => boolean = () => true,
): Promise<void> {
  const canvas = new OffscreenCanvas(SIZE, SIZE);
  const g = canvas.getContext('2d')!;
  let last = -EVERY_US;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    if (!watched() || value.timestamp - last < EVERY_US) {
      value.close();
      continue;
    }
    last = value.timestamp;
    // Outside the circle stays black; the toolbar cuts it round.
    drawFace(g, value, 0, 0, SIZE);
    value.close();
    const picture = await toJpeg(canvas, 0.75);
    if (wantedStill()) send(picture);
  }
}
